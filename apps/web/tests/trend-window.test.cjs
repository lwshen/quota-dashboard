const test = require("node:test");
const assert = require("node:assert/strict");
const { createWebLoader } = require("./helpers/load-web.cjs");
const { fitInterval, readRange, trendBounds, trendUrl } = createWebLoader().load("shared/trend-window");

test("trend links preserve custom bounds and encoded source and model filters", () => {
  const range = { start: 300, end: 470 };
  const url = new URL(trendUrl(range, "work & home", "codex", "model/a"), "http://localhost");
  assert.deepEqual(readRange(url.searchParams), range);
  assert.equal(url.searchParams.get("source"), "work & home");
  assert.equal(url.searchParams.get("model"), "model/a");
  assert.equal(readRange(new URLSearchParams("start=1&end=999999")), "today");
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
