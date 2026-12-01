const { test } = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const core = require(join(process.env.QUOTA_TEST_BUILD_DIR, "index.js"));

function report(groups, overrides = {}) {
  return JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups } }, ...overrides });
}

const groups = () => [
  {
    name: "Gemini Models",
    buckets: [
      { id: "gemini-weekly", name: "Weekly Limit Remaining", description: "weekly desc", window: "weekly", remaining_fraction: 0.9991, reset_time: "2026-12-08T12:11:13Z" },
      { id: "gemini-5h", name: "Five Hour Limit Remaining", description: "5h desc", window: "5h", remaining_fraction: 0.9966, reset_time: "2026-12-01T17:11:13Z" },
    ],
  },
  {
    name: "Claude and GPT models",
    buckets: [
      { id: "3p-weekly", window: "weekly", description: "3p weekly desc", remaining_fraction: 0.11445896, reset_time: "2026-12-03T04:21:51Z" },
      { id: "3p-5h", window: "5h", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
    ],
  },
  {
    name: "Misc",
    buckets: [
      { id: "3p-off", name: "Disabled", window: "5h", disabled: true, remaining_fraction: 0.5, reset_time: "2026-12-03T04:21:51Z" },
      { id: "3p-nofrac", name: "Nofrac", window: "weekly", reset_time: "2026-12-03T04:21:51Z" },
    ],
  },
];

const byId = (windows, id) => windows.find((w) => w.id === id);

test("parses agy usage groups into named windows", () => {
  const w = core.parseAgyUsageReport(report(groups()));
  assert.deepEqual(w.slice(0, 4).map((x) => x.title), ["Gemini 5小时", "Gemini 每周", "Claude/GPT 5小时", "Claude/GPT 每周"]);
  assert.equal(w.length, 6);
  assert.deepEqual(w.slice(0, 4).map((x) => x.id), ["agy-gemini-5h", "agy-gemini-weekly", "agy-3p-5h", "agy-3p-weekly"]);
  assert.deepEqual(w.slice(0, 4).map((x) => x.window.windowMinutes), [300, 10080, 300, 10080]);
  assert.ok(Math.abs(w[3].window.usedPercent - (1 - 0.11445896) * 100) < 1e-6);
  assert.equal(w[3].window.resetDescription, "3p weekly desc");
});

test("treats the epoch reset of an untouched bucket as no reset", () => {
  const w = byId(core.parseAgyUsageReport(report(groups())), "agy-3p-5h");
  assert.equal(w.window.resetsAt, null);
  assert.equal(w.usageKnown, true);
  assert.equal(w.window.usedPercent, 0);
});

test("marks disabled or fraction-less buckets as unknown", () => {
  const ws = core.parseAgyUsageReport(report(groups()));
  for (const id of ["agy-3p-off", "agy-3p-nofrac"]) {
    const w = byId(ws, id);
    assert.equal(w.usageKnown, false);
    assert.equal(w.window.usageKnown, false);
    assert.equal(w.window.usedPercent, 0);
  }
});

test("keeps versioned Gemini groups under their own title", () => {
  const g = [
    { name: "Gemini 4 Argon", buckets: [{ id: "argon-weekly", window: "weekly", remaining_fraction: 0.5 }] },
    ...groups(),
  ];
  const ws = core.parseAgyUsageReport(report(g));
  const titles = ws.map((x) => x.title);
  assert.ok(titles.includes("Gemini 4 Argon 每周"));
  assert.ok(titles.indexOf("Gemini 4 Argon 每周") > titles.indexOf("Claude/GPT 每周"));
  assert.ok(titles.indexOf("Gemini 4 Argon 每周") > titles.indexOf("Gemini 每周"));
});

test("rejects reports that are not successful usage commands", () => {
  const p = core.parseAgyUsageReport;
  assert.equal(p(report(groups(), { status: "ERROR" })), null);
  assert.equal(p(report(groups(), { command: { name: "help", data: { groups: groups() } } })), null);
  assert.equal(p("not json"), null);
  assert.equal(p(JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: {} } })), null);
  assert.equal(p(report([{ name: "Gemini", buckets: [{ id: "g-5h", window: "5h", disabled: true, remaining_fraction: 1 }] }])), null);
});

const agyStrategy = () => core.getDescriptor("agy").resolveStrategies("auto")[0];
const agyCtx = (cli) => ({ now: new Date("2026-12-01T00:00:00Z"), http: {}, cli });
const runner = (result) => ({ agyUsage: async () => ({ stdout: "", timedOut: false, authRequired: false, ...result }) });

test("agy snapshot carries the parsed windows and the signed-in email", async () => {
  const cli = runner({ stdout: report(groups().slice(0, 2)), accountEmail: "user@example.com" });
  const snap = await agyStrategy().fetch({}, agyCtx(cli));
  assert.equal(snap.provider, "agy");
  assert.equal(snap.primary, null);
  assert.equal(snap.secondary, null);
  assert.equal(snap.tertiary, null);
  assert.equal(snap.extraRateWindows.length, 4);
  assert.equal(snap.identity.accountEmail, "user@example.com");
  assert.equal(snap.dataConfidence, "exact");
  const anon = await agyStrategy().fetch({}, agyCtx(runner({ stdout: report(groups().slice(0, 2)) })));
  assert.equal(anon.identity, null);
});

test("agy keeps a complete report that arrived before the timeout", async () => {
  const snap = await agyStrategy().fetch({}, agyCtx(runner({ stdout: report(groups().slice(0, 2)), timedOut: true })));
  assert.equal(snap.extraRateWindows.length, 4);
  const failed = agyStrategy().fetch({}, agyCtx(runner({ stdout: '{"status":"ERROR","error":"boom"}', timedOut: true })));
  await assert.rejects(failed, (e) => e instanceof core.UpstreamError && e.message.includes("超时"));
});

test("agy maps runner outcomes to typed errors", async () => {
  const run = (cli) => agyStrategy().fetch({}, agyCtx(cli));
  await assert.rejects(run(runner({ authRequired: true })), (e) => e instanceof core.UnauthorizedError && e.message.includes("agy 未登录"));
  await assert.rejects(run(runner({ stdout: '{"status":"ERROR","error":"authentication failed or timed out"}' })), core.UnauthorizedError);
  await assert.rejects(run(runner({ timedOut: true })), (e) => e instanceof core.UpstreamError && e.message.includes("超时"));
  await assert.rejects(run(runner({ stdout: '{"status":"ERROR","error":"boom"}' })), (e) => e instanceof core.UpstreamError && e.message.includes("boom"));
  await assert.rejects(run(runner({ stdout: report([]) })), (e) => e instanceof core.UpstreamError && e.message.includes("未返回可用额度"));
  await assert.rejects(run(undefined), core.NotConfiguredError);
});

test("agy only resolves in auto and cli modes and never revives the legacy id", () => {
  const d = core.getDescriptor("agy");
  assert.deepEqual(d.resolveStrategies("oauth"), []);
  assert.equal(d.resolveStrategies("cli").length, 1);
  assert.equal(core.isProvider("antigravity"), false);
  assert.ok(core.listDescriptors().some((x) => x.provider === "agy"));
});
