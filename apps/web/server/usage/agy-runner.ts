import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import type { CliRunner, CliRunResult } from "@quota/core";
import { NotConfiguredError } from "@quota/core";
import { ENV } from "@/runtime/env";

export interface AgyRunnerConfig {
  binary: string;
  homeRoot: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
}

const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const DEFAULT_TIMEOUT_MS = 90_000;
const DEFAULT_MAX_OUTPUT_BYTES = 1_048_576;
const AUTH_PROMPT = "Authentication required";
const PASSTHROUGH_ENV = ["LANG", "LC_ALL", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy"];
// Answers agy's login-URL launch attempt so it never opens a browser on the server.
const BROWSER_STUB = "#!/bin/sh\nexit 1\n";

export function agyHomeFor(homeRoot: string, accountId: string): string {
  if (!ACCOUNT_ID.test(accountId)) throw new Error("账号 ID 不能用作 agy 目录名");
  return join(resolve(homeRoot), accountId);
}

export function agyTokenPath(home: string): string {
  return join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token");
}

// ENV may come from a test mock without the agy keys; the defaults must hold either way.
export function agyRunnerConfigFromEnv(): AgyRunnerConfig {
  return {
    binary: ENV.agyCliPath || "agy",
    homeRoot: ENV.agyHomeDir ? resolve(ENV.agyHomeDir) : join(dirname(resolve(ENV.dbPath)), "agy"),
  };
}

// One agy per process; kept on globalThis because route bundles may load separate copies of this module.
const processState = globalThis as typeof globalThis & { quotaAgyQueue?: Promise<unknown> };

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = (processState.quotaAgyQueue ?? Promise.resolve()).then(task);
  processState.quotaAgyQueue = next.catch(() => undefined);
  return next;
}

// Queued behind runs so an active run cannot outlive, or recreate, a deleted account's home.
export async function removeAgyHome(homeRoot: string, accountId: string): Promise<void> {
  const home = agyHomeFor(homeRoot, accountId);
  return enqueue(() => rm(home, { recursive: true, force: true }));
}

// The DB rows are already gone; a leftover directory must not turn the deletion into an error.
export async function removeAgyHomeQuietly(accountId: string, homeRoot = agyRunnerConfigFromEnv().homeRoot): Promise<void> {
  try { await removeAgyHome(homeRoot, accountId); }
  catch { console.warn(`Failed to remove agy home for account ${accountId}`); }
}

// Never require() the token: a parse error would echo its contents into logs.
async function readAccountEmail(tokenPath: string): Promise<string | null | undefined> {
  let raw: string;
  try {
    raw = await readFile(tokenPath, "utf8");
  } catch {
    return undefined;
  }
  try {
    const email = (JSON.parse(raw) as { id_token_email?: unknown } | null)?.id_token_email;
    return typeof email === "string" && email ? email : null;
  } catch {
    return null;
  }
}

function killGroup(pid: number | undefined): void {
  if (pid == null) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

async function runAgy(config: AgyRunnerConfig, accountId: string): Promise<CliRunResult> {
  const home = agyHomeFor(config.homeRoot, accountId);
  // Only the login script creates the home; a token file implies it exists.
  const accountEmail = await readAccountEmail(agyTokenPath(home));
  // Without a token agy prints a login URL and then blocks for a minute.
  if (accountEmail === undefined) return { stdout: "", timedOut: false, authRequired: true, accountEmail: null };

  const privateDir = await mkdtemp(join(tmpdir(), "quota-agy-"));
  try {
    for (const name of ["open", "xdg-open"]) {
      await writeFile(join(privateDir, name), BROWSER_STUB, { mode: 0o700 });
    }
    const env: Record<string, string> = {
      HOME: home,
      // A non-empty SSH_TTY makes agy keep its token in $HOME instead of the system keychain.
      SSH_TTY: "quota-dashboard",
      AGY_CLI_DISABLE_AUTO_UPDATE: "true",
      BROWSER: join(privateDir, "open"),
      PATH: [privateDir, process.env.PATH].filter(Boolean).join(delimiter),
      TMPDIR: privateDir,
    };
    for (const key of PASSTHROUGH_ENV) {
      const value = process.env[key];
      if (value != null) env[key] = value;
    }
    return await spawnAgy(config, privateDir, env, accountEmail);
  } finally {
    // A leftover temp dir must not turn a finished run into a failure.
    await rm(privateDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function spawnAgy(config: AgyRunnerConfig, cwd: string, env: Record<string, string>, accountEmail: string | null): Promise<CliRunResult> {
  const maxBytes = config.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  // A detached child leads its own process group, so descendants such as MCP servers die with it.
  const child = spawn(config.binary, ["-p", "/usage", "--output-format", "json"], {
    // Next's ProcessEnv typing requires NODE_ENV, which agy must not inherit.
    cwd, env: env as NodeJS.ProcessEnv, detached: true, stdio: ["ignore", "pipe", "pipe"],
  });
  const chunks: Buffer[] = [];
  let bytes = 0;
  let stderrTail = "";
  let timedOut = false;
  let authRequired = false;
  // Event handlers must not throw; the finally below reports a failed kill.
  const stop = () => { try { killGroup(child.pid); } catch { /* retried in finally */ } };
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
    // A descendant that left the group could otherwise hold the pipes open forever.
    child.stdout.destroy();
    child.stderr.destroy();
  }, config.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  child.stdout.on("data", (chunk: Buffer) => {
    const kept = chunk.subarray(0, maxBytes - bytes);
    chunks.push(kept);
    bytes += kept.length;
    // Also covers a chunk that arrives after the cap was filled exactly.
    if (kept.length < chunk.length) stop();
  });
  // stderr may carry the login URL; it is matched in memory and never logged or returned.
  child.stderr.on("data", (chunk: Buffer) => {
    const text = stderrTail + chunk.toString("utf8");
    if (!authRequired && text.includes(AUTH_PROMPT)) {
      authRequired = true;
      stop();
    }
    // The prompt and a long login URL can arrive in one chunk, so search before trimming; keep just enough for a split prompt.
    stderrTail = text.slice(-(AUTH_PROMPT.length - 1));
  });
  // Descendants inherit the pipes; ending the group lets "close" fire once the leader is gone.
  child.once("exit", stop);

  try {
    await new Promise<void>((resolveClose, rejectSpawn) => {
      child.once("close", () => resolveClose());
      child.once("error", rejectSpawn);
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new NotConfiguredError("未找到 agy，可通过 AGY_CLI_PATH 指定路径");
    throw error;
  } finally {
    clearTimeout(timer);
    killGroup(child.pid);
  }
  return { stdout: Buffer.concat(chunks).toString("utf8"), timedOut, authRequired, accountEmail };
}

export function createAgyRunner(config: AgyRunnerConfig): (accountId: string) => CliRunner {
  return (accountId) => ({
    agyUsage: () => enqueue(() => runAgy(config, accountId)),
  });
}
