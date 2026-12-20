const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");
const { createWebLoader } = require("./helpers/load-web.cjs");

const day = 86_400_000;
const now = Date.UTC(2026, 11, 20);
const entry = (provider, input = 3) => ({
  litellm_provider: provider, mode: "chat", input_cost_per_token: input / 1e6,
  output_cost_per_token: 15e-6, cache_read_input_token_cost: 0.15e-6,
});
const catalog = {
  "gpt-next": { ...entry("openai"), mode: "responses", cache_creation_input_token_cost: 3.75e-6 },
  "claude-next": entry("anthropic"),
  "gemini/gemini-next": entry("gemini"),
};

function fixture(t, dbPath = ":memory:", localUsagePriceSync = true) {
  const loader = createWebLoader(name => name === "@/runtime/env" ? { ENV: { dbPath, localUsagePriceSync } } : undefined);
  const database = loader.load("server/storage/db").db();
  t.after(() => { if (database.open) database.close(); });
  return {
    database, ...loader.load("server/usage/local-usage-price-sync"), ...loader.load("server/storage/local-usage-prices"),
    ...loader.load("server/storage/local-usage"), ...loader.load("server/usage/local-usage-prices"),
  };
}

test("LiteLLM conversion selects first-party text models, resolves aliases and validates prices", t => {
  const { parseLocalUsagePrices } = fixture(t);
  const prices = parseLocalUsagePrices({
    ...catalog,
    "gpt-latest": { alias_of: "gpt-next" },
    "claude-loop": { alias_of: "claude-loop" },
    "vertex_ai/gemini-next": entry("vertex_ai", 99),
    "vertex_ai/gemini-other": entry("vertex_ai", 4),
    "gpt-invalid": entry("openai", -1),
    "gpt-wrong": entry("azure"),
    "gpt-image": { ...entry("openai"), mode: "image_generation" },
    "claude-bad-cache": { ...entry("anthropic"), cache_read_input_token_cost: "free" },
    "gpt-empty": {},
  });
  assert.deepEqual([...prices.keys()].sort(), ["claude-next", "gemini-next", "gemini-other", "gpt-latest", "gpt-next"]);
  assert.deepEqual(prices.get("gpt-latest"), [3, 15, 3.75, 0.15]);
  assert.deepEqual(prices.get("gemini-next"), [3, 15, null, 0.15]);
  assert.throws(() => parseLocalUsagePrices({ "gpt-only": catalog["gpt-next"] }), /Incomplete/);
});

test("price sync backfills stored usage, survives restarts and preserves prior rates on changes and failures", async t => {
  const dir = mkdtempSync(join(tmpdir(), "quota-price-sync-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "usage.sqlite");
  const app = fixture(t, path);
  const cutoff = (now + day) / 60_000;
  const buckets = [cutoff - 1, cutoff].map(minute => ({
    model: "gemini-next-tiered-high", minute, input: 1e6, output: 0, cacheWrite: 0, cacheRead: 0, total: 1e6,
  }));
  const trend = instance => instance.readLocalUsageTrend([cutoff - 1, cutoff + 1], { source: null, tool: null, model: null });
  const cost = instance => trend(instance).points[0].models[0].usd;
  const capturedAt = (cutoff + 1) * 60_000;
  app.saveLocalUsageReport({ version: 1, source: "Device", capturedAt,
    reports: [{ tool: "antigravity", from: cutoff - 1, buckets }] }, capturedAt);
  assert.equal(cost(app), null);
  let respond = () => Response.json(catalog);
  const fetch = t.mock.method(globalThis, "fetch", (url, options) => {
    assert.equal(url, "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json");
    assert.equal(options.body, undefined);
    return respond();
  });
  await Promise.all([app.syncLocalUsagePrices(now), app.syncLocalUsagePrices(now)]);
  assert.equal(cost(app), 6);
  assert.equal(trend(app).pricesSyncedAt, now);
  app.database.close();
  const reopened = fixture(t, path);
  await reopened.syncLocalUsagePrices(now + day - 1);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(cost(reopened), 6);
  respond = () => Response.json({ ...catalog, "gemini/gemini-next": entry("gemini", 5) });
  await reopened.syncLocalUsagePrices(now + day);
  assert.equal(cost(reopened), 8);
  for (respond of [() => new Response(null, { status: 503 }), () => new Response("{"), () => Response.json({})]) {
    await assert.rejects(reopened.syncLocalUsagePrices(now + 2 * day));
    assert.equal(trend(reopened).pricesSyncedAt, now + day);
    assert.equal(cost(reopened), 8);
  }
  respond = () => Response.json({ ...catalog, "gemini/gemini-next": undefined, "gemini/gemini-new": entry("gemini") });
  await reopened.syncLocalUsagePrices(now + 2 * day);
  assert.equal(cost(reopened), 8);
  assert.equal(trend(reopened).pricesSyncedAt, now + 2 * day);
});

test("background checks run once at startup, retry hourly and stop fetching while fresh", async t => {
  const app = fixture(t);
  let time = now;
  t.mock.method(Date, "now", () => time);
  const timer = t.mock.method(globalThis, "setInterval", () => ({ unref() {} }));
  const fetch = t.mock.method(globalThis, "fetch", () => Response.json(catalog));
  const warn = t.mock.method(console, "warn", () => {});
  fetch.mock.mockImplementationOnce(() => { throw new Error("offline"); });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  app.startLocalUsagePriceSync();
  app.startLocalUsagePriceSync();
  await flush();
  assert.equal(timer.mock.callCount(), 1);
  assert.equal(warn.mock.callCount(), 1);
  const [check, interval] = timer.mock.calls[0].arguments;
  assert.equal(interval, 3_600_000);
  time += interval;
  check();
  await flush();
  assert.equal(app.readLocalUsagePrices().syncedAt, time);
  time += interval;
  check();
  await flush();
  assert.equal(fetch.mock.callCount(), 2);
});

test("disabled price sync keeps offline estimates without fetching", async t => {
  const app = fixture(t, ":memory:", false);
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("unexpected fetch"); });
  app.startLocalUsagePriceSync();
  await app.syncLocalUsagePrices(now);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(app.estimateLocalUsageUsd("gpt-6.3-astra", {
    input: 1e6, cacheWrite: 0, cacheRead: 0, output: 0, total: 1e6,
  }, now / 60_000, app.readLocalUsagePrices().history), 8);
});
