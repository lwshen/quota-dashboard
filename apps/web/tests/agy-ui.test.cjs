const { test } = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { createWebLoader, webRequire } = require("./helpers/load-web.cjs");
const React = webRequire("react");
const { renderToStaticMarkup } = webRequire("react-dom/server");
const core = require(join(process.env.QUOTA_TEST_BUILD_DIR, "index.js"));

const { load } = createWebLoader();
const { AddCredentialForm } = load("components/accounts/AddCredentialForm.tsx");
const { ProviderCard } = load("components/dashboard/ProviderCard.tsx");

test("agy accounts show the login command instead of credential fields", () => {
  const html = renderToStaticMarkup(React.createElement(AddCredentialForm, {
    provider: { provider: "agy", label: "Antigravity (agy CLI)", enabled: true, credentialFields: [] },
    accountId: "acct-1",
    credential: { accountId: "acct-1", provider: "agy", configuredKeys: [], updatedAt: "2026-12-01T00:00:00Z", fetchedAt: null },
    onBusyChange() {}, onSaved: async () => {},
  }));
  assert.match(html, /在服务器上登录 agy/);
  assert.match(html, /<code>docker exec -it &lt;容器名&gt; node scripts\/agy-login\.mjs acct-1<\/code>/);
  assert.match(html, /<code>node scripts\/agy-login\.mjs acct-1<\/code>/);
  assert.match(html, /仓库根目录/);
  assert.match(html, /重新获取用量/);
  assert.doesNotMatch(html, /凭据在服务端加密存储/);
  assert.doesNotMatch(html, /账户凭据/);
  assert.doesNotMatch(html, /保存并获取用量|保存凭据/);
});

test("a fieldless account without a credentials row offers a primary enable action", () => {
  const html = renderToStaticMarkup(React.createElement(AddCredentialForm, {
    provider: { provider: "agy", label: "Antigravity (agy CLI)", enabled: true, credentialFields: [] },
    accountId: "acct-1",
    onBusyChange() {}, onSaved: async () => {},
  }));
  assert.match(html, /<button type="submit" class="btn-primary"[^>]*>启用并获取用量<\/button>/);
  assert.doesNotMatch(html, /重新获取用量/);
});

test("agy cards render quota windows without primary lanes", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  const report = JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups: [
    { name: "Gemini Models", buckets: [
      { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.9991, reset_time: "2026-12-08T12:11:13Z" },
      { id: "gemini-5h", window: "5h", remaining_fraction: 0.9966, reset_time: "2026-12-01T17:11:13Z" },
    ] },
    { name: "Claude and GPT models", buckets: [
      { id: "3p-weekly", window: "weekly", remaining_fraction: 0.11445896, reset_time: "2026-12-03T04:21:51Z" },
      { id: "3p-5h", window: "5h", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
    ] },
  ] } } });
  const extraRateWindows = core.parseAgyUsageReport(report);
  const snapshot = { provider: "agy", primary: null, secondary: null, tertiary: null, extraRateWindows, dataConfidence: "exact" };
  const html = renderToStaticMarkup(React.createElement(ProviderCard, {
    view: { provider: "agy", label: "Antigravity (agy CLI)", snapshot, error: null, fetchedAt: now.toISOString() },
    now: now.getTime(), authed: true,
  }));
  for (const title of ["Gemini 5小时", "Gemini 每周", "Claude/GPT 5小时", "Claude/GPT 每周"]) assert.ok(html.includes(title), title);
  // The bar shows used (not remaining) percent, rounded like RateWindowBar.
  const used = extraRateWindows.find((w) => w.id === "agy-3p-weekly").window.usedPercent;
  assert.ok(html.includes(`${Math.round(used)}%`));
});
