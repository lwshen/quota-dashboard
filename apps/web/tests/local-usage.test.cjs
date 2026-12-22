const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");
const { createWebLoader, webRequire } = require("./helpers/load-web.cjs");

test("the local exporter deduplicates Claude, Codex and Antigravity records within minute buckets", (t) => {
  const root = mkdtempSync(join(tmpdir(), "quota-local-usage-logs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const claudeProjects = join(root, "projects");
  const codexSessions = join(root, "codex", "sessions");
  const agyHome = join(root, "antigravity");
  const agyCopyHome = join(root, "antigravity-copy");
  const agyConvLogs = join(agyHome, "brain", "private-conv-id", ".system_generated", "logs");
  const agyCopyLogs = join(agyCopyHome, "brain", "private-conv-id", ".system_generated", "logs");
  const agyLegacyLogs = join(agyHome, "brain", "legacy-conv-id", ".system_generated", "logs");
  mkdirSync(claudeProjects, { recursive: true });
  mkdirSync(codexSessions, { recursive: true });
  mkdirSync(agyConvLogs, { recursive: true });
  mkdirSync(agyCopyLogs, { recursive: true });
  mkdirSync(agyLegacyLogs, { recursive: true });
  const minute = Math.floor(Date.now() / 60_000) - 120;
  const timing = (offset) => new Date((minute + offset) * 60_000).toISOString();
  const claude = {
    timestamp: timing(0), requestId: "request", sessionId: "private-session-id",
    message: { id: "message", model: "sonnet", content: "private prompt", usage: { input_tokens: 8, output_tokens: 6, cache_creation_input_tokens: 4, cache_read_input_tokens: 2 } },
  };
  // A streaming message is logged several times under one ID while its output count grows. Only
  // the final count may be kept, including when a copy taken mid-stream holds only a partial record.
  const streamed = (output) => JSON.stringify({
    timestamp: timing(1), requestId: "streamed-request",
    message: { id: "streamed", model: "sonnet", usage: { input_tokens: 3, output_tokens: output, cache_read_input_tokens: 100 } },
  });
  writeFileSync(join(claudeProjects, "first.jsonl"), [JSON.stringify(claude), streamed(1), streamed(40)].join("\n"));
  writeFileSync(join(claudeProjects, "copy.jsonl"), `${JSON.stringify(claude)}\n${streamed(1)}\n{`);

  const codex = (offset, input, output, cacheRead, last) => ({
    timestamp: timing(offset), type: "event_msg", payload: {
      type: "token_count", info: {
        total_token_usage: { input_tokens: input, cached_input_tokens: cacheRead, output_tokens: output, total_tokens: input + output },
        ...(last && { last_token_usage: last }),
      },
    },
  });
  const codexLog = [
    { timestamp: timing(0), type: "turn_context", payload: { model: "gpt-codex" } },
    codex(0, 100, 25, 50),
    codex(1, 100, 25, 50, { input_tokens: 100, output_tokens: 25 }),
    codex(2, 140, 32, 70),
  ].map((entry) => JSON.stringify(entry)).join("\n");
  writeFileSync(join(codexSessions, "test.jsonl"), codexLog);

  const agyTranscript = [
    { step_index: 0, type: "USER_INPUT", created_at: timing(0), content: "private prompt" },
    { step_index: 1, type: "PLANNER_RESPONSE", created_at: timing(0), model: "gemini-4-neon-high", input_tokens: 30, cache_read_tokens: 200, output_tokens: 10, thinking: "private thought" },
    // Compaction checkpoints omit `model` and should inherit the active conversation model.
    { step_index: 2, type: "CHECKPOINT", created_at: timing(1), input_tokens: 12, cache_read_tokens: 240, output_tokens: 8 },
  ].map((entry) => JSON.stringify(entry)).join("\n");
  writeFileSync(join(agyConvLogs, "transcript.jsonl"), `${agyTranscript}\n{`);
  // transcript_full.jsonl mirrors transcript.jsonl and must not be double-counted.
  writeFileSync(join(agyConvLogs, "transcript_full.jsonl"), agyTranscript);
  // A copied brain directory repeats the same conversation ID and step indices and must deduplicate.
  writeFileSync(join(agyCopyLogs, "transcript.jsonl"), agyTranscript);
  // Older Antigravity transcripts omitted `model` and fall back to "unknown".
  writeFileSync(join(agyLegacyLogs, "transcript.jsonl"), JSON.stringify({
    step_index: 1, type: "PLANNER_RESPONSE", created_at: timing(2), input_tokens: 5, cache_read_tokens: 0, output_tokens: 4,
  }));

  const output = execFileSync(process.execPath, [join(__dirname, "../../../scripts/export-local-usage.mjs"), "Device A"], {
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECTS_DIR: claudeProjects, CODEX_HOME: join(root, "codex"), ANTIGRAVITY_HOME: `${agyHome},${agyCopyHome}` },
  });
  assert.doesNotMatch(output, /private|request|sessionId|thought/);
  const { reports } = JSON.parse(output);
  assert.deepEqual(reports, [
    { tool: "claude", from: minute, buckets: [
      { minute, model: "sonnet", input: 8, output: 6, cacheWrite: 4, cacheRead: 2, total: 20 },
      { minute: minute + 1, model: "sonnet", input: 3, output: 40, cacheWrite: 0, cacheRead: 100, total: 143 },
    ] },
    { tool: "codex", from: minute, buckets: [
      { minute, model: "gpt-codex", input: 50, output: 25, cacheWrite: 0, cacheRead: 50, total: 125 },
      { minute: minute + 2, model: "gpt-codex", input: 20, output: 7, cacheWrite: 0, cacheRead: 20, total: 47 },
    ] },
    { tool: "antigravity", from: minute, buckets: [
      { minute, model: "gemini-4-neon-high", input: 30, output: 10, cacheWrite: 0, cacheRead: 200, total: 240 },
      { minute: minute + 1, model: "gemini-4-neon-high", input: 12, output: 8, cacheWrite: 0, cacheRead: 240, total: 260 },
      { minute: minute + 2, model: "unknown", input: 5, output: 4, cacheWrite: 0, cacheRead: 0, total: 9 },
    ] },
  ]);
});

test("local usage snapshots replace atomically, filter by model and preserve coverage gaps", (t) => {
  const loader = createWebLoader((name) => name === "@/runtime/env" ? { ENV: { dbPath: ":memory:" } } : undefined);
  t.after(() => loader.load("server/storage/db").db().close());
  const { parseLocalUsageReport, parseLocalUsageBounds, readLocalUsageTrend, saveLocalUsageReport } = loader.load("server/storage/local-usage");
  const start = 30_000_000;
  const now = (start + 160) * 60_000;
  const bucket = (minute, model, total) => ({ minute, model, input: total, output: 0, cacheWrite: 0, cacheRead: 0, total });
  const report = {
    version: 1, source: "Device A", capturedAt: now,
    reports: [{ tool: "claude", from: start + 30, buckets: [bucket(start + 30, "sonnet", 500), bucket(start + 150, "opus", 40)] }],
  };
  const bounds = parseLocalUsageBounds([start, start + 60, start + 120, start + 180, start + 240].join(","));
  assert.deepEqual(parseLocalUsageBounds(`${start},${start + 1}`), [start, start + 1]);
  assert.equal(parseLocalUsageBounds(`${start},${start}`), null);
  assert.deepEqual(parseLocalUsageReport(report, now), report);
  assert.equal(saveLocalUsageReport(report, now), 1);
  assert.equal(saveLocalUsageReport(report, now + 2), 0);

  const all = readLocalUsageTrend(bounds, { source: null, tool: null, model: null });
  assert.deepEqual(all.points.map((point) => [point.tokens?.total, point.partial]), [[500, true], [0, false], [40, true], [undefined, true]]);
  assert.deepEqual(all.models, ["opus", "sonnet"]);
  const opus = readLocalUsageTrend(bounds, { source: "Device A", tool: "claude", model: "opus" });
  assert.deepEqual(opus.points.map((point) => point.tokens?.total), [undefined, 0, 40, undefined]);

  report.reports[0].buckets = [bucket(start + 150, "opus", 55)];
  assert.equal(saveLocalUsageReport({ ...report, capturedAt: now - 1 }, now), 0);
  assert.equal(saveLocalUsageReport({ ...report, capturedAt: now + 1 }, now + 1), 1);
  assert.deepEqual(readLocalUsageTrend(bounds, { source: null, tool: null, model: null }).points.map((point) => point.tokens?.total),
    [undefined, 0, 55, undefined]);
  report.reports[0].buckets.push(report.reports[0].buckets[0]);
  assert.equal(parseLocalUsageReport(report, now), null);
});

test("the device token authorizes only the upload endpoint", async (t) => {
  const token = "synthetic-usage-upload-token";
  const env = { dbPath: ":memory:", dashboardPassword: "test-only", localUsageUploadToken: "" };
  const loader = createWebLoader((name) => name === "@/runtime/env" ? { ENV: env } : undefined);
  const { POST } = loader.load("app/api/local-usage/upload/route");
  const { NextRequest } = webRequire("next/server");
  const { middleware } = loader.load("middleware");
  const url = "http://localhost/api/local-usage";
  const headers = { authorization: `Bearer ${token}` };
  const capturedAt = Date.now();
  const report = { version: 1, source: "Device A", capturedAt, reports: [{ tool: "claude", from: Math.floor(capturedAt / 60_000), buckets: [] }] };
  const upload = (options = {}) => new Request(`${url}/upload`, { method: "POST", body: JSON.stringify(report), ...options });
  assert.equal((await POST(upload({ headers }))).status, 503);
  env.localUsageUploadToken = token;
  assert.equal((await POST(upload())).status, 401);
  assert.equal((await POST(upload({ headers: { authorization: "Bearer incorrect" } }))).status, 401);
  assert.equal((await POST(upload({ headers, body: "{" }))).status, 400);
  assert.equal((await POST(upload({ headers: { ...headers, "content-length": `${17 * 1024 * 1024}` } }))).status, 413);
  const block = new Uint8Array(1024 * 1024);
  const body = new ReadableStream({ start(controller) { for (let i = 0; i < 17; i++) controller.enqueue(block); controller.close(); } });
  assert.equal((await POST(upload({ headers, body, duplex: "half" }))).status, 413);

  t.after(() => loader.load("server/storage/db").db().close());
  assert.deepEqual(await (await POST(upload({ headers }))).json(), { source: "Device A", updated: 1 });
  assert.deepEqual(await (await POST(upload({ headers }))).json(), { source: "Device A", updated: 0 });
  assert.equal((await middleware(new NextRequest(url, { headers }))).status, 401);
  assert.equal((await middleware(new NextRequest(url, { headers, method: "POST" }))).status, 401);
  assert.equal((await middleware(new NextRequest(`${url}/upload`, { headers }))).status, 401);
  assert.equal((await middleware(new NextRequest(`${url}/upload`, { headers, method: "POST" }))).status, 200);
});

test("today's bounds cover the whole day so future hours render as upcoming", () => {
  const { buildLocalUsageBounds, MINUTE_MS } = createWebLoader().load("shared/local-usage");
  const now = new Date(2026, 11, 1, 15, 42);
  const bounds = buildLocalUsageBounds("today", now);
  assert.equal(bounds.length, 25);
  assert.equal(bounds[0] * MINUTE_MS, new Date(2026, 11, 1).getTime());
  assert.equal(bounds.at(-1) - bounds[0], 24 * 60);
  assert.equal(buildLocalUsageBounds("7d", now).length, 8);
});

test("the local usage chart separates future, gap, zero, partial and peak buckets", () => {
  const { buildLocalUsageChart, compactTokens, niceAxisTop, MINUTE_MS } = createWebLoader().load("shared/local-usage");
  const start = 30_000_000;
  const bounds = [0, 1, 2, 3, 4, 5].map((hour) => start + hour * 60);
  const tokens = (total) => ({ input: total / 2, output: 0, cacheWrite: 0, cacheRead: total / 2, total });
  const points = [
    { minute: bounds[0], tokens: tokens(1200), partial: false },
    { minute: bounds[1], tokens: null, partial: true },
    { minute: bounds[2], tokens: tokens(0), partial: false },
    { minute: bounds[3], tokens: tokens(400), partial: true },
    { minute: bounds[4], tokens: null, partial: true },
  ];
  // "now" falls inside the fourth bucket; the fifth has not started.
  const now = (bounds[3] + 30) * MINUTE_MS;
  const chart = buildLocalUsageChart(points, bounds, "total", now);
  assert.deepEqual(chart.columns.map((column) => [column.state, column.value, column.partial, column.current]), [
    ["value", 1200, false, false],
    ["gap", null, false, false],
    ["zero", 0, false, false],
    ["value", 400, true, true],
    ["future", null, false, false],
  ]);
  assert.equal(chart.total, 1600);
  assert.equal(chart.peakIndex, 0);
  assert.equal(chart.axisTop, 2000);
  assert.equal(chart.hasData, true);
  assert.equal(buildLocalUsageChart(points, bounds, "output", now).peakIndex, -1);
  assert.equal(buildLocalUsageChart([points[1], points[4]], bounds, "total", now).hasData, false);

  assert.deepEqual([999, 118_000, 3_124_880, 26_800_000, 2_500_000_000].map(compactTokens), ["999", "118K", "3.1M", "27M", "2.5B"]);
  assert.deepEqual([0, 9_034_880, 26_800_000].map(niceAxisTop), [2, 10_000_000, 40_000_000]);
});

test("an idle current bucket with an upload inside it counts as zero so far", () => {
  const { buildLocalUsageChart, MINUTE_MS } = createWebLoader().load("shared/local-usage");
  const bounds = [30_000_000, 30_000_060];
  const points = [{ minute: bounds[0], tokens: null, partial: true }];
  const now = (bounds[0] + 40) * MINUTE_MS;
  const before = (bounds[0] - 5) * MINUTE_MS;
  const inside = (bounds[0] + 30) * MINUTE_MS;
  assert.equal(buildLocalUsageChart(points, bounds, "total", now, before).columns[0].state, "gap");
  assert.deepEqual(
    (({ state, value, partial }) => ({ state, value, partial }))(buildLocalUsageChart(points, bounds, "total", now, inside).columns[0]),
    { state: "zero", value: 0, partial: true },
  );
});

test("month-to-date and custom ranges split at local midnights, hours and minutes", () => {
  const { buildLocalUsageBounds, MINUTE_MS } = createWebLoader().load("shared/local-usage");
  const minute = (day, h, m) => new Date(2026, 11, day, h, m).getTime() / MINUTE_MS;
  const now = new Date(2026, 11, 17, 15, 42);
  const month = buildLocalUsageBounds("mtd", now);
  assert.equal(month[0], minute(1, 0, 0));
  assert.equal(month.at(-1), minute(17, 15, 43));
  const span = (start, end) => buildLocalUsageBounds({ start, end }, now);
  assert.deepEqual(span(minute(1, 23, 45), minute(2, 1, 10)),
    [minute(1, 23, 45), minute(2, 0, 0), minute(2, 1, 0), minute(2, 1, 10)]);
  assert.equal(span(minute(1, 12, 0), minute(1, 13, 0)).length, 61);
});

test("daily and model costs reconcile across devices and preserve unknown prices", t => {
  const loader = createWebLoader(name => name === "@/runtime/env" ? { ENV: { dbPath: ":memory:" } } : undefined);
  t.after(() => loader.load("server/storage/db").db().close());
  const { readLocalUsageTrend, saveLocalUsageReport } = loader.load("server/storage/local-usage");
  const { summarizeUsage } = loader.load("components/dashboard/LocalUsageBreakdown");
  const { buildLocalUsageChart } = loader.load("shared/local-usage");
  const first = new Date(2026, 11, 1).getTime() / 60_000;
  const second = new Date(2026, 11, 2).getTime() / 60_000;
  const end = second + 1440;
  const counts = { input: 1_000_000, output: 100_000, cacheRead: 1_000_000, cacheWrite: 100_000, total: 2_200_000 };
  for (const source of ["Laptop", "Desktop"]) {
    const buckets = [{ minute: first, model: "claude-opus-5-5", ...counts }];
    if (source === "Desktop") buckets.push({ minute: second, model: "unlisted", ...counts });
    saveLocalUsageReport({ version: 1, capturedAt: end * 60_000, source, reports: [{tool:"claude", from:first, buckets}] }, end * 60_000);
  }
  function summary(source) {
    const bounds = [first, second, end];
    const { points } = readLocalUsageTrend(bounds, { source, model:null, tool:null });
    const { columns } = buildLocalUsageChart(points, bounds, "total", end * 60_000);
    return summarizeUsage(points, columns);
  }
  assert.equal(summary(null).total.total, 6_600_000);
  assert.equal(summary(null).total.usd, null);
  assert.equal(summary(null).total.knownUsd, 13.4);
  assert.equal(summary(null).total.hasPriced, true);
  assert.equal(summary(null).total.hasUnpriced, true);
  assert.equal(summary(null).days.get("2026-12-01").total.usd, 13.4);
  assert.equal(summary(null).days.get("2026-12-02").total.usd, null);
  assert.equal(summary(null).days.get("2026-12-02").total.hasPriced, false);
  assert.equal(summary(null).days.get("2026-12-02").total.hasUnpriced, true);
  assert.equal(summary("Laptop").total.usd, 6.7);
  assert.equal(summary("Laptop").days.get("2026-12-02").total.usd, 0);
});

test("reports accept all three local tools and price Antigravity models including effort suffixes", (t) => {
  const loader = createWebLoader((name) => name === "@/runtime/env" ? { ENV: { dbPath: ":memory:" } } : undefined);
  t.after(() => loader.load("server/storage/db").db().close());
  const { parseLocalUsageReport, readLocalUsageTrend, saveLocalUsageReport } = loader.load("server/storage/local-usage");
  const { estimateLocalUsageUsd } = loader.load("server/usage/local-usage-prices");
  const start = 30_000_000;
  const now = (start + 60) * 60_000;
  const geminiCounts = { input: 1_000_000, output: 100_000, cacheWrite: 0, cacheRead: 2_000_000, total: 3_100_000 };
  const claudeCounts = { input: 1_000_000, output: 100_000, cacheWrite: 100_000, cacheRead: 1_000_000, total: 2_200_000 };
  const report = {
    version: 1, source: "Device A", capturedAt: now,
    reports: [
      { tool: "claude", from: start, buckets: [] },
      { tool: "codex", from: start, buckets: [] },
      {
        tool: "antigravity", from: start,
        buckets: [
          { minute: start, model: "gemini-4-neon-high", ...geminiCounts },
          { minute: start + 1, model: "claude-opus-5-5-medium", ...claudeCounts },
        ],
      },
    ],
  };
  assert.deepEqual(parseLocalUsageReport(report, now), report);
  assert.equal(saveLocalUsageReport(report, now), 3);

  const trend = readLocalUsageTrend([start, start + 60], { source: "Device A", tool: "antigravity", model: null });
  assert.deepEqual(trend.tools, ["antigravity", "claude", "codex"]);
  assert.deepEqual(trend.models, ["claude-opus-5-5-medium", "gemini-4-neon-high"]);
  const models = Object.fromEntries(trend.points[0].models.map((entry) => [entry.model, entry.usd]));
  assert.equal(models["gemini-4-neon-high"], 4.8);
  assert.equal(models["claude-opus-5-5-medium"], 6.7);
  assert.equal(estimateLocalUsageUsd("gemini-2.5-pro", geminiCounts), 2.5);
  assert.equal(estimateLocalUsageUsd("gemini-4-neon-high", { ...geminiCounts, cacheWrite: 1 }), null);
});

test("local usage prices Claude 5.6, Codex review, Gemini tiers and GPT-6.3 without guessing unknown variants", () => {
  const { estimateLocalUsageUsd } = createWebLoader().load("server/usage/local-usage-prices");
  const cost = (model, input, output, cacheRead, cacheWrite = 0) => estimateLocalUsageUsd(model, {
    input, output, cacheRead, cacheWrite, total: input + output + cacheRead + cacheWrite,
  });
  assert.equal(cost("claude-opus-5-6", 1_000_000, 100_000, 3_000_000, 200_000), 7.6);
  assert.equal(cost("claude-sonnet-5-6", 1_000_000, 100_000, 3_000_000, 200_000), 3.8);
  assert.equal(cost("codex-auto-review", 5_757_388, 146_660, 121_351_480), 3.7544992);
  assert.equal(cost("gemini-4-hydrogen-tiered-high", 57_649, 12_870, 54_770), 0.18710625);
  assert.equal(cost("gpt-6.3-astra", 8_252_163, 1_340_038, 666_148_315), 386.07815);
  assert.equal(cost("gpt-6.3-astra-healthcare", 0, 0, 0, 1_000_000), 10);
  assert.equal(cost("gemini-4-helium-tiered-xhigh", 1_000_000, 0, 0), 1.5);
  assert.equal(cost("gemini-4-hydrogen-tiered-medium", 0, 0, 0, 1), null);
  assert.equal(cost("gemini-4-hydrogen-unknown-high", 1, 0, 0), null);
  assert.equal(cost("gpt-6.3-astra-tiered-high", 1, 0, 0), null);
  assert.equal(cost("codex-auto-review-preview", 1, 0, 0), null);
});

test("the cost table distinguishes sub-cent usage from zero and explains auto-review estimates", () => {
  const loader = createWebLoader();
  const { LocalUsageBreakdown } = loader.load("components/dashboard/LocalUsageBreakdown");
  const { emptyTokenCounts } = loader.load("shared/local-usage");
  const { renderToStaticMarkup } = webRequire("react-dom/server");
  const row = { ...emptyTokenCounts(), durationMs: 0, timedOutput: 0, usd: 0 };
  const models = [
    { ...row, model: "claude-sonnet-4-5", input: 36, output: 22, total: 58, usd: 0.000438 },
    { ...row, model: "codex-auto-review", input: 1_000_000, total: 1_000_000, usd: 0.2 },
    { ...row, model: "idle" },
  ];
  const html = renderToStaticMarkup(webRequire("react").createElement(LocalUsageBreakdown, {
    points: [{ minute: 1, models }], columns: [{ state: "value", value: 1_000_058 }],
  }));
  assert.match(html, /\$0\.00044</);
  assert.match(html, /\$0\.00</);
  assert.match(html, /GPT-5\.6 Luna/);
});

test("a single chart column prices Flash usage on both sides of the promotion cutoff", t => {
  const loader = createWebLoader(name => name === "@/runtime/env" ? { ENV: { dbPath: ":memory:" } } : undefined);
  t.after(() => loader.load("server/storage/db").db().close());
  const { readLocalUsageTrend, saveLocalUsageReport } = loader.load("server/storage/local-usage");
  const cutoff = Date.UTC(2027, 0, 1) / 60_000;
  const now = (cutoff + 1) * 60_000;
  const buckets = [cutoff - 1, cutoff].map(minute => ({
    minute, model: "gemini-3.8-flash-high", input: 1_000_000, output: 100_000,
    cacheWrite: 0, cacheRead: 1_000_000, total: 2_100_000,
  }));
  saveLocalUsageReport({ version: 1, source: "Laptop", capturedAt: now,
    reports: [{ tool: "antigravity", from: cutoff - 1, buckets }] }, now);
  const costs = bounds => readLocalUsageTrend(bounds, { source: null, tool: null, model: null })
    .points.map(point => point.models[0].usd);
  assert.deepEqual(costs([cutoff - 1, cutoff, cutoff + 1]), [1.2, 2.4]);
  assert.deepEqual(costs([cutoff - 1, cutoff + 1]), [1.2 + 2.4]);
});

test("the local exporter skips a tool that fails to read without blocking other tools", (t) => {
  const root = mkdtempSync(join(tmpdir(), "quota-local-usage-err-"));
  const restore = [];
  t.after(() => {
    for (const target of restore) {
      try { chmodSync(target, 0o700); } catch {}
    }
    rmSync(root, { recursive: true, force: true });
  });

  const claudeProjects = join(root, "projects");
  const codexSessions = join(root, "codex", "sessions");
  mkdirSync(claudeProjects, { recursive: true });
  mkdirSync(codexSessions, { recursive: true });
  const minute = Math.floor(Date.now() / 60_000) - 60;
  const timestamp = new Date(minute * 60_000).toISOString();
  writeFileSync(join(claudeProjects, "ok.jsonl"), JSON.stringify({
    timestamp, requestId: "r1",
    message: { id: "m1", model: "sonnet", usage: { input_tokens: 10, output_tokens: 5 } },
  }));
  writeFileSync(join(codexSessions, "ok.jsonl"), [
    { timestamp, type: "turn_context", payload: { model: "gpt-codex" } },
    { timestamp, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 20, output_tokens: 4, total_tokens: 24 } } } },
  ].map((entry) => JSON.stringify(entry)).join("\n"));

  const runExporter = (env) => spawnSync(process.execPath, [join(__dirname, "../../../scripts/export-local-usage.mjs"), "Device A"], {
    encoding: "utf8", env: { ...process.env, ...env },
  });

  // Case 1: Antigravity brain path is unreadable (EACCES when non-root, ENOTDIR fallback for root).
  const badDirHome = join(root, "agy-bad-dir");
  mkdirSync(badDirHome, { recursive: true });
  const badBrain = join(badDirHome, "brain");
  if (process.getuid?.() !== 0) {
    mkdirSync(badBrain, { recursive: true });
    chmodSync(badBrain, 0o000);
    restore.push(badBrain);
  } else {
    writeFileSync(badBrain, "not-a-directory");
  }
  const dirFailure = runExporter({ CLAUDE_PROJECTS_DIR: claudeProjects, CODEX_HOME: join(root, "codex"), ANTIGRAVITY_HOME: badDirHome });
  assert.equal(dirFailure.status, 0);
  assert.match(dirFailure.stderr, /Skipping antigravity usage:/);
  assert.deepEqual(JSON.parse(dirFailure.stdout).reports.map((report) => report.tool), ["claude", "codex"]);

  // Case 2: One Antigravity transcript fails to read; omit the partial antigravity report while keeping Claude and Codex.
  const badFileHome = join(root, "agy-bad-file");
  const goodLogs = join(badFileHome, "brain", "conv-ok", ".system_generated", "logs");
  const badLogs = join(badFileHome, "brain", "conv-bad", ".system_generated", "logs");
  mkdirSync(goodLogs, { recursive: true });
  mkdirSync(badLogs, { recursive: true });
  writeFileSync(join(goodLogs, "transcript.jsonl"), JSON.stringify({
    step_index: 1, created_at: timestamp, model: "gemini-4-neon-high", input_tokens: 10, output_tokens: 2,
  }));
  const badTranscript = join(badLogs, "transcript.jsonl");
  if (process.getuid?.() !== 0) {
    writeFileSync(badTranscript, "{}");
    chmodSync(badTranscript, 0o000);
    restore.push(badTranscript);
  } else {
    mkdirSync(badTranscript);
  }
  const fileFailure = runExporter({ CLAUDE_PROJECTS_DIR: claudeProjects, CODEX_HOME: join(root, "codex"), ANTIGRAVITY_HOME: badFileHome });
  assert.equal(fileFailure.status, 0);
  assert.match(fileFailure.stderr, /Skipping antigravity usage:/);
  assert.deepEqual(JSON.parse(fileFailure.stdout).reports.map((report) => report.tool), ["claude", "codex"]);

  // Case 3: When no other tool produced events, surface the read error rather than reporting empty directories.
  const onlyFailed = runExporter({
    CLAUDE_PROJECTS_DIR: join(root, "missing-claude"),
    CODEX_HOME: join(root, "missing-codex"),
    ANTIGRAVITY_HOME: badFileHome,
  });
  assert.equal(onlyFailed.status, 1);
  assert.doesNotMatch(onlyFailed.stderr, /No Claude Code/);
});

