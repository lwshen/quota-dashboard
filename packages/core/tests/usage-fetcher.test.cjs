const { test } = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const core = require(join(process.env.QUOTA_TEST_BUILD_DIR, "index.js"));

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

function fixture(options = {}) {
  let clock = new Date("2026-10-19T18:00:00Z");
  let serial = 0;
  let record = { enabled: true, mode: "oauth", revision: "original", credentials: { bearerToken: "old-access", refreshToken: "old-refresh", expiresAt: new Date(clock.getTime() + 300000).toISOString() } };
  const writes = [], publications = [], events = [];
  const calls = { usage: 0, refresh: 0 };
  const descriptor = {
    provider: "grok", label: "test", credentialFields: [], producesRateWindows: true, refreshLeadTimeMs: 600000,
    resolveStrategies: () => [{ id: "test", sourceMode: "oauth", isAvailable: () => true, shouldFallback: () => false,
      fetch: async (creds, ctx) => {
        calls.usage++;
        events.push(`usage:${creds.bearerToken}`);
        if (options.usage) return options.usage(creds, ctx);
        return { provider: "grok", primary: null, secondary: null, tertiary: null, dataConfidence: "unknown", updatedAt: ctx.now.toISOString() };
      } }],
    refresh: async (creds, ctx) => {
      calls.refresh++;
      events.push("refresh");
      if (options.refresh) return options.refresh(creds, ctx);
      return { credentials: { ...creds, bearerToken: "new-access", refreshToken: "new-refresh", expiresAt: new Date(ctx.now.getTime() + 21600000).toISOString() } };
    },
  };
  const dependencies = {
    load: () => record,
    update: (_provider, creds, _now, revision) => {
      if (record?.revision !== revision) return null;
      record = { ...record, credentials: creds, revision: String(++serial) };
      writes.push(creds);
      events.push("persist");
      return record.revision;
    },
    publish: (...args) => { publications.push(args); },
    http: () => ({}), descriptor: () => descriptor, now: () => clock,
  };
  const fetch = core.createUsageFetcher(dependencies);
  return { fetch, dependencies, descriptor, calls, writes, publications, events, get record() { return record; },
    replace: (replacement) => { record = replacement; }, advance: (ms) => { clock = new Date(clock.getTime() + ms); } };
}

test("near-expiry credentials are rotated and persisted before usage; concurrent requests share the rotation", async () => {
  const gate = deferred();
  const f = fixture({ refresh: async (creds, ctx) => { await gate.promise; return { credentials: { ...creds, bearerToken: "new-access", refreshToken: "new-refresh", expiresAt: new Date(ctx.now.getTime() + 21600000).toISOString() } }; } });
  const first = f.fetch("grok"), second = f.fetch("grok");
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(f.calls.refresh, 1);
  gate.resolve();
  assert.equal((await first).error, null);
  assert.deepEqual(f.events, ["refresh", "persist", "usage:new-access"]);
  assert.equal(f.record.credentials.refreshToken, "new-refresh");
  assert.equal(f.publications.length, 1);
  await f.fetch("grok");
  assert.equal(f.calls.refresh, 1);
});

test("requests arriving after persistence still join the active fetch", async () => {
  const gate = deferred(), entered = deferred();
  const f = fixture({ usage: async () => { entered.resolve(); return gate.promise; } });
  const first = f.fetch("grok");
  await entered.promise;
  const second = f.fetch("grok");
  assert.equal(first, second);
  gate.resolve({ provider: "grok" });
  await first;
  assert.equal(f.calls.refresh, 1);
});

test("unexpected 401 refreshes once, retries usage, and cannot loop", async () => {
  const f = fixture({ usage: async (creds) => { if (creds.bearerToken === "old-access") throw new core.UnauthorizedError(); return { provider: "grok" }; } });
  f.record.credentials.expiresAt = "2026-10-20T00:00:00Z";
  assert.equal((await f.fetch("grok")).error, null);
  assert.equal(f.calls.refresh, 1);
  assert.equal(f.calls.usage, 2);
  const rejected = fixture({ usage: async () => { throw new core.UnauthorizedError("rejected"); } });
  assert.equal((await rejected.fetch("grok")).error, "rejected");
  assert.equal(rejected.calls.refresh, 1);
  assert.equal(rejected.calls.usage, 1);
});

