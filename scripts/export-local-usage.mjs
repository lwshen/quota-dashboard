import { createReadStream } from "node:fs";
import { access, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";

const minuteMs = 60_000;
const maxResponseDurationMs = 10 * 60_000;
const fields = ["input", "output", "cacheWrite", "cacheRead", "total"];
const count = (value) => Number.isSafeInteger(value) && value >= 0;

function timed(output, start, end) {
  if (output <= 0 || start === null || end === null) return { durationMs: 0, timedOutput: 0 };
  const durationMs = Math.round(end - start);
  return durationMs > 0 && durationMs <= maxResponseDurationMs
    ? { durationMs, timedOutput: output }
    : { durationMs: 0, timedOutput: 0 };
}

function label(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 160
    && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
}

function configuredPaths(value) {
  return value?.split(",").map((path) => path.trim()).filter(Boolean)
    .map((path) => resolve(path === "~" ? homedir() : path.replace(/^~\//, `${homedir()}/`))) ?? [];
}

async function* jsonlFiles(directory, optional = true) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (optional && error.code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* jsonlFiles(path, false);
    if (entry.isFile() && entry.name.endsWith(".jsonl")) yield path;
  }
}

async function* antigravityFiles(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    // Read only compact transcript.jsonl; transcript_full.jsonl mirrors the same token counts.
    const path = join(directory, entry.name, ".system_generated", "logs", "transcript.jsonl");
    try {
      await access(path);
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") continue;
      throw error;
    }
    yield path;
  }
}

async function* logEntries(path, timeField = "timestamp") {
  const stream = createReadStream(path, { encoding: "utf8" });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of lines) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!entry || typeof entry[timeField] !== "string") continue;
    const time = Date.parse(entry[timeField]);
    if (Number.isFinite(time)) yield { entry, time };
  }
}

async function* claudeEvents(path) {
  const byUuid = new Map();
  const msgStart = new Map();
  let lastUserTime = null;
  for await (const { entry, time } of logEntries(path)) {
    if (typeof entry.uuid === "string") {
      byUuid.set(entry.uuid, {
        time,
        type: entry.type,
        parentUuid: typeof entry.parentUuid === "string" ? entry.parentUuid : null,
        msgId: typeof entry.message?.id === "string" ? entry.message.id : null,
      });
    }
    if (entry.type === "user" && !entry.isSidechain) lastUserTime = time;
    const usage = entry.message?.usage;
    if (!count(usage?.input_tokens) || !count(usage.output_tokens)) continue;
    const input = usage.input_tokens;
    const output = usage.output_tokens;
    const cacheWrite = count(usage.cache_creation_input_tokens) ? usage.cache_creation_input_tokens : 0;
    const cacheRead = count(usage.cache_read_input_tokens) ? usage.cache_read_input_tokens : 0;
    const id = entry.message.id && entry.requestId ? JSON.stringify([entry.message.id, entry.requestId]) : null;
    // Measure generation span from the triggering user/previous-message ancestor to this block's timestamp.
    let start = id !== null && msgStart.has(id) ? msgStart.get(id) : null;
    if (start === null) {
      let cursor = typeof entry.parentUuid === "string" ? entry.parentUuid : null;
      for (let depth = 0; depth < 20 && cursor; depth++) {
        const parent = byUuid.get(cursor);
        if (!parent) break;
        if (parent.type === "user" || (parent.msgId && parent.msgId !== entry.message.id)) {
          start = parent.time;
          break;
        }
        cursor = parent.parentUuid;
      }
      if (start === null && !entry.isSidechain) start = lastUserTime;
      if (id !== null) msgStart.set(id, start);
    }
    const timing = timed(output, start, time);
    yield {
      time, id, model: entry.message.model,
      input, output, cacheWrite, cacheRead, total: input + output + cacheWrite + cacheRead,
      ...timing,
    };
  }
}

