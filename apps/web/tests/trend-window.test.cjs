const test = require("node:test");
const assert = require("node:assert/strict");
const { createWebLoader } = require("./helpers/load-web.cjs");
const {
  applyIntervalSelection, assignModelColors, busiestMinute, peakSearchBounds, fitInterval, readBaseRange, readInterval, readRange, readTrendByModel, readTrendMetric,
  trendAxisTop, trendBounds, trendUrl,
} = createWebLoader().load("shared/trend-window");

test("trend links preserve custom bounds and encoded source and model filters", () => {
  const range = { start: 300, end: 470 };
  const url = new URL(trendUrl(range, "work & home", "codex", "model/a"), "http://localhost");
  assert.deepEqual(readRange(url.searchParams), range);
  assert.equal(url.searchParams.get("source"), "work & home");
  assert.equal(url.searchParams.get("model"), "model/a");
  assert.equal(readRange(new URLSearchParams("start=1&end=999999")), "today");

  const detailed = new URL(
    trendUrl("7d", "", "codex", "", { metric: "tps", byModel: false, interval: 60 }),
    "http://localhost",
  );
  assert.equal(readTrendMetric(detailed.searchParams), "tps");
  assert.equal(readTrendByModel(detailed.searchParams), false);
  assert.equal(readInterval(detailed.searchParams), 60);
  assert.equal(readTrendMetric(new URLSearchParams()), "tokens");
  assert.equal(readTrendByModel(new URLSearchParams()), true);
  assert.equal(readInterval(new URLSearchParams("interval=999")), 0);
});

test("switching intervals remembers the base range and restores it on Auto or a fitting grain", () => {
  const now = new Date(2026, 11, 6, 20, 45);
  const hourly = applyIntervalSelection("7d", null, 60, null, now);
  assert.equal(hourly.baseRange, "7d");
  assert.equal(hourly.interval, 60);
  assert.equal(typeof hourly.range, "object");
  assert.ok(trendBounds(hourly.range, 60, now).length <= 61);

  const perMinute = applyIntervalSelection(hourly.range, hourly.baseRange, 1, hourly.minute, now);
  assert.equal(perMinute.baseRange, "7d");
  assert.equal(perMinute.interval, 1);
  assert.equal(trendBounds(perMinute.range, 1, now).length, 61);

  const restoredAuto = applyIntervalSelection(perMinute.range, perMinute.baseRange, 0, perMinute.minute, now);
  assert.equal(restoredAuto.range, "7d");
  assert.equal(restoredAuto.interval, 0);
  assert.equal(restoredAuto.baseRange, null);

  const restoredDaily = applyIntervalSelection(perMinute.range, perMinute.baseRange, 1440, perMinute.minute, now);
  assert.equal(restoredDaily.range, "7d");
  assert.equal(restoredDaily.interval, 1440);
  assert.equal(restoredDaily.baseRange, null);
});

test("a narrowed window keeps its base range in the URL and centers on the displayed bucket", () => {
  const now = new Date(2026, 11, 28, 14, 15);
  const peak = new Date(2026, 11, 22).getTime() / 60000;
  for (const base of ["30d", { start: peak - 20160, end: peak + 2880 }]) {
    const fitted = applyIntervalSelection(base, null, 60, peak, now);
    assert.ok(fitted.range.start <= peak && fitted.range.end > peak);
    for (const cost of [false, true]) {
      const { searchParams } = new URL(
        trendUrl(fitted.range, "", "", "", { cost, interval: 60, baseRange: fitted.baseRange }), "http://localhost");
      assert.deepEqual(readRange(searchParams), fitted.range);
      assert.deepEqual(readBaseRange(searchParams), base);
    }
  }
  for (const query of ["range=7d&interval=60&base=30d", "start=300&end=470&base=30d", "start=300&end=470&interval=1&base=9-1", "start=300&end=470&interval=1"]) {
    assert.equal(readBaseRange(new URLSearchParams(query)), null);
  }
});

test("zooming into a day searches its hours for the busiest one", () => {
  const now = new Date(2026, 11, 28, 14, 15);
  const day = new Date(2026, 11, 22).getTime() / 60000;
  const days = trendBounds({ start: day - 1440, end: day + 1440 }, 1440, now);
  const hours = peakSearchBounds(days, day, 1, now);
  assert.equal(hours.length, 25);
  assert.equal(hours[0], day);
  assert.equal(peakSearchBounds(days, day, 1440, now), null);
  assert.equal(peakSearchBounds(days, day, 0, now), null);
  assert.equal(peakSearchBounds(hours, day, 1, now), null);
  const points = hours.slice(0, -1).map((minute, i) => ({ minute, tokens: i < 9 ? null : { total: i === 13 ? 9 : 1 } }));
  assert.equal(busiestMinute(points), day + 13 * 60);
  assert.equal(busiestMinute([{ minute: day, tokens: { total: 0 } }]), null);
});

test("assignModelColors gives distinct colors to co-occurring models and trendAxisTop scales tightly", () => {
  const models = [
    "claude-fable-5-2", "claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-4-5",
    "claude-sonnet-5-5", "codex-auto-review", "gemini-4-neon-high", "gpt-6.1-sol",
    "gpt-6.2-astra", "gpt-6.2-sol", "model-11", "model-12", "model-13",
  ];
  const colors = assignModelColors(models);
  assert.equal(new Set(colors.values()).size, models.length);
  assert.equal(trendAxisTop(14_400_000, false), 20_000_000);
  assert.equal(trendAxisTop(541_000_000, false), 600_000_000);
  assert.equal(trendAxisTop(1_023_000_000, false), 1_200_000_000);
  assert.equal(trendAxisTop(0, false), 4);
  assert.equal(trendAxisTop(0, true), 10);
});

test("fine resolution keeps the selected minute inside a request of at most sixty buckets", () => {
  const range = { start: 731, end: 2171 };
  const now = new Date();
  const bounds = trendBounds(range, 1, now);
  for (const minute of [731, 790, 791, 2170]) {
    const window = fitInterval(bounds, minute);
    assert.ok(window.start <= minute && window.end > minute);
    assert.equal(trendBounds(window, 1, now).length, 61);
  }
  assert.equal(fitInterval(bounds.slice(0, 61), 735), null);
});

test("daily trend buckets advance to local midnight across daylight-saving changes", () => {
  const old = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    for (const [month, day, hours] of [[2, 8, 23], [10, 1, 25]]) {
      const start = new Date(2026, month, day).getTime() / 60000;
      const end = new Date(2026, month, day + 2).getTime() / 60000;
      assert.deepEqual(trendBounds({ start, end }, 1440, new Date()), [start, start + hours * 60, end]);
    }
  } finally {
    if (old === undefined) delete process.env.TZ;
    else process.env.TZ = old;
  }
});