test("providers without proactive refresh preserve reactive renewal", async () => {
  const f = fixture({ usage: async (creds) => { if (creds.bearerToken === "old-access") throw new core.UnauthorizedError(); return { provider: "codex" }; } });
  delete f.descriptor.refreshLeadTimeMs;
  assert.equal((await f.fetch("codex")).error, null);
  assert.equal(f.calls.usage, 2);
  assert.equal(f.calls.refresh, 1);
});

test("access-token-only credentials never attempt renewal", async () => {
  const f = fixture({ usage: async () => { throw new core.UnauthorizedError("re-login"); } });
  delete f.record.credentials.refreshToken;
  assert.equal((await f.fetch("grok")).error, "re-login");
  assert.equal(f.calls.refresh, 0);
});

test("terminal renewal failure is durable across coordinator restarts and resets on credential replacement", async () => {
  const f = fixture({ refresh: async () => { throw new core.RefreshRejectedError("re-login"); } });
  assert.equal((await f.fetch("grok")).error, "re-login");
  assert.equal(f.record.credentials.refreshState.blocked, true);
  f.advance(86400000);
  const restarted = core.createUsageFetcher(f.dependencies);
  assert.equal((await restarted("grok")).error, "re-login");
  assert.equal(f.calls.refresh, 1);
  f.replace({ ...f.record, revision: "replacement", credentials: { bearerToken: "new-login" } });
  assert.equal((await restarted("grok")).error, null);
});

test("temporary renewal failures retain valid usage and honor durable Retry-After cooldowns", async () => {
  const f = fixture({ refresh: async () => { throw new core.RateLimitedError(900, "retry later"); } });
  assert.equal((await f.fetch("grok")).error, null);
  assert.equal(f.record.credentials.refreshState.retryAt, "2026-10-19T18:15:00.000Z");
  assert.equal((await f.fetch("grok")).error, null);
  assert.equal(f.calls.refresh, 1);
  f.advance(300000);
  f.descriptor.resolveStrategies = () => [{ id: "expired", sourceMode: "oauth", isAvailable: () => true, shouldFallback: () => false, fetch: async () => { throw new core.UnauthorizedError(); } }];
  assert.equal((await f.fetch("grok")).error, "retry later");
  assert.equal(f.calls.refresh, 1);
  f.advance(600000);
  await f.fetch("grok");
  assert.equal(f.calls.refresh, 2);
});

test("expired tokens do not attempt usage when proactive renewal fails", async () => {
  const f = fixture({ refresh: async () => { throw new core.UpstreamError(500, "outage"); } });
  f.advance(600000);
  assert.match((await f.fetch("grok")).error, /outage/);
  assert.equal(f.calls.usage, 0);
});

test("permission failures on otherwise valid credentials do not consume a refresh token", async () => {
  const f = fixture({ usage: async () => { throw new core.UpstreamError(403, "denied"); } });
  f.record.credentials.expiresAt = "2026-10-20T00:00:00Z";
  assert.match((await f.fetch("grok")).error, /denied/);
  assert.equal(f.calls.refresh, 0);
});

test("replacement during a renewal cannot be overwritten or inherit the old result", async () => {
  const gate = deferred(), entered = deferred();
  const f = fixture({ refresh: async (creds) => { entered.resolve(); await gate.promise; return { credentials: { ...creds, bearerToken: "old-account-rotation" } }; } });
  const old = f.fetch("grok");
  await entered.promise;
  f.replace({ ...f.record, revision: "new-account", credentials: { bearerToken: "new-account" } });
  assert.equal((await f.fetch("grok")).error, null);
  gate.resolve();
  assert.match((await old).error, /凭据已变更/);
  assert.equal(f.record.credentials.bearerToken, "new-account");
  assert.equal(f.writes.length, 0);
  assert.equal(f.publications.length, 1);
});

test("deletion during usage does not resurrect a snapshot or notifications", async () => {
  const gate = deferred(), entered = deferred();
  const f = fixture({ usage: async () => { entered.resolve(); return gate.promise; } });
  delete f.record.credentials.refreshToken;
  const old = f.fetch("grok");
  await entered.promise;
  f.replace(null);
  gate.resolve({ provider: "grok" });
  assert.match((await old).error, /凭据已变更/);
  assert.equal(f.publications.length, 0);
  assert.equal((await f.fetch("grok")).error, "未配置凭据");
});

