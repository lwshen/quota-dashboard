const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createWebLoader, webRequire } = require("./helpers/load-web.cjs");

const start = 29_960_000;
const end = start + 60;
const now = end * 60_000;

function bucket(model, minute, input, output, cacheRead, cacheWrite) {
  return { model, minute, input, output, cacheRead, cacheWrite, total: input + output + cacheRead + cacheWrite };
}

function fixture(t, buckets) {
  const loader = createWebLoader(name => name === "@/runtime/env" ? { ENV: { dbPath: ":memory:" } } : undefined);
  t.after(() => loader.load("server/storage/db").db().close());
  const { saveLocalUsageReport, readLocalUsageTrend } = loader.load("server/storage/local-usage");
  const { buildLocalUsageChart } = loader.load("shared/local-usage");
  const { summarizeUsage, costMetrics } = loader.load("shared/local-cost");
  saveLocalUsageReport({ version: 1, source: "Desktop", capturedAt: now,
    reports: [{ tool: "codex", from: start, buckets }] }, now);
  return (bounds = [start, end], model = null) => {
    const trend = readLocalUsageTrend(bounds, { source: null, tool: null, model });
    const { columns } = buildLocalUsageChart(trend.points, bounds, "total", now, trend.lastImportedAt);
    const summary = summarizeUsage(trend.points, columns);
    const render = () => webRequire("react-dom/server").renderToStaticMarkup(
      webRequire("react").createElement(loader.load("components/dashboard/CostAnalysis").CostAnalysis,
        { trend, bounds, now, grain: 60, byModel: true, minute: null, onShown() {} }));
    return { ...summary, columns, metrics: costMetrics(summary.total), render };
  };
}

test("cache savings include the write premium and the hit rate weights all input tokens", t => {
  const summary = fixture(t, [
    bucket("gpt-6.3-astra", start, 1e6, 1e6, 3e6, 0),
    bucket("claude-opus-5-5", start + 1, 0, 0, 0, 1e6),
  ]);
  const { metrics, models, intervals, render } = summary([start, start + 1, end]);
  assert.equal(models.get("claude-opus-5-5").savedUsd, -1);
  assert.equal(intervals[0].savedUsd, 22.8);
  assert.deepEqual(metrics, { usd: 54.2, withoutCache: 76, savings: 21.8, savingsRate: 21.8 / 76, hitRate: 0.6 });
  assert.equal(summary(undefined, "claude-opus-5-5").metrics.savingsRate, -0.25);
  const html = render();
  assert.match(html, /cost-loss/);
  assert.match(html, /净节省/);
  assert.match(html, /60%/);
  assert.match(html, /US\$54\.20/);
});

test("savings use each minute's effective price", () => {
  const cutoff = Date.UTC(2027, 0, 1) / 60_000;
  const loader = createWebLoader();
  const { estimateLocalUsageCost } = loader.load("server/usage/local-usage-prices");
  const model = "gemini-3.8-flash-high";
  const row = bucket(model, cutoff, 1e6, 0, 1e6, 0);
  assert.deepEqual(estimateLocalUsageCost(model, row, cutoff - 1), { usd: 0.825, savedUsd: 0.675 });
  assert.deepEqual(estimateLocalUsageCost(model, row, cutoff), { usd: 1.65, savedUsd: 1.35 });
});

test("mixing priced and missing cache rates preserves the priced portion at any chart resolution", t => {
  const model = "gemini-4-neon-high";
  const summary = fixture(t, [
    bucket(model, start, 1e6, 0, 1e6, 0),
    bucket(model, start + 1, 0, 0, 0, 1e6),
    bucket("unlisted", start + 2, 0, 0, 1e6, 0),
  ]);
  const combined = summary();
  assert.equal(combined.total.usd, null);
  assert.equal(combined.total.hasUnpriced, true);
  assert.equal(combined.metrics.usd, 3.15);
  assert.equal(combined.metrics.savings, 2.85);
  assert.equal(combined.metrics.hitRate, 0.5);
  assert.deepEqual(combined.metrics, summary([start, start + 1, start + 2, end]).metrics);
  assert.match(combined.render(), /≥ US\$3\.15/);
  const unknown = summary(undefined, "unlisted");
  assert.equal(unknown.metrics.hitRate, 1);
  assert.equal(unknown.metrics.savings, null);
  assert.equal(unknown.metrics.withoutCache, null);
  assert.match(unknown.render(), /价格未知/);
});

test("idle buckets have zero cost, missing and future buckets stay distinct and ratios avoid division by zero", t => {
  const summary = fixture(t, []);
  const result = summary([start - 60, start, end, end + 60, end + 120]);
  assert.deepEqual(result.columns.map(c => c.state), ["gap", "zero", "zero", "future"]);
  assert.deepEqual(result.metrics, { usd: 0, withoutCache: 0, savings: 0, savingsRate: null, hitRate: null });
  assert.doesNotMatch(result.render(), /NaN|Infinity/);
  assert.match(summary([start - 60, start]).render(), /没有已采集的用量/);
});

test("cost links retain filters and require an admin session", async () => {
  const loader = createWebLoader(name => name === "@/runtime/env" ? { ENV: { dashboardPassword: "test" } } : undefined);
  const { trendUrl } = loader.load("shared/trend-window");
  const url = new URL(trendUrl("7d", "Work + Home", "codex", "model/a", { cost: true, interval: 1440 }), "http://localhost");
  assert.equal(url.pathname, "/cost-analysis");
  assert.equal(url.searchParams.get("source"), "Work + Home");
  assert.equal(url.searchParams.get("model"), "model/a");
  assert.equal(url.searchParams.get("interval"), "1440");
  const { NextRequest } = webRequire("next/server");
  const response = await loader.load("middleware").middleware(new NextRequest(url));
  assert.equal(new URL(response.headers.get("location")).pathname, "/login");
});
