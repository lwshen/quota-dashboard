const { test } = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { createWebLoader, webRequire } = require("./helpers/load-web.cjs");
const React = webRequire("react");
const { renderToStaticMarkup } = webRequire("react-dom/server");
const core = require(join(process.env.QUOTA_TEST_BUILD_DIR, "index.js"));

const { load } = createWebLoader();
const { ProviderCard } = load("components/dashboard/ProviderCard.tsx");
const { I18nProvider } = load("client/i18n.tsx");
const { formatCost, laneMeta } = load("shared/format.ts");
const now = new Date("2026-10-25T12:00:00Z");
function render(snapshot, lang = "zh") {
  const card = React.createElement(ProviderCard, {
    view: { provider: snapshot.provider, label: snapshot.provider, snapshot, error: null, fetchedAt: now.toISOString() },
    now: now.getTime(), authed: true,
  });
  return renderToStaticMarkup(React.createElement(I18nProvider, { initialLang: lang, initialPref: lang }, card));
}
async function parse(provider, body) {
  return core.runPipeline(core.getDescriptor(provider), "auto", { bearerToken: "synthetic" }, {
    now, http: { get: async () => ({ status: 200, body: JSON.stringify(body), headers: {} }) },
  });
}

test("card shows actual Kimi duration and trusts each window independently", async () => {
  const snapshot = await parse("kimi", { usage: { limit: "100" }, limits: [{ window: { duration: 2, timeUnit: "TIME_UNIT_HOUR" }, detail: { limit: "100", used: "20" } }] });
  const html = render(snapshot);
  assert.match(html, /2小时速率/);
  // Untrusted windows render the hatched UNKNOWN meter and "--%" instead of a fill.
  assert.match(html, /class="bar-unknown"/);
  assert.match(html, /--%/);
  assert.match(html, /20%/);
  assert.equal((html.match(/class="bar"/g) ?? []).length, 1);
  assert.equal(laneMeta("kimi", "secondary", null).title, "速率");
});

test("card renders ratio-only Kimi monthly quota and every inactive Claude model quota", async () => {
  assert.match(render(await parse("kimi", { usages: { limit_month_total: { used_ratio: 0.42 } } })), /42%/);
  const snapshot = await parse("claude", { limits: ["Fable", "Example Model"].map((name) => ({
    kind: "weekly_scoped", group: "weekly", percent: 25, is_active: false, scope: { model: { display_name: name } },
  })) });
  const html = render(snapshot);
  assert.match(html, /Fable \(7d\)/);
  assert.match(html, /Example Model \(7d\)/);
});

test("card shows zero credits as zero and preserves both monthly quota and independent balance", async () => {
  const empty = render(await parse("codex", { credits: { has_credits: true, balance: 0 } }));
  assert.match(empty, /0\.00 Credits/);
  assert.doesNotMatch(empty, /∞|USD/);
  const combined = render(await parse("codex2", { individual_limit: { limit: 1000, used: 250 }, credits: { has_credits: true, balance: 40 } }));
  assert.match(combined, /250\.00 \/ 1000\.00 Credits/);
  assert.match(combined, /余额 40\.00 Credits/);
  assert.equal(formatCost({ limit: 0, used: 0, balance: 0, currencyCode: "USD" }), "0.00 USD");
  assert.equal(formatCost({ limit: 25, used: 0, currencyCode: "USD", period: "Credits balance" }), "25.00 USD");
  assert.equal(formatCost({ limit: 0, used: 0, currencyCode: "USD", period: "Credits balance" }), "0.00 USD");
});

test("Codex cards display Business Premium across both languages and layouts", () => {
  for (const provider of ["codex", "codex2"]) {
    for (const primary of [null, { usedPercent: 25, windowMinutes: 300 }]) {
      const snapshot = { provider, primary, identity: { loginMethod: "Plan: self_serve_business_prolite · 重置次数: 2" } };
      for (const lang of ["zh", "en"]) {
        const html = render(snapshot, lang);
        assert.match(html, /Business Premium/);
        assert.match(html, lang === "zh" ? /重置次数: 2/ : /Reset credits: 2/);
        assert.doesNotMatch(html, /self_serve_business_prolite/);
      }
    }
  }
  assert.match(render({ provider: "codex", identity: { loginMethod: "Plan: self_serve_business_prolite_v2" } }), /self_serve_business_prolite_v2/);
});