test("publications carry safe typed issues only after refresh and retry have failed", async () => {
  for (const [error, kind] of [
    [new core.UnauthorizedError("secret-upstream-body"), "credentials"],
    [new core.RateLimitedError(300), "rate_limit"],
    [new core.UpstreamError(403, "secret-denied"), "upstream"],
    [new Error("secret-network-detail"), "upstream"],
  ]) {
    const f = fixture({ usage: async () => { throw error; } });
    delete f.record.credentials.refreshToken;
    await f.fetch("grok");
    assert.deepEqual(f.publications[0][4], { kind });
    assert.doesNotMatch(JSON.stringify(f.publications[0][4]), /secret/);
  }
  const blocked = fixture({ refresh: async () => { throw new core.RefreshRejectedError(); } });
  await blocked.fetch("grok");
  assert.deepEqual(blocked.publications[0][4], { kind: "refresh_rejected" });
  const refreshed = fixture({ usage: async (creds) => {
    if (creds.bearerToken === "old-access") throw new core.UnauthorizedError();
    return { provider: "grok" };
  } });
  refreshed.record.credentials.expiresAt = "2026-10-20T00:00:00Z";
  await refreshed.fetch("grok");
  assert.equal(refreshed.publications.length, 1);
  assert.equal(refreshed.publications[0][4], undefined, "successful reactive refresh never emits a credential alert");
  const transient = fixture({ refresh: async () => { throw new core.UpstreamError(503); } });
  await transient.fetch("grok");
  assert.equal(transient.publications[0][4], undefined, "temporary proactive refresh failure preserves still-valid usage");
});

test("multiple accounts share a provider adapter while isolating token rotation, in-flight work and publication", async () => {
  const gate = deferred();
  const records = new Map(["work", "personal"].map((id) => [id, {
    provider: "codex", enabled: true, mode: "oauth", revision: `revision-${id}`,
    credentials: { bearerToken: `${id}-old`, refreshToken: `${id}-refresh`, expiresAt: "2020-01-01T00:00:00Z" },
  }]));
  const rotations = [], publications = [];
  const descriptor = {
    ...core.getDescriptor("codex"), refreshLeadTimeMs: 60_000,
    refresh: async (creds) => {
      rotations.push(creds.refreshToken);
      await gate.promise;
      return { credentials: { ...creds, bearerToken: creds.bearerToken.replace("old", "new"), refreshToken: `${creds.refreshToken}-rotated`, expiresAt: "2030-01-01T00:00:00Z" } };
    },
    resolveStrategies: () => [{ id: "test", sourceMode: "oauth", isAvailable: () => true, shouldFallback: () => false,
      fetch: async (creds) => ({ provider: "codex", primary: { usedPercent: creds.bearerToken.startsWith("work") ? 20 : 90 } }) }],
  };
  const fetch = core.createUsageFetcher({
    load: (id) => records.get(id),
    update: (id, credentials, _now, revision) => {
      const old = records.get(id);
      if (old?.revision !== revision) return null;
      const nextRevision = `${revision}-rotated`;
      records.set(id, { ...old, credentials, revision: nextRevision });
      return nextRevision;
    },
    publish: (...args) => publications.push(args), http: () => ({}),
    descriptor: (provider) => { assert.equal(provider, "codex"); return descriptor; },
  });
  const work = fetch("work"), personal = fetch("personal");
  assert.equal(work, fetch("work"));
  assert.notEqual(work, personal);
  await Promise.resolve();
  assert.deepEqual(rotations.sort(), ["personal-refresh", "work-refresh"]);
  gate.resolve();
  const [a, b] = await Promise.all([work, personal]);
  assert.equal(a.snapshot.primary.usedPercent, 20);
  assert.equal(b.snapshot.primary.usedPercent, 90);
  assert.equal(records.get("work").credentials.refreshToken, "work-refresh-rotated");
  assert.equal(records.get("personal").credentials.refreshToken, "personal-refresh-rotated");
  assert.deepEqual(publications.map(([id, snapshot]) => [id, snapshot.provider]).sort(), [["personal", "codex"], ["work", "codex"]]);
});

test("passes the account's cli runner into the fetch context", async () => {
  const seen = [];
  const f = fixture({ usage: async (_creds, ctx) => { seen.push(ctx.cli); return { provider: "grok" }; } });
  f.dependencies.cli = (id) => ({ id });
  await core.createUsageFetcher(f.dependencies)("acct-1");
  assert.deepEqual(seen, [{ id: "acct-1" }]);
  const plain = fixture({ usage: async (_creds, ctx) => { seen.push(ctx.cli); return { provider: "grok" }; } });
  await plain.fetch("acct-1");
  assert.equal(seen[1], undefined);
});
