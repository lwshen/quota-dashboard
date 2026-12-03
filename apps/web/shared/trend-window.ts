import { buildLocalUsageBounds, MAX_RANGE_MINUTES, MINUTE_MS, type LocalUsageRange } from "./local-usage";

export const INTERVALS = [0, 1, 5, 15, 30, 60, 1440] as const;
export type Interval = typeof INTERVALS[number];
export type TimeWindow = { start: number; end: number };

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

export function trendUrl(range: LocalUsageRange, source: string, tool: string, model: string) {
  const params = new URLSearchParams();
  if (typeof range === "string") params.set("range", range);
  else {
    params.set("start", String(range.start));
    params.set("end", String(range.end));
  }
  if (source) params.set("source", source);
  if (tool) params.set("tool", tool);
  if (model) params.set("model", model);
  return `/usage-trend?${params}`;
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