function codexCounts(usage) {
  if (!count(usage?.input_tokens) || !count(usage.output_tokens)) return null;
  const cacheRead = count(usage.cached_input_tokens) ? usage.cached_input_tokens : 0;
  const cacheWrite = count(usage.cache_write_input_tokens) ? usage.cache_write_input_tokens : 0;
  return {
    input: Math.max(0, usage.input_tokens - cacheRead - cacheWrite),
    output: usage.output_tokens,
    cacheRead,
    cacheWrite,
    total: count(usage.total_tokens) ? usage.total_tokens : usage.input_tokens + usage.output_tokens,
  };
}

async function* codexEvents(path) {
  let previous = null;
  let model;
  let reqStart = null;
  let respEnd = null;
  for await (const { entry, time } of logEntries(path)) {
    const payload = entry.payload;
    if (entry.type === "turn_context" && label(payload?.model)) model = payload.model;
    // Codex emits token_count after tool execution completes; bracket model generation between
    // the request trigger and the final model output item (or token_usage_record) so tool time is excluded.
    if (entry.type === "event_msg" && (payload?.type === "task_complete" || payload?.type === "turn_aborted")) {
      reqStart = null;
      respEnd = null;
      continue;
    }
    if (entry.type === "turn_context"
      || (entry.type === "event_msg" && (payload?.type === "task_started" || payload?.type === "user_message"))
      || (entry.type === "response_item" && payload?.role === "user")) {
      reqStart = time;
      respEnd = null;
    } else if (respEnd === null && (entry.type === "world_state"
      || (entry.type === "response_item" && (payload?.type === "function_call_output" || payload?.type === "custom_tool_call_output")))) {
      reqStart = time;
    }
    if (entry.type === "token_usage_record"
      || (entry.type === "response_item" && (payload?.role === "assistant"
        || payload?.type === "reasoning" || payload?.type === "function_call"
        || payload?.type === "custom_tool_call" || payload?.type === "web_search_call"))) {
      respEnd = time;
    }
    if (entry.type !== "event_msg" || payload?.type !== "token_count" || !payload.info) continue;
    const total = codexCounts(payload.info.total_token_usage);
    const last = codexCounts(payload.info.last_token_usage);
    let tokens = last;
    if (total) {
      // Codex re-emits unchanged cumulative counts alongside rate-limit updates.
      if (previous && total.total <= previous.total) continue;
      if (!tokens) {
        tokens = Object.fromEntries(fields.map((field) => [field, Math.max(0, total[field] - (previous?.[field] ?? 0))]));
      }
      previous = total;
    }
    if (!tokens?.total) continue;
    const timing = timed(tokens.output, reqStart, respEnd);
    reqStart = time;
    respEnd = null;
    const eventModel = payload.info.model ?? payload.model ?? model;
    // Copied rollout history preserves event timestamps and cumulative token counts.
    const id = JSON.stringify([entry.timestamp, total, tokens]);
    yield { time, id, model: eventModel, ...tokens, ...timing };
  }
}

async function* antigravityEvents(path) {
  const conversationId = basename(dirname(dirname(dirname(path))));
  let model;
  let pending = null;
  const finalize = (item, next) => {
    const { entry, time, model: eventModel } = item;
    if (!count(entry.input_tokens) || !count(entry.output_tokens)) return null;
    const input = entry.input_tokens;
    const output = entry.output_tokens;
    const cacheWrite = count(entry.cache_write_tokens) ? entry.cache_write_tokens
      : count(entry.cache_creation_tokens) ? entry.cache_creation_tokens : 0;
    const cacheRead = count(entry.cache_read_tokens) ? entry.cache_read_tokens : 0;
    const id = count(entry.step_index) ? JSON.stringify([conversationId, entry.step_index, entry.created_at]) : null;
    // Antigravity stamps created_at at step start; a tool-calling PLANNER_RESPONSE finishes when the
    // immediately following GENERIC tool step is created. Final replies lack an end timestamp and stay untimed.
    const hasToolEnd = entry.type === "PLANNER_RESPONSE"
      && Array.isArray(entry.tool_calls) && entry.tool_calls.length > 0
      && next?.entry?.type === "GENERIC";
    const timing = hasToolEnd ? timed(output, time, next.time) : { durationMs: 0, timedOutput: 0 };
    return {
      time, id, model: eventModel,
      input, output, cacheWrite, cacheRead, total: input + output + cacheWrite + cacheRead,
      ...timing,
    };
  };
  for await (const { entry, time } of logEntries(path, "created_at")) {
    if (label(entry.model)) model = entry.model;
    // Compaction checkpoints omit `model` but run on the active conversation model.
    const current = { entry, time, model: label(entry.model) ? entry.model : model };
    if (pending) {
      const event = finalize(pending, current);
      if (event) yield event;
    }
    pending = current;
  }
  if (pending) {
    const event = finalize(pending, null);
    if (event) yield event;
  }
}