test("Codex cards distinguish Pro tiers and recognize workspace plan aliases", () => {
  for (const [id, name] of [
    ["prolite", "Pro Lite"], ["pro", "Pro"], ["promax", "Pro Max"],
    ["self_serve_business_usage_based", "Self Serve Business Usage Based"],
    ["ent26", "Enterprise"], ["hc", "Enterprise"], ["education", "Edu"],
    ["EDU_PRO", "Edu Pro"], ["sci_plus", "Academic Researchers Plus"],
  ]) {
    const html = render({ provider: "codex", identity: { loginMethod: `Plan: ${id}` } });
    assert.ok(html.includes(`>${name}</span>`), id);
  }
  const other = render({ provider: "grok", identity: { loginMethod: "Plan: pro" } });
  assert.match(other, />pro<\/span>/);
});

test("Codex cards show reset-credit expiry in local time with and without quota windows", () => {
  const expiresAt = "2026-11-10T12:00:00.000Z";
  for (const provider of ["codex", "codex2"]) {
    for (const primary of [null, { usedPercent: 25, windowMinutes: 300 }]) {
      const snapshot = { provider, primary, secondary: null, tertiary: null, dataConfidence: "exact",
        identity: { loginMethod: "Plan: pro · 重置次数: 2", resetCreditsExpireAt: expiresAt } };
      const html = render(snapshot);
      assert.match(html, /重置次数最近到期：/);
      assert.match(html, /<time dateTime="2026-11-10T12:00:00.000Z">/);
      assert.ok(html.includes(new Date(expiresAt).toLocaleString("zh-CN", {
        year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
        second: "2-digit", hour12: false, timeZoneName: "short",
      })));
      for (const resetCreditsExpireAt of [undefined, null, "invalid"]) {
        assert.doesNotMatch(render({ ...snapshot, identity: { ...snapshot.identity, resetCreditsExpireAt } }), /重置次数最近到期/);
      }
    }
  }
});

test("English cards translate stored RightAPI balance details without changing the currency", () => {
  const html = render({ provider: "rightapi", identity: {
    loginMethod: "Balance: ¥30.00 · 待入账 ¥4.00 · 账号已封禁 · RPM 3 · 并发 2",
  } }, "en");
  assert.match(html, /Pending ¥4\.00 · Account banned · RPM 3 · Concurrent requests 2/);
  assert.doesNotMatch(html, /\p{Script=Han}/u);
});

test("English credential forms localize descriptor help, accessible names, CLI commands and stored errors", () => {
  const { AddCredentialForm } = load("components/accounts/AddCredentialForm.tsx");
  for (const id of core.ALL_PROVIDERS) {
    const form = React.createElement(AddCredentialForm, {
      provider: { ...core.getDescriptor(id), enabled: true }, accountId: "example",
      credential: { configuredKeys: [], fetchError: "agy 查询超时" },
      onBusyChange() {}, onSaved: async () => {},
    });
    const html = renderToStaticMarkup(React.createElement(I18nProvider, { initialLang: "en", initialPref: "en" }, form));
    assert.match(html, /The agy request timed out/);
    assert.doesNotMatch(html, /\p{Script=Han}/u, id);
    if (id === "agy") assert.match(html, /&lt;container-name&gt; node scripts\/agy-login.mjs example/);
  }
});

test("form feedback resolves stored diagnostics and placeholders in the active language", () => {
  const { localizeError, renderFeedback } = load("shared/feedback.ts");
  for (const [source, expected] of [
    ["access_token 必须是字符串", "access_token must be a string."],
    ["tokens 必须是一个凭据对象", "tokens must be a credential object."],
    ["请填写 Refresh Token（可选）", "Enter Refresh Token (optional)"],
    ["Base URL 不被接受: 无法解析主机: example.test", "Base URL rejected: Could not resolve host: example.test"],
    ["Grok 账单接口拒绝访问，请检查账户权限 (403)", "Grok billing denied access. Check the account permissions. (403)"],
    ["upstream trace 123", "upstream trace 123"],
  ]) {
    assert.equal(localizeError(source, "en"), expected);
    assert.equal(localizeError(source, "zh"), source);
  }
  const message = { key: "cred.savedFetchFailed", vars: { saved: { key: "cred.saved" }, error: "agy 查询超时" } };
  assert.match(renderFeedback(message, "zh"), /agy 查询超时/);
  assert.match(renderFeedback(message, "en"), /Credentials saved, but fetching usage failed: The agy request timed out/);
});