test("the local exporter records response durations for Claude, Codex and Antigravity without counting tool or idle time", (t) => {
  const root = mkdtempSync(join(tmpdir(), "quota-local-usage-tps-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const claudeProjects = join(root, "projects");
  const codexSessions = join(root, "codex", "sessions");
  const agyLogs = join(root, "antigravity", "brain", "conv-tps", ".system_generated", "logs");
  mkdirSync(claudeProjects, { recursive: true });
  mkdirSync(codexSessions, { recursive: true });
  mkdirSync(agyLogs, { recursive: true });

  const baseMs = (Math.floor(Date.now() / 60_000) - 30) * 60_000;
  const at = (sec) => new Date(baseMs + sec * 1000).toISOString();
  const baseMinute = Math.floor(baseMs / 60_000);

  // Claude: user trigger -> thinking (+1s) -> tool_use (+2s), plus a mid-stream copy with only +1s.
  const claudeUser = { type: "user", uuid: "u1", timestamp: at(0), message: { role: "user", content: "hi" } };
  const claudeThink = {
    type: "assistant", uuid: "a1", parentUuid: "u1", timestamp: at(1), requestId: "req-1",
    message: { id: "msg-1", model: "claude-opus-5-5", usage: { input_tokens: 100, output_tokens: 200 } },
  };
  const claudeTool = {
    type: "assistant", uuid: "a2", parentUuid: "a1", timestamp: at(2), requestId: "req-1",
    message: { id: "msg-1", model: "claude-opus-5-5", usage: { input_tokens: 100, output_tokens: 200 } },
  };
  writeFileSync(join(claudeProjects, "copy.jsonl"), [claudeUser, claudeThink].map((x) => JSON.stringify(x)).join("\n"));
  writeFileSync(join(claudeProjects, "full.jsonl"), [claudeUser, claudeThink, claudeTool].map((x) => JSON.stringify(x)).join("\n"));

  // Codex: generation finishes at +4s, tool runs 6s until token_count at +10s; then 30m idle after task_complete.
  const codexEntries = [
    { timestamp: at(0), type: "turn_context", payload: { model: "gpt-6.2-astra" } },
    { timestamp: at(0), type: "response_item", payload: { role: "user" } },
    { timestamp: at(4), type: "response_item", payload: { type: "custom_tool_call" } },
    { timestamp: at(4), type: "token_usage_record" },
    { timestamp: at(10), type: "response_item", payload: { type: "custom_tool_call_output" } },
    { timestamp: at(10), type: "event_msg", payload: { type: "token_count", info: {
      total_token_usage: { input_tokens: 500, output_tokens: 160, total_tokens: 660 },
      last_token_usage: { input_tokens: 500, output_tokens: 160, total_tokens: 660 },
    } } },
    { timestamp: at(11), type: "event_msg", payload: { type: "task_complete" } },
    // Second turn starts 2 minutes later; idle gap must not be included.
    { timestamp: at(120), type: "event_msg", payload: { type: "task_started" } },
    { timestamp: at(120), type: "response_item", payload: { role: "user" } },
    { timestamp: at(122), type: "response_item", payload: { role: "assistant" } },
    { timestamp: at(122), type: "event_msg", payload: { type: "token_count", info: {
      total_token_usage: { input_tokens: 700, output_tokens: 260, total_tokens: 960 },
      last_token_usage: { input_tokens: 200, output_tokens: 100, total_tokens: 300 },
    } } },
  ];
  writeFileSync(join(codexSessions, "rollout.jsonl"), codexEntries.map((x) => JSON.stringify(x)).join("\n"));

  // Antigravity: tool-calling PLANNER_RESPONSE -> GENERIC (+3s) is timed; final reply -> USER_INPUT (+120s) is untimed.
  const agyEntries = [
    { step_index: 0, type: "USER_INPUT", created_at: at(0) },
    { step_index: 1, type: "PLANNER_RESPONSE", created_at: at(0), model: "gemini-4-neon-high", input_tokens: 100, output_tokens: 300, tool_calls: [{ name: "read" }] },
    { step_index: 2, type: "GENERIC", created_at: at(3) },
    { step_index: 3, type: "PLANNER_RESPONSE", created_at: at(5), model: "gemini-4-neon-high", input_tokens: 100, output_tokens: 500 },
    { step_index: 4, type: "USER_INPUT", created_at: at(125) },
  ];
  writeFileSync(join(agyLogs, "transcript.jsonl"), agyEntries.map((x) => JSON.stringify(x)).join("\n"));

  const output = execFileSync(process.execPath, [join(__dirname, "../../../scripts/export-local-usage.mjs"), "Device T"], {
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECTS_DIR: claudeProjects, CODEX_HOME: join(root, "codex"), ANTIGRAVITY_HOME: join(root, "antigravity") },
  });
  const byTool = Object.fromEntries(JSON.parse(output).reports.map((report) => [report.tool, report.buckets]));
  assert.deepEqual(byTool.claude, [
    { minute: baseMinute, model: "claude-opus-5-5", input: 100, output: 200, cacheWrite: 0, cacheRead: 0, total: 300, durationMs: 2000, timedOutput: 200 },
  ]);
  assert.deepEqual(byTool.codex, [
    { minute: baseMinute, model: "gpt-6.2-astra", input: 500, output: 160, cacheWrite: 0, cacheRead: 0, total: 660, durationMs: 4000, timedOutput: 160 },
    { minute: baseMinute + 2, model: "gpt-6.2-astra", input: 200, output: 100, cacheWrite: 0, cacheRead: 0, total: 300, durationMs: 2000, timedOutput: 100 },
  ]);
  assert.deepEqual(byTool.antigravity, [
    { minute: baseMinute, model: "gemini-4-neon-high", input: 200, output: 800, cacheWrite: 0, cacheRead: 0, total: 1000, durationMs: 3000, timedOutput: 300 },
  ]);
});

test("storage validates timing fields, migrates legacy buckets, and renders weighted per-model tok/s", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quota-local-usage-db-"));
  const dbPath = join(dir, "legacy.sqlite");
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // Create a pre-tok/s SQLite database lacking duration_ms and timed_output columns.
  const Database = webRequire("better-sqlite3");
  const legacy = new Database(dbPath);
  const start = new Date(2026, 11, 1, 10, 0).getTime() / 60_000;
  const hour2 = start + 60;
  const end = start + 120;
  legacy.exec(`
    CREATE TABLE local_usage_reports (source TEXT NOT NULL, tool TEXT NOT NULL, from_minute INTEGER NOT NULL, captured_at INTEGER NOT NULL, imported_at INTEGER NOT NULL, PRIMARY KEY (source, tool));
    CREATE TABLE local_usage_buckets (source TEXT NOT NULL, tool TEXT NOT NULL, minute INTEGER NOT NULL, model TEXT NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL, cache_write INTEGER NOT NULL, cache_read INTEGER NOT NULL, total INTEGER NOT NULL, PRIMARY KEY (source, tool, minute, model));
  `);
  legacy.prepare("INSERT INTO local_usage_reports VALUES (?, ?, ?, ?, ?)").run("Legacy", "claude", start, end * 60_000, end * 60_000);
  legacy.prepare("INSERT INTO local_usage_buckets VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run("Legacy", "claude", start, "claude-opus-5-5", 10, 50, 0, 0, 60);
  legacy.close();

  const loader = createWebLoader((name) => name === "@/runtime/env" ? { ENV: { dbPath } } : undefined);
  t.after(() => loader.load("server/storage/db").db().close());
  const { parseLocalUsageReport, readLocalUsageTrend, saveLocalUsageReport } = loader.load("server/storage/local-usage");
  const { buildLocalUsageChart, tokensPerSecond } = loader.load("shared/local-usage");
  const { LocalUsageBreakdown, summarizeUsage } = loader.load("components/dashboard/LocalUsageBreakdown.tsx");
  const React = webRequire("react");
  const { renderToStaticMarkup } = webRequire("react-dom/server");

  const validBucket = (overrides) => ({
    minute: start, model: "claude-opus-5-5", input: 100, output: 200, cacheWrite: 0, cacheRead: 0, total: 300, ...overrides,
  });
  const wrap = (buckets) => ({ version: 1, source: "Modern", capturedAt: end * 60_000, reports: [{ tool: "claude", from: start, buckets }] });
  assert.equal(parseLocalUsageReport(wrap([validBucket({ durationMs: 1000, timedOutput: 250 })]), end * 60_000), null);
  assert.equal(parseLocalUsageReport(wrap([validBucket({ durationMs: 1000, timedOutput: 0 })]), end * 60_000), null);
  assert.equal(parseLocalUsageReport(wrap([validBucket({ durationMs: 0, timedOutput: 10 })]), end * 60_000), null);
  assert.equal(parseLocalUsageReport(wrap([validBucket({ durationMs: -1, timedOutput: 10 })]), end * 60_000), null);

  const report = wrap([
    validBucket({ minute: start, model: "claude-opus-5-5", output: 100, total: 200, durationMs: 1000, timedOutput: 100 }),
    validBucket({ minute: hour2, model: "claude-opus-5-5", output: 300, total: 400, durationMs: 3000, timedOutput: 300 }),
    validBucket({ minute: hour2, model: "gpt-6.2-astra", output: 700, total: 800, durationMs: 4000, timedOutput: 200 }),
  ]);
  assert.ok(parseLocalUsageReport(report, end * 60_000));
  assert.equal(saveLocalUsageReport(report, end * 60_000), 1);

  const bounds = [start, hour2, end];
  const trend = readLocalUsageTrend(bounds, { source: null, tool: null, model: null });
  const chart = buildLocalUsageChart(trend.points, bounds, "tps", end * 60_000);
  // Hour 1: 100 timed output / 1s = 100 tok/s (legacy 50 output is untimed and excluded).
  // Hour 2: (300 + 200) / (3s + 4s) = 500 / 7 tok/s.
  // Overall weighted average: 600 / 8s = 75 tok/s.
  assert.equal(chart.columns[0].value, 100);
  assert.ok(Math.abs(chart.columns[1].value - 500 / 7) < 1e-9);
  assert.equal(chart.averageTps, 75);
  assert.equal(chart.peakIndex, 0);

  const summary = summarizeUsage(trend.points, chart.columns);
  const opus = summary.models.get("claude-opus-5-5");
  const astra = summary.models.get("gpt-6.2-astra");
  assert.equal(tokensPerSecond(opus.timedOutput, opus.durationMs), 100);
  assert.equal(tokensPerSecond(astra.timedOutput, astra.durationMs), 50);
  assert.equal(tokensPerSecond(summary.total.timedOutput, summary.total.durationMs), 75);

  const html = renderToStaticMarkup(React.createElement(LocalUsageBreakdown, { points: trend.points, columns: chart.columns }));
  assert.match(html, /输出速度 \(tok\/s\)/);
  assert.match(html, />100</);
  assert.match(html, />50\.0</);
  assert.match(html, />75\.0</);
});