async function collect(tool, paths, events, startMinute, capturedAt, findFiles = jsonlFiles) {
  const seenFiles = new Set();
  const finalEvents = new Map();
  const buckets = new Map();
  let firstMinute = Infinity;

  const add = ({ minute, model, tokens }) => {
    const key = `${minute}:${model}`;
    const bucket = buckets.get(key);
    if (bucket) {
      for (const field of fields) bucket[field] += tokens[field];
      bucket.durationMs += tokens.durationMs;
      bucket.timedOutput += tokens.timedOutput;
    } else {
      buckets.set(key, { minute, model, ...tokens });
    }
  };

  for (const directory of paths) {
    for await (const file of findFiles(directory)) {
      if (seenFiles.has(file)) continue;
      seenFiles.add(file);
      for await (const { time, id, model: rawModel, ...tokens } of events(file)) {
        if (time < 0 || time > capturedAt) continue;
        const minute = Math.floor(time / minuteMs);
        firstMinute = Math.min(firstMinute, minute);
        if (minute < startMinute || !tokens.total) continue;
        const event = { minute, model: label(rawModel) ? rawModel : "unknown", tokens };
        if (id === null) {
          add(event);
          continue;
        }
        // Claude Code rewrites a streaming message under the same ID as its usage grows, and copied
        // or resumed logs repeat records. Counts only grow, so the largest record is the final one;
        // keeping it is independent of file order, unlike keeping the first or last record seen.
        const kept = finalEvents.get(id);
        if (!kept || tokens.total > kept.tokens.total
          || (tokens.total === kept.tokens.total && tokens.durationMs >= kept.tokens.durationMs)) {
          finalEvents.set(id, event);
        }
      }
    }
  }
  for (const event of finalEvents.values()) add(event);

  const sorted = [...buckets.values()]
    .sort((a, b) => a.minute - b.minute || a.model.localeCompare(b.model))
    .map(({ durationMs, timedOutput, ...rest }) => (
      durationMs > 0 && timedOutput > 0 ? { ...rest, durationMs, timedOutput } : rest
    ));
  return firstMinute === Infinity ? null : { tool, from: Math.max(startMinute, firstMinute), buckets: sorted };
}

