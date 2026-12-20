import { MINUTE_MS } from "@/shared/local-usage";
import type { PriceHistory, Rates } from "@/server/usage/local-usage-prices";
import { db } from "./db";

export function readLocalUsagePrices(): { syncedAt: number | null; history: PriceHistory } {
  const row = db().prepare("SELECT synced_at AS syncedAt, history FROM local_usage_price_cache WHERE id = 1")
    .get() as { syncedAt: number; history: string } | undefined;
  if (row) {
    try {
      return { syncedAt: row.syncedAt, history: new Map(JSON.parse(row.history)) };
    } catch {
      // An unreadable cache must not prevent the bundled prices from working.
    }
  }
  return { syncedAt: null, history: new Map() };
}

export function saveLocalUsagePrices(prices: Map<string, Rates>, now: number) {
  const database = db();
  database.transaction(() => {
    const { syncedAt, history } = readLocalUsagePrices();
    if (syncedAt !== null && syncedAt >= now) return;
    // Backfill newly listed models. Keep prior prices when a model changes or disappears.
    for (const [model, rates] of prices) {
      const versions = history.get(model);
      if (!versions) history.set(model, [{ minute: 0, rates }]);
      else if (rates.some((rate, i) => rate !== versions[0]!.rates[i])) {
        versions.unshift({ minute: Math.floor(now / MINUTE_MS), rates });
      }
    }
    database.prepare(`
      INSERT INTO local_usage_price_cache (id, synced_at, history) VALUES (1, ?, ?)
      ON CONFLICT (id) DO UPDATE SET synced_at = excluded.synced_at, history = excluded.history
    `).run(now, JSON.stringify([...history]));
  })();
}
