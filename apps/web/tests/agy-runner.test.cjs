const { test } = require("node:test");
const assert = require("node:assert/strict");
const { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const { tmpdir } = require("node:os");
const { basename, delimiter, join, relative } = require("node:path");
const { createWebLoader } = require("./helpers/load-web.cjs");
const core = require(join(process.env.QUOTA_TEST_BUILD_DIR, "index.js"));

const FAKE_AGY = join(__dirname, "fixtures/fake-agy.cjs");
const ALLOWED_ENV = new Set(["HOME", "SSH_TTY", "AGY_CLI_DISABLE_AUTO_UPDATE", "BROWSER", "PATH", "TMPDIR",
  "LANG", "LC_ALL", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy"]);

function fixture(mock = () => undefined) {
  const { load } = createWebLoader((name) => {
    if (name === "@/runtime/env") return { ENV: { dbPath: "./data/quota.sqlite" } };
    return mock(name);
  });
  const runner = load("server/usage/agy-runner.ts");
  const root = mkdtempSync(join(tmpdir(), "agy-runner-test-"));
  return {
    root, runner,
    account(id, scenario, { token = true } = {}) {
      const home = runner.agyHomeFor(root, id);
      mkdirSync(join(home, ".gemini/antigravity-cli"), { recursive: true });
      if (token) writeFileSync(runner.agyTokenPath(home), JSON.stringify({ id_token_email: "user@example.com" }));
      if (scenario) writeFileSync(join(home, "scenario"), scenario);
      return home;
    },
    run(id, config = {}) {
      return runner.createAgyRunner({ binary: FAKE_AGY, homeRoot: root, ...config })(id).agyUsage();
    },
    close() { rmSync(root, { recursive: true, force: true }); },
  };
}

async function timed(promise) {
  const started = Date.now();
  const result = await promise;
  return { result, elapsed: Date.now() - started };
}

const privateDirs = () => readdirSync(tmpdir()).filter((name) => name.startsWith("quota-agy-"));

async function waitForExit(pid) {
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      return error.code;
    }
    if (Date.now() > deadline) return "ALIVE";
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

test("returns stdout and the signed-in email on success", async () => {
  const f = fixture();
  try {
    f.account("acct-1", "success");
    const result = await f.run("acct-1");
    assert.ok(core.parseAgyUsageReport(result.stdout));
    assert.equal(result.accountEmail, "user@example.com");
    assert.equal(result.timedOut, false);
    assert.equal(result.authRequired, false);
  } finally { f.close(); }
});

test("reports authRequired without spawning when the token file is missing", async () => {
  const f = fixture();
  try {
    f.account("acct-1", "hang", { token: false });
    const { result, elapsed } = await timed(f.run("acct-1", { timeoutMs: 5000 }));
    assert.equal(result.authRequired, true);
    assert.ok(elapsed < 1000, `took ${elapsed} ms`);
  } finally { f.close(); }
});

test("never creates the home of an account that has not logged in", async () => {
  const f = fixture();
  try {
    const result = await f.run("acct-1");
    assert.equal(result.authRequired, true);
    assert.equal(existsSync(f.runner.agyHomeFor(f.root, "acct-1")), false);
  } finally { f.close(); }
});

test("removing a home waits for the queued runs ahead of it", async () => {
  const f = fixture();
  try {
    const home = f.account("acct-1", "slow");
    const order = [];
    await Promise.all([
      f.run("acct-1").then((result) => order.push(["run", core.parseAgyUsageReport(result.stdout) != null])),
      f.runner.removeAgyHomeQuietly("acct-1", f.root).then(() => order.push(["remove", existsSync(home)])),
    ]);
    assert.deepEqual(order, [["run", true], ["remove", false]]);
    assert.equal((await f.run("acct-1")).authRequired, true);
    assert.equal(existsSync(home), false);
  } finally { f.close(); }
});

test("fails fast when agy asks for authentication", async () => {
  const f = fixture();
  try {
    f.account("acct-1", "auth");
    const { result, elapsed } = await timed(f.run("acct-1"));
    assert.equal(result.authRequired, true);
    assert.ok(elapsed < 2000, `took ${elapsed} ms`);
  } finally { f.close(); }
});

test("detects the auth prompt in front of a long login URL", async () => {
  const f = fixture();
  try {
    f.account("acct-1", "auth-long-url");
    const { result, elapsed } = await timed(f.run("acct-1", { timeoutMs: 5000 }));
    assert.equal(result.authRequired, true);
    assert.equal(result.timedOut, false);
    assert.ok(elapsed < 2000, `took ${elapsed} ms`);
  } finally { f.close(); }
});

test("detects an auth prompt split across writes", async () => {
  const f = fixture();
  try {
    f.account("acct-1", "auth-split");
    const { result, elapsed } = await timed(f.run("acct-1", { timeoutMs: 5000 }));
    assert.equal(result.authRequired, true);
    assert.equal(result.timedOut, false);
    assert.ok(elapsed < 2000, `took ${elapsed} ms`);
  } finally { f.close(); }
});

test("passes only the allowlisted environment", async () => {
  const f = fixture();
  const saved = { APP_ENC_KEY: process.env.APP_ENC_KEY, DASHBOARD_PASSWORD: process.env.DASHBOARD_PASSWORD };
  try {
    process.env.APP_ENC_KEY = "secret";
    process.env.DASHBOARD_PASSWORD = "secret";
    const home = f.account("acct-1", "env");
    const { env, browserExit } = JSON.parse((await f.run("acct-1")).stdout);
    assert.equal(env.APP_ENC_KEY, undefined);
    assert.equal(env.DASHBOARD_PASSWORD, undefined);
    assert.equal(env.AGY_CLI_DISABLE_AUTO_UPDATE, "true");
    assert.ok(env.SSH_TTY);
    assert.equal(env.HOME, home);
    assert.equal(browserExit, 1);
    assert.match(basename(env.TMPDIR), /^quota-agy-/);
    assert.equal(env.BROWSER, join(env.TMPDIR, "open"));
    assert.equal(env.PATH.split(delimiter)[0], env.TMPDIR);
    // macOS adds __CF_USER_TEXT_ENCODING to every process on its own.
    assert.deepEqual(Object.keys(env).filter((key) => !ALLOWED_ENV.has(key) && !key.startsWith("__CF_")), []);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    f.close();
  }
});

test("kills the whole process group on timeout", async () => {
  const f = fixture();
  try {
    const home = f.account("acct-1", "hang");
    // Leaves time for node to start and record the grandchild's pid.
    const result = await f.run("acct-1", { timeoutMs: 2000 });
    assert.equal(result.timedOut, true);
    const grandchild = Number(readFileSync(join(home, "grandchild.pid"), "utf8"));
    assert.equal(await waitForExit(grandchild), "ESRCH");
  } finally { f.close(); }
});

test("stops reading beyond the output limit", async () => {
  const f = fixture();
  try {
    f.account("acct-1", "big");
    const { result, elapsed } = await timed(f.run("acct-1", { maxOutputBytes: 1024, timeoutMs: 30_000 }));
    assert.ok(result.stdout.length <= 1024, `read ${result.stdout.length} bytes`);
    assert.equal(result.timedOut, false);
    assert.ok(elapsed < 10_000, `took ${elapsed} ms`);
  } finally { f.close(); }
});

test("serializes runs across accounts", async () => {
  const f = fixture();
  try {
    f.account("acct-1", "slow");
    f.account("acct-2", "slow");
    const results = await Promise.all([f.run("acct-1"), f.run("acct-2")]);
    assert.ok(results.every((result) => core.parseAgyUsageReport(result.stdout)));
    const events = readFileSync(join(f.root, "timeline"), "utf8").trim().split("\n").map((line) => line.split(" "));
    assert.deepEqual(events.map(([kind]) => kind), ["start", "end", "start", "end"]);
    assert.ok(Number(events[2][1]) >= Number(events[1][1]));
  } finally { f.close(); }
});

test("rejects account ids that could escape the home root", () => {
  const f = fixture();
  try {
    for (const id of ["../x", "a/b", "", ".", "x".repeat(65)]) {
      assert.throws(() => f.runner.agyHomeFor(f.root, id), Error, id);
    }
    const uuid = "0f5c2a1e-8b7d-4c3a-9e2f-1a2b3c4d5e6f";
    assert.equal(f.runner.agyHomeFor(f.root, uuid), join(f.root, uuid));
    assert.equal(f.runner.agyHomeFor(f.root, "codex"), join(f.root, "codex"));
  } finally { f.close(); }
});

test("throws NotConfiguredError when the binary is missing", async () => {
  const f = fixture();
  try {
    f.account("acct-1", "success");
    await assert.rejects(f.run("acct-1", { binary: "/nonexistent/agy" }), core.NotConfiguredError);
  } finally { f.close(); }
});

test("cleans up its private directory", async () => {
  const f = fixture();
  const before = new Set(privateDirs());
  try {
    f.account("acct-1", "success");
    f.account("acct-2", "hang");
    assert.equal((await f.run("acct-1")).timedOut, false);
    assert.equal((await f.run("acct-2", { timeoutMs: 500 })).timedOut, true);
    assert.deepEqual(privateDirs().filter((name) => !before.has(name)), []);
  } finally { f.close(); }
});

test("a failed temp-dir cleanup does not replace the run's result", async () => {
  const fs = require("node:fs/promises");
  const f = fixture((name) => name === "node:fs/promises" ? {
    ...fs,
    async rm(path, options) {
      await fs.rm(path, options);
      if (String(path).includes("quota-agy-")) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    },
  } : undefined);
  try {
    f.account("acct-1", "success");
    const result = await f.run("acct-1");
    assert.ok(core.parseAgyUsageReport(result.stdout));
  } finally { f.close(); }
});

const LOGIN_SCRIPT = join(__dirname, "../../../scripts/agy-login.mjs");
const WEB_DIR = join(__dirname, "..");

function login(id, env, cwd) {
  return spawnSync(process.execPath, [LOGIN_SCRIPT, id], { env: { ...process.env, AGY_CLI_PATH: FAKE_AGY, ...env }, cwd, encoding: "utf8" });
}

// The server runs with apps/web as its working directory.
function serverHome(env, id) {
  const previous = process.cwd();
  process.chdir(WEB_DIR);
  try {
    const { load } = createWebLoader((name) => name === "@/runtime/env" ? { ENV: env } : undefined);
    const runner = load("server/usage/agy-runner.ts");
    return runner.agyHomeFor(runner.agyRunnerConfigFromEnv().homeRoot, id);
  } finally { process.chdir(previous); }
}

const homeLine = (stdout) => /^HOME=(.*)$/m.exec(stdout)?.[1];

test("login script and runner agree on the account home", () => {
  const { runner, root, close } = fixture();
  try {
    const ok = login("acct-1", { AGY_HOME_DIR: root });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(homeLine(ok.stdout), runner.agyHomeFor(root, "acct-1"));
    assert.ok(statSync(runner.agyHomeFor(root, "acct-1")).isDirectory());
    const bad = login("../x", { AGY_HOME_DIR: root });
    assert.notEqual(bad.status, 0);
    assert.equal(readdirSync(root).includes("x"), false);
  } finally {
    close();
  }
});

test("login script resolves a relative AGY_HOME_DIR against apps/web like the server", () => {
  const { root, close } = fixture();
  const elsewhere = mkdtempSync(join(tmpdir(), "agy-login-cwd-"));
  try {
    const relativeRoot = relative(WEB_DIR, join(root, "homes"));
    // Deeper than apps/web, so resolving against this cwd cannot clamp at "/" and land on the same path.
    const cwd = join(elsewhere, ...Array(30).fill("d"));
    mkdirSync(cwd, { recursive: true });
    const ok = login("acct-1", { AGY_HOME_DIR: relativeRoot }, cwd);
    assert.equal(ok.status, 0, ok.stderr);
    const expected = serverHome({ dbPath: "./data/quota.sqlite", agyHomeDir: relativeRoot }, "acct-1");
    assert.equal(expected, join(root, "homes", "acct-1"));
    assert.equal(homeLine(ok.stdout), expected);
  } finally {
    rmSync(elsewhere, { recursive: true, force: true });
    close();
  }
});

test("login script defaults to an agy directory next to DATABASE_PATH", () => {
  const { root, close } = fixture();
  try {
    const dbPath = join(root, "q.sqlite");
    // Empty, not unset, so a developer's apps/web/.env cannot supply a value.
    const ok = login("acct-1", { AGY_HOME_DIR: "", DATABASE_PATH: dbPath });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(homeLine(ok.stdout), join(root, "agy", "acct-1"));
    assert.equal(serverHome({ dbPath, agyHomeDir: null }, "acct-1"), join(root, "agy", "acct-1"));
  } finally {
    close();
  }
});

test("login script tells the user to quit agy and only confirms a clean exit", () => {
  const f = fixture();
  try {
    const ok = login("acct-1", { AGY_HOME_DIR: f.root });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /\/exit/);
    assert.match(ok.stdout, /重新获取用量/);
    f.account("acct-2", "fail", { token: false });
    const failed = login("acct-2", { AGY_HOME_DIR: f.root });
    assert.equal(failed.status, 3);
    assert.doesNotMatch(failed.stdout, /重新获取用量/);
  } finally { f.close(); }
});
