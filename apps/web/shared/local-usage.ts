export const LOCAL_USAGE_TOOLS = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity" } as const;
export type LocalUsageTool = keyof typeof LOCAL_USAGE_TOOLS;
export type LocalUsagePreset = "today" | "7d" | "30d" | "mtd";
export type LocalUsageRange = LocalUsagePreset | { start: number; end: number };
export const MAX_RANGE_MINUTES = 32 * 1440;
export type UsageGrain = "minute" | "hour" | "day";

export const MINUTE_MS = 60_000;
export const DAY_MINUTES = 1440;
export const LOCAL_USAGE_IMPORT_LIMIT = 16 * 1024 * 1024;
export const TOKEN_FIELDS = ["input", "output", "cacheWrite", "cacheRead", "total"] as const;
export type TokenCounts = Record<typeof TOKEN_FIELDS[number], number>;

export interface LocalUsageBucket extends TokenCounts {
  minute: number;
  model: string;
  durationMs?: number;
  timedOutput?: number;
}

export interface LocalUsageReport {
  version: 1;
  source: string;
  capturedAt: number;
  reports: { tool: LocalUsageTool; from: number; buckets: LocalUsageBucket[] }[];
}

export interface ModelUsage extends TokenCounts {
  model: string;
  usd: number | null;
  /** Priced portion of an interval containing both priced and unpriced usage. */
  pricedUsd?: number;
  savedUsd: number | null;
  durationMs: number;
  timedOutput: number;
}

export interface LocalUsagePoint {
  models: ModelUsage[];
  minute: number;
  tokens: TokenCounts | null;
  durationMs: number;
  timedOutput: number;
  partial: boolean;
}

export interface LocalUsageTrend {
  points: LocalUsagePoint[];
  sources: string[];
  tools: LocalUsageTool[];
  models: string[];
  lastImportedAt: number | null;
  pricesSyncedAt: number | null;
}

export function emptyTokenCounts(): TokenCounts {
  return { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, total: 0 };
}

/** Weighted output throughput (tokens/second) over timed responses only; null when no duration was recorded. */
export function tokensPerSecond(timedOutput: number, durationMs: number): number | null {
  return durationMs > 0 && timedOutput > 0 ? (timedOutput * 1000) / durationMs : null;
}

export function formatRate(tps: number, locale: string): string {
  const digits = tps >= 100 ? 0 : 1;
  return tps.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function isLocalUsageTool(value: unknown): value is LocalUsageTool {
  return typeof value === "string" && Object.hasOwn(LOCAL_USAGE_TOOLS, value);
}

export function usageGrain(range: LocalUsageRange, duration: number): UsageGrain {
  if (range === "today") return "hour";
  if (typeof range === "string" && range !== "mtd") return "day";
  if (typeof range !== "string" && duration <= 60) return "minute";
  // A selected local calendar day can be 25 hours when daylight saving ends.
  return duration <= 25 * 60 ? "hour" : "day";
}

export function buildLocalUsageBounds(range: LocalUsageRange, now: Date): number[] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const tomorrow = new Date(midnight);
  tomorrow.setDate(tomorrow.getDate() + 1);
  let start = midnight.getTime() / MINUTE_MS;
  let end = tomorrow.getTime() / MINUTE_MS;
  if (typeof range === "object") {
    ({ start, end } = range);
  } else if (range === "mtd") {
    midnight.setDate(1);
    start = midnight.getTime() / MINUTE_MS;
    end = Math.floor(now.getTime() / MINUTE_MS) + 1;
  } else if (range !== "today") {
    midnight.setDate(midnight.getDate() - (range === "7d" ? 6 : 29));
    start = midnight.getTime() / MINUTE_MS;
  }

  const grain = usageGrain(range, end - start);
  const bounds = [start];
  for (let minute = start; minute < end;) {
    const day = new Date(minute * MINUTE_MS);
    day.setHours(0, 0, 0, 0);
    const dayStart = day.getTime() / MINUTE_MS;
    day.setDate(day.getDate() + 1);
    const nextDay = day.getTime() / MINUTE_MS;
    let next = nextDay;
    if (grain === "hour") next = dayStart + (Math.floor((minute - dayStart) / 60) + 1) * 60;
    if (grain === "minute") next = minute + 1;
    minute = Math.min(next, nextDay, end);
    bounds.push(minute);
  }
  return bounds;
}

