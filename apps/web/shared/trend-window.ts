import { buildLocalUsageBounds, MAX_RANGE_MINUTES, MINUTE_MS, type LocalUsageRange } from "./local-usage";

export const INTERVALS = [0, 1, 5, 15, 30, 60, 1440] as const;
export type Interval = typeof INTERVALS[number];
export type TrendMetric = "tokens" | "tps";
export type TimeWindow = { start: number; end: number };

export interface TrendUrlOptions {
  cost?: boolean;
  metric?: TrendMetric;
  byModel?: boolean;
  interval?: Interval;
  /** The range the user chose before a fine interval narrowed it; keeps "restore range" working after navigation. */
  baseRange?: LocalUsageRange | null;
}

// High-contrast categorical palette paired for light and dark themes so adjacent models stay distinct.
const MODEL_PALETTE: readonly [string, string][] = [
  ["#2563eb", "#60a5fa"],
  ["#d97706", "#fbbf24"],
  ["#059669", "#34d399"],
  ["#e11d48", "#fb7185"],
  ["#7c3aed", "#a78bfa"],
  ["#0891b2", "#22d3ee"],
  ["#c2410c", "#fb923c"],
  ["#65a30d", "#a3e635"],
  ["#4f46e5", "#818cf8"],
  ["#c026d3", "#e879f9"],
  ["#0d9488", "#2dd4bf"],
  ["#ca8a04", "#facc15"],
];

export function assignModelColors(models: readonly string[]): Map<string, string> {
  const colors = new Map<string, string>();
  for (const [index, name] of models.entries()) {
    const pair = MODEL_PALETTE[index];
    if (pair) {
      colors.set(name, `light-dark(${pair[0]}, ${pair[1]})`);
    } else {
      // Fall back to golden-angle hues beyond the fixed palette to avoid clustering.
      const hue = Math.round(((index - MODEL_PALETTE.length + 1) * 137.508) % 360);
      colors.set(name, `light-dark(hsl(${hue} 65% 36%), hsl(${hue} 78% 72%))`);
    }
  }
  return colors;
}

/** Round up the Y-axis ceiling tightly to visible series values without doubling right above 1x. */
export function trendAxisTop(max: number, isTps: boolean): number {
  if (!(max > 0)) return isTps ? 10 : 4;
  const target = max * 1.05;
  const pow = 10 ** Math.floor(Math.log10(target));
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((candidate) => candidate * pow >= target) ?? 10;
  return step * pow;
}

export function validWindow(start: number, end: number) {
  return Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(end)
    && end <= 8.64e15 / MINUTE_MS && end > start && end - start <= MAX_RANGE_MINUTES;
}

export function readRange(params: Pick<URLSearchParams, "get">): LocalUsageRange {
  const start = Number(params.get("start") ?? NaN);
  const end = Number(params.get("end") ?? NaN);
  if (validWindow(start, end)) return { start, end };
  const preset = params.get("range");
  return preset === "7d" || preset === "30d" || preset === "mtd" ? preset : "today";
}

/** Only meaningful next to a narrowed window with an explicit interval; anything else is ignored. */
export function readBaseRange(params: Pick<URLSearchParams, "get">): LocalUsageRange | null {
  if (typeof readRange(params) === "string" || !readInterval(params)) return null;
  const base = params.get("base") ?? "";
  if (base === "today" || base === "7d" || base === "30d" || base === "mtd") return base;
  const custom = /^(\d+)-(\d+)$/.exec(base);
  if (!custom) return null;
  const start = Number(custom[1]);
  const end = Number(custom[2]);
  return validWindow(start, end) ? { start, end } : null;
}

export function readInterval(params: Pick<URLSearchParams, "get">): Interval {
  const value = Number(params.get("interval") ?? 0);
  return (INTERVALS as readonly number[]).includes(value) ? value as Interval : 0;
}

export function readTrendMetric(params: Pick<URLSearchParams, "get">): TrendMetric {
  return params.get("metric") === "tps" ? "tps" : "tokens";
}

export function readTrendByModel(params: Pick<URLSearchParams, "get">): boolean {
  return params.get("group") !== "total";
}

