export const LOCAL_USAGE_TOOLS = { claude: "Claude Code", codex: "Codex" } as const;
export type LocalUsageTool = keyof typeof LOCAL_USAGE_TOOLS;
export type LocalUsageRange = "today" | "7d" | "30d";

export const MINUTE_MS = 60_000;
export const DAY_MINUTES = 1440;
export const LOCAL_USAGE_IMPORT_LIMIT = 16 * 1024 * 1024;
export const TOKEN_FIELDS = ["input", "output", "cacheWrite", "cacheRead", "total"] as const;
export type TokenCounts = Record<typeof TOKEN_FIELDS[number], number>;

export interface LocalUsageBucket extends TokenCounts {
  minute: number;
  model: string;
}

export interface LocalUsageReport {
  version: 1;
  source: string;
  capturedAt: number;
  reports: { tool: LocalUsageTool; from: number; buckets: LocalUsageBucket[] }[];
}

export interface LocalUsagePoint {
  minute: number;
  tokens: TokenCounts | null;
  partial: boolean;
}

export interface LocalUsageTrend {
  points: LocalUsagePoint[];
  sources: string[];
  tools: LocalUsageTool[];
  models: string[];
  lastImportedAt: number | null;
}

export function emptyTokenCounts(): TokenCounts {
  return { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, total: 0 };
}

export function isLocalUsageTool(value: unknown): value is LocalUsageTool {
  return typeof value === "string" && Object.hasOwn(LOCAL_USAGE_TOOLS, value);
}

export function buildLocalUsageBounds(range: LocalUsageRange, now: Date): number[] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  if (range === "today") {
    const start = midnight.getTime() / MINUTE_MS;
    const hours = Math.floor((now.getTime() - midnight.getTime()) / (60 * MINUTE_MS));
    return Array.from({ length: hours + 2 }, (_, index) => start + index * 60);
  }
  const days = range === "7d" ? 7 : 30;
  midnight.setDate(midnight.getDate() - days + 1);
  return Array.from({ length: days + 1 }, () => {
    const minute = midnight.getTime() / MINUTE_MS;
    midnight.setDate(midnight.getDate() + 1);
    return minute;
  });
}