export type LocalUsageMetric = keyof TokenCounts | "tps";

/**
 * value: collected and above zero · zero: collected, no usage · gap: no upload covered
 * the bucket (not counted as zero) · future: the bucket has not started yet.
 */
export type LocalUsageColumnState = "value" | "zero" | "gap" | "future";

export interface LocalUsageColumn {
  minute: number;
  end: number;
  value: number | null;
  state: LocalUsageColumnState;
  /** Only part of the bucket is covered by uploads (current bucket, or the start of a report). */
  partial: boolean;
  /** The bucket contains `now`. */
  current: boolean;
}

export interface LocalUsageChart {
  columns: LocalUsageColumn[];
  total: number;
  /** Weighted output tokens/second across all timed buckets in the range, or null when untimed. */
  averageTps: number | null;
  /** Index of the largest non-zero bucket, or -1. */
  peakIndex: number;
  /** Rounded axis maximum, so the quarter grid lines read as round numbers. */
  axisTop: number;
  /** At least one bucket was collected (zero or more). */
  hasData: boolean;
}

/** Round up to 1 / 2 / 2.5 / 4 / 5 / 10 × 10^n with a little headroom above the peak. */
export function niceAxisTop(max: number): number {
  const target = Math.max(1, max) * 1.04;
  const pow = 10 ** Math.floor(Math.log10(target));
  return [1, 2, 2.5, 4, 5, 10].map((step) => step * pow).find((value) => value >= target)!;
}

/**
 * Classify the buckets of a trend for the bar chart. The server reports future buckets,
 * uncovered past buckets and an empty current hour all as `tokens: null`, so only the
 * client clock can tell them apart.
 */
export function buildLocalUsageChart(
  points: LocalUsagePoint[], bounds: number[], metric: LocalUsageMetric, nowMs: number, lastImportedAt: number | null = null,
): LocalUsageChart {
  let total = 0;
  let timedOutputSum = 0;
  let durationMsSum = 0;
  let peakIndex = -1;
  let max = 0;
  let hasData = false;
  const columns = points.map((point, index): LocalUsageColumn => {
    const end = bounds[index + 1] ?? point.minute + 60;
    const future = point.minute * MINUTE_MS > nowMs;
    const current = !future && end * MINUTE_MS > nowMs;
    // An idle current hour has no rows yet; once an upload landed inside it, it is "0 so far", not missing.
    const uploadedInside = current && lastImportedAt !== null && lastImportedAt >= point.minute * MINUTE_MS;
    const pointDuration = point.durationMs ?? 0;
    const pointTimed = point.timedOutput ?? 0;
    if (!future && pointDuration > 0 && pointTimed > 0) {
      timedOutputSum += pointTimed;
      durationMsSum += pointDuration;
    }
    const collected = !future && (point.tokens !== null || uploadedInside);
    const value = future ? null
      : metric === "tps"
        ? (collected ? (tokensPerSecond(pointTimed, pointDuration) ?? 0) : null)
        : point.tokens?.[metric] ?? (uploadedInside ? 0 : null);
    if (value !== null) {
      hasData = true;
      if (metric !== "tps") total += value;
      if (value > max) {
        max = value;
        peakIndex = index;
      }
    }
    const state: LocalUsageColumnState = future ? "future" : value === null ? "gap" : value === 0 ? "zero" : "value";
    return { minute: point.minute, end, value, state, partial: value !== null && (point.partial || current), current };
  });
  const averageTps = tokensPerSecond(timedOutputSum, durationMsSum);
  if (metric === "tps") total = averageTps ?? 0;
  return { columns, total, averageTps, peakIndex, axisTop: niceAxisTop(max), hasData };
}

/** K / M / B with at most one decimal; the same in both languages, matching the mono axis. */
export function compactTokens(value: number): string {
  const units: [number, string][] = [[1e9, "B"], [1e6, "M"], [1e3, "K"]];
  for (const [size, suffix] of units) {
    if (value >= size) {
      const scaled = value / size;
      return `${scaled >= 10 ? Math.round(scaled) : Math.round(scaled * 10) / 10}${suffix}`;
    }
  }
  return String(Math.round(value * 100) / 100);
}