export function trendUrl(
  range: LocalUsageRange,
  source: string,
  tool: string,
  model: string,
  options?: TrendUrlOptions,
) {
  const params = new URLSearchParams();
  if (typeof range === "string") params.set("range", range);
  else {
    params.set("start", String(range.start));
    params.set("end", String(range.end));
  }
  if (source) params.set("source", source);
  if (tool) params.set("tool", tool);
  if (model) params.set("model", model);
  if (options?.metric === "tps") params.set("metric", "tps");
  if (options?.byModel === false) params.set("group", "total");
  if (options?.interval) params.set("interval", String(options.interval));
  if (options?.interval && options.baseRange && typeof range === "object") {
    const base = options.baseRange;
    params.set("base", typeof base === "string" ? base : `${base.start}-${base.end}`);
  }
  return `${options?.cost ? "/cost-analysis" : "/usage-trend"}?${params}`;
}

export function trendBounds(range: LocalUsageRange, interval: Interval, now: Date) {
  const auto = buildLocalUsageBounds(range, now);
  if (!interval) return auto;
  const end = auto.at(-1)!;
  const bounds = [auto[0]!];
  while (bounds.at(-1)! < end) {
    const minute = bounds.at(-1)!;
    const midnight = new Date(minute * MINUTE_MS);
    midnight.setHours(0, 0, 0, 0);
    const dayStart = midnight.getTime() / MINUTE_MS;
    midnight.setDate(midnight.getDate() + 1);
    const nextDay = midnight.getTime() / MINUTE_MS;
    const next = interval === 1440 ? nextDay : dayStart + (Math.floor((minute - dayStart) / interval) + 1) * interval;
    bounds.push(Math.min(nextDay, next, end));
  }
  return bounds;
}

// Zoom to a block around the selected bucket before requesting a finer resolution.
export function fitInterval(bounds: number[], anchor: number): TimeWindow | null {
  if (bounds.length <= 61) return null;
  const index = bounds.findIndex(end => end > anchor) - 1;
  const start = Math.floor(Math.max(0, index) / 60) * 60;
  return { start: bounds[start]!, end: bounds[Math.min(start + 60, bounds.length - 1)]! };
}

/**
 * Hour boundaries to search before a finer interval zooms into a day-sized bucket, or null when the bucket is
 * already small enough. A day starts at midnight, so zooming to its first hour would usually show an empty chart.
 */
export function peakSearchBounds(bounds: number[], minute: number, grain: Interval, now: Date): number[] | null {
  const index = bounds.findIndex(end => end > minute) - 1;
  if (!grain || grain >= 1440 || index < 0) return null;
  const start = bounds[index]!;
  const end = bounds[index + 1]!;
  return end - start > 60 ? trendBounds({ start, end }, 60, now) : null;
}

/** Start of the busiest interval, or null when nothing was recorded. */
export function busiestMinute(points: { minute: number; tokens: { total: number } | null }[]): number | null {
  let best: { minute: number; total: number } | null = null;
  for (const { minute, tokens } of points) {
    if (tokens && tokens.total > (best?.total ?? 0)) best = { minute, total: tokens.total };
  }
  return best?.minute ?? null;
}

/**
 * Resolve a requested bucket interval against the user's base range.
 * Switching to Auto or to a coarser grain that fits within the 60-bucket cap restores baseRange
 * instead of stranding the user inside an earlier auto-fitted window.
 */
export function applyIntervalSelection(
  currentRange: LocalUsageRange,
  baseRange: LocalUsageRange | null,
  grain: Interval,
  selectedMinute: number | null,
  now: Date,
): { range: LocalUsageRange; interval: Interval; baseRange: LocalUsageRange | null; minute: number | null } {
  const origin = baseRange ?? currentRange;
  if (grain === 0) {
    return { range: origin, interval: 0, baseRange: null, minute: selectedMinute };
  }
  const full = trendBounds(origin, grain, now);
  const fullStart = full[0]!;
  const fullEnd = full.at(-1)!;
  const anchor = Math.min(fullEnd - 1, Math.max(fullStart, selectedMinute ?? Math.floor(now.getTime() / MINUTE_MS)));
  const fitted = fitInterval(full, anchor);
  if (!fitted) {
    return { range: origin, interval: grain, baseRange: null, minute: selectedMinute };
  }
  return { range: fitted, interval: grain, baseRange: origin, minute: anchor };
}
