import {
  DAY_MINUTES, LOCAL_USAGE_TOOLS, MAX_RANGE_MINUTES, MINUTE_MS, TOKEN_FIELDS, emptyTokenCounts, isLocalUsageTool,
  type LocalUsagePoint, type LocalUsageReport, type LocalUsageTool, type LocalUsageTrend, type ModelUsage, type TokenCounts,
} from "@/shared/local-usage";
import { estimateLocalUsageCost } from "@/server/usage/local-usage-prices";
import { db } from "./db";
import { readLocalUsagePrices } from "./local-usage-prices";

function isLabel(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 160
    && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

export function parseLocalUsageReport(value: unknown, now: number): LocalUsageReport | null {
  const report = asObject(value);
  if (report?.version !== 1 || !isLabel(report.source) || !isCount(report.capturedAt)
    || report.capturedAt > now + 5 * MINUTE_MS || !Array.isArray(report.reports)
    || report.reports.length < 1 || report.reports.length > Object.keys(LOCAL_USAGE_TOOLS).length) return null;

  const latestMinute = Math.floor(report.capturedAt / MINUTE_MS);
  const tools = new Set<LocalUsageTool>();
  for (const entry of report.reports) {
    const item = asObject(entry);
    if (!item || !isLocalUsageTool(item.tool) || tools.has(item.tool) || !isCount(item.from)
      || item.from < latestMinute - 32 * DAY_MINUTES || item.from > latestMinute
      || !Array.isArray(item.buckets) || item.buckets.length > 120_000) return null;
    tools.add(item.tool);

    const keys = new Set<string>();
    for (const itemValue of item.buckets) {
      const bucket = asObject(itemValue);
      if (!bucket || !isCount(bucket.minute) || bucket.minute < item.from || bucket.minute > latestMinute
        || !isLabel(bucket.model) || TOKEN_FIELDS.some((field) => !isCount(bucket[field]))) return null;
      if (bucket.durationMs !== undefined || bucket.timedOutput !== undefined) {
        if (!isCount(bucket.durationMs) || !isCount(bucket.timedOutput)
          || bucket.durationMs > 1e12 || bucket.timedOutput > (bucket.output as number)
          || (bucket.durationMs === 0) !== (bucket.timedOutput === 0)) return null;
      }
      const key = `${bucket.minute}:${bucket.model}`;
      if (keys.has(key)) return null;
      keys.add(key);
    }
  }
  return report as unknown as LocalUsageReport;
}

export function saveLocalUsageReport(report: LocalUsageReport, now: number): number {
  const database = db();
  const upsert = database.prepare(`
    INSERT INTO local_usage_reports (source, tool, from_minute, captured_at, imported_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (source, tool) DO UPDATE SET
      from_minute = excluded.from_minute, captured_at = excluded.captured_at, imported_at = excluded.imported_at
    WHERE excluded.captured_at > local_usage_reports.captured_at
  `);
  const remove = database.prepare("DELETE FROM local_usage_buckets WHERE source = ? AND tool = ?");
  const insert = database.prepare(`
    INSERT INTO local_usage_buckets (source, tool, minute, model, input, output, cache_write, cache_read, total, duration_ms, timed_output)
    VALUES (@source, @tool, @minute, @model, @input, @output, @cacheWrite, @cacheRead, @total, @durationMs, @timedOutput)
  `);

  return database.transaction(() => {
    let updated = 0;
    for (const { tool, from, buckets } of report.reports) {
      if (!upsert.run(report.source, tool, from, report.capturedAt, now).changes) continue;
      remove.run(report.source, tool);
      for (const bucket of buckets) {
        insert.run({
          ...bucket,
          durationMs: bucket.durationMs ?? 0,
          timedOutput: bucket.timedOutput ?? 0,
          source: report.source,
          tool,
        });
      }
      updated++;
    }
    return updated;
  })();
}

export function parseLocalUsageBounds(value: string | null): number[] | null {
  if (!value || !/^\d+(,\d+){1,60}$/.test(value)) return null;
  const bounds = value.split(",").map(Number);
  const maxMinute = 8.64e15 / MINUTE_MS;
  if (bounds.some((bound, index) => {
    const span = bound - (bounds[index - 1] ?? bound - 60);
    return !isCount(bound) || bound >= maxMinute || span < 1 || span > 26 * 60;
  }) || bounds.at(-1)! - bounds[0]! > MAX_RANGE_MINUTES) return null;
  return bounds;
}

interface LocalUsageFilters {
  source: string | null;
  tool: LocalUsageTool | null;
  model: string | null;
}

export function readLocalUsageTrend(bounds: number[], filters: LocalUsageFilters): LocalUsageTrend {
  const database = db();
  return database.transaction(() => queryLocalUsageTrend(database, bounds, filters))();
}

function queryLocalUsageTrend(database: ReturnType<typeof db>, bounds: number[], filters: LocalUsageFilters): LocalUsageTrend {
  const reports = database.prepare(`
    SELECT source, tool, from_minute AS start, captured_at AS capturedAt, imported_at AS importedAt
    FROM local_usage_reports ORDER BY source, tool
  `).all() as { source: string; tool: LocalUsageTool; start: number; capturedAt: number; importedAt: number }[];
  const sources = [...new Set(reports.map((report) => report.source))];
  const tools = [...new Set(reports.filter((report) => !filters.source || report.source === filters.source)
    .map((report) => report.tool))];
  const selected = reports.filter((report) => (!filters.source || report.source === filters.source)
    && (!filters.tool || report.tool === filters.tool));
  const models = database.prepare(`
    SELECT DISTINCT model FROM local_usage_buckets
    WHERE (@source IS NULL OR source = @source) AND (@tool IS NULL OR tool = @tool)
    ORDER BY model
  `).pluck().all({ source: filters.source, tool: filters.tool }) as string[];

  const rows = database.prepare(`
    SELECT minute, model, SUM(input) AS input, SUM(output) AS output,
      SUM(cache_write) AS cacheWrite, SUM(cache_read) AS cacheRead, SUM(total) AS total,
      SUM(duration_ms) AS durationMs, SUM(timed_output) AS timedOutput
    FROM local_usage_buckets
    WHERE minute >= @start AND minute < @end
      AND (@source IS NULL OR source = @source) AND (@tool IS NULL OR tool = @tool)
      AND (@model IS NULL OR model = @model)
    GROUP BY minute, model ORDER BY minute
  `).iterate({ ...filters, start: bounds[0], end: bounds.at(-1) }) as Iterable<
    { minute: number; model: string; durationMs: number; timedOutput: number } & TokenCounts
  >;
  const points: LocalUsagePoint[] = bounds.slice(1).map((end, index) => {
    const minute = bounds[index]!;
    const partial = selected.some((report) => report.start > minute || report.capturedAt < end * MINUTE_MS);
    return { minute, models: [], tokens: selected.length > 0 && !partial ? emptyTokenCounts() : null, durationMs: 0, timedOutput: 0, partial };
  });
  const prices = readLocalUsagePrices();
  const byModel = points.map(() => new Map<string, ModelUsage>());
  let index = 0;
  for (const row of rows) {
    while (row.minute >= bounds[index + 1]!) index++;
    const point = points[index]!;
    const tokens = point.tokens ??= emptyTokenCounts();
    const models = byModel[index]!;
    const counts: ModelUsage = models.get(row.model) ?? {
      model: row.model, ...emptyTokenCounts(), usd: 0, savedUsd: 0, durationMs: 0, timedOutput: 0,
    };
    // A chart column can span a price change, even within a single local day.
    const cost = estimateLocalUsageCost(row.model, row, row.minute, prices.history);
    if (!cost) {
      if (counts.usd !== null && counts.usd > 0) counts.pricedUsd = counts.usd;
      counts.usd = null;
      if (counts.pricedUsd === undefined) counts.savedUsd = null;
    } else if (row.total > 0 || cost.usd > 0) {
      if (counts.usd === null) counts.pricedUsd = (counts.pricedUsd ?? 0) + cost.usd;
      else counts.usd += cost.usd;
      counts.savedUsd = (counts.savedUsd ?? 0) + cost.savedUsd;
    }
    for (const field of TOKEN_FIELDS) {
      tokens[field] += row[field];
      counts[field] += row[field];
    }
    point.durationMs += row.durationMs;
    point.timedOutput += row.timedOutput;
    counts.durationMs += row.durationMs;
    counts.timedOutput += row.timedOutput;
    models.set(row.model, counts);
  }
  for (const [index, models] of byModel.entries()) {
    points[index]!.models = Array.from(models.values());
  }

  return {
    points, sources, tools, models,
    pricesSyncedAt: prices.syncedAt,
    lastImportedAt: selected.reduce<number | null>((latest, report) => Math.max(latest ?? 0, report.importedAt), null),
  };
}