async function buildReport(source) {
  const capturedAt = Date.now();
  const startMinute = Math.floor(capturedAt / minuteMs) - 31 * 1440;
  const projectOverride = configuredPaths(process.env.CLAUDE_PROJECTS_DIR);
  const claudeHomes = configuredPaths(process.env.CLAUDE_CONFIG_DIR);
  const codexHomes = configuredPaths(process.env.CODEX_HOME);
  const antigravityHomes = configuredPaths(process.env.ANTIGRAVITY_HOME);
  const claudePaths = projectOverride.length ? projectOverride : (
    claudeHomes.length ? claudeHomes : [join(homedir(), ".claude"), join(homedir(), ".config", "claude")]
  ).map((home) => join(home, "projects"));
  const codexPaths = (codexHomes.length ? codexHomes : [join(homedir(), ".codex")])
    .flatMap((home) => [join(home, "sessions"), join(home, "archived_sessions")]);
  const antigravityPaths = (antigravityHomes.length ? antigravityHomes : [
    join(homedir(), ".gemini", "antigravity"),
    join(homedir(), ".gemini", "antigravity-cli"),
    join(homedir(), ".gemini", "antigravity-ide"),
  ]).map((home) => join(home, "brain"));

  const collectors = [
    ["claude", claudePaths, claudeEvents],
    ["codex", codexPaths, codexEvents],
    ["antigravity", antigravityPaths, antigravityEvents, antigravityFiles],
  ];
  // Isolate read errors per tool so one unreadable log directory cannot abort other tools' uploads,
  // and omit the failed tool rather than uploading a partial snapshot that would overwrite prior data.
  const results = await Promise.allSettled(
    collectors.map(([tool, paths, events, findFiles]) => collect(tool, paths, events, startMinute, capturedAt, findFiles)),
  );
  const reports = [];
  const errors = [];
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled") {
      if (result.value) reports.push(result.value);
      continue;
    }
    const tool = collectors[index][0];
    const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
    console.error(`[${new Date().toISOString()}] Skipping ${tool} usage: ${message}`);
    errors.push(result.reason);
  }
  if (!reports.length) {
    if (errors.length) throw errors[0];
    throw new Error("No Claude Code, Codex, or Antigravity usage events found in the configured log directories.");
  }
  return { version: 1, source, capturedAt, reports };
}

function uploadConfig(watch) {
  const token = process.env.LOCAL_USAGE_UPLOAD_TOKEN?.trim();
  if (!token || /\s/.test(token)) throw new Error("Set LOCAL_USAGE_UPLOAD_TOKEN to the dashboard's upload token.");
  const url = URL.parse(process.env.LOCAL_USAGE_DASHBOARD_URL ?? "");
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("Set LOCAL_USAGE_DASHBOARD_URL to the dashboard's HTTP or HTTPS base URL.");
  }
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/api/local-usage/upload`;
  const interval = Number(process.env.LOCAL_USAGE_UPLOAD_INTERVAL_SECONDS?.trim() || 300);
  if (watch && (!Number.isSafeInteger(interval) || interval < 1 || interval * 1000 > 2 ** 31 - 1)) {
    throw new Error("LOCAL_USAGE_UPLOAD_INTERVAL_SECONDS must be a positive whole number within the timer range.");
  }
  return { url, token, intervalMs: interval * 1000 };
}

async function uploadReport(source, { url, token }) {
  const report = await buildReport(source);
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(report),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401) throw new Error("Upload token rejected. Check LOCAL_USAGE_UPLOAD_TOKEN on the device and dashboard.");
    if (response.status === 413) throw new Error("The dashboard rejected the report because it was too large.");
    throw new Error(`Upload failed (HTTP ${response.status}).`);
  }

  const result = await response.json();
  if (result?.source !== source || !count(result.updated)) throw new Error("The dashboard returned an invalid upload receipt.");
  console.log(`[${new Date().toISOString()}] Uploaded usage for ${source} (${result.updated} tool reports updated).`);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { help: { type: "boolean", short: "h" }, upload: { type: "boolean" }, watch: { type: "boolean" } },
  });
  const source = positionals[0]?.trim();
  if (values.help || positionals.length !== 1 || !label(source)) {
    console.error('Usage: node scripts/export-local-usage.mjs "Device name" [--upload | --watch]');
    process.exitCode = values.help ? 0 : 1;
    return;
  }
  if (!values.watch && !values.upload) {
    console.log(JSON.stringify(await buildReport(source)));
    return;
  }

  const config = uploadConfig(values.watch);
  if (!values.watch) {
    await uploadReport(source, config);
    return;
  }
  while (true) {
    try {
      await uploadReport(source, config);
    } catch (error) {
      console.error(`[${new Date().toISOString()}] ${error.message} Retrying in ${config.intervalMs / 1000}s.`);
    }
    await delay(config.intervalMs);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
