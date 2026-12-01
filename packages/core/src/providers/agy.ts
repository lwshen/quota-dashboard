// Parser for the Antigravity `agy -p /usage --output-format json` report.

import type { ProviderDescriptor, ProviderFetchStrategy } from "../adapter";
import { NotConfiguredError, UnauthorizedError, UpstreamError } from "../adapter";
import type { NamedRateWindow, UsageSnapshot } from "../model";
import { asRecord, clampPercent, nonEmptyString, num, parseIsoOrUnix, safeJson } from "../decode";

// agy reports an untouched bucket's reset as the Unix epoch; treat anything this old as "no reset".
const MIN_PLAUSIBLE_RESET_MS = Date.UTC(2000, 0, 1);

function normalizeGroupTitle(title: string): { displayTitle: string; rank: number } {
  const trimmed = title.trim();
  const lower = trimmed.toLowerCase();
  // Versioned experimental groups (e.g. "Gemini 4 Argon") keep their own label.
  if (lower.includes("gemini")) {
    return /\d/.test(trimmed) ? { displayTitle: trimmed, rank: 2 } : { displayTitle: "Gemini", rank: 0 };
  }
  if (lower.includes("claude") || lower.includes("gpt")) {
    return { displayTitle: "Claude/GPT", rank: 1 };
  }
  return { displayTitle: trimmed || "Quota", rank: 2 };
}

function classifyBucketWindow(
  bucketId: string,
  name: string,
  windowField: string | null,
): { windowMinutes: number | null; title: string; rank: number } {
  const candidates = windowField ? [windowField] : [bucketId, name];
  for (const raw of candidates) {
    const token = raw.trim().toLowerCase().replace(/_/g, "-");
    if (!token) continue;
    if (["session", "5h", "5-hour", "five-hour", "five hour"].some((a) => token === a || token.endsWith(`-${a}`))) {
      return { windowMinutes: 300, title: "5小时", rank: 0 };
    }
    if (token === "weekly" || token.endsWith("-weekly")) {
      return { windowMinutes: 10080, title: "每周", rank: 1 };
    }
  }
  return { windowMinutes: null, title: name || bucketId, rank: 2 };
}

export function parseAgyUsageReport(text: string): NamedRateWindow[] | null {
  const root = asRecord(safeJson(text));
  if (!root || root.status !== "SUCCESS") return null;
  const command = asRecord(root.command);
  if (!command || command.name !== "usage") return null;
  const data = asRecord(command.data);
  if (!data || !Array.isArray(data.groups)) return null;

  const parsedGroups: {
    rank: number;
    index: number;
    buckets: { window: NamedRateWindow; rank: number; index: number }[];
  }[] = [];

  for (const [groupIndex, rawGroup] of data.groups.entries()) {
    const group = asRecord(rawGroup);
    if (!group || !Array.isArray(group.buckets)) continue;
    const { displayTitle, rank: groupRank } = normalizeGroupTitle(nonEmptyString(group.name) ?? "");
    const buckets: { window: NamedRateWindow; rank: number; index: number }[] = [];

    for (const [bucketIndex, rawBucket] of group.buckets.entries()) {
      const bucket = asRecord(rawBucket);
      if (!bucket) continue;
      const rawName = nonEmptyString(bucket.name) ?? "";
      const bucketId = nonEmptyString(bucket.id) ?? rawName;
      if (!bucketId) continue;
      const fraction = num(bucket.remaining_fraction);
      const usageKnown = bucket.disabled !== true && fraction != null;
      const usedPercent = usageKnown ? clampPercent(Math.round((1 - Math.max(0, Math.min(1, fraction))) * 1e8) / 1e6) : 0;
      let resetsAt = parseIsoOrUnix(bucket.reset_time);
      if (resetsAt && Date.parse(resetsAt) < MIN_PLAUSIBLE_RESET_MS) resetsAt = null;
      const { windowMinutes, title, rank } = classifyBucketWindow(bucketId, rawName, nonEmptyString(bucket.window));
      buckets.push({
        rank,
        index: bucketIndex,
        window: {
          id: `agy-${bucketId}`,
          title: `${displayTitle} ${title}`,
          window: {
            usedPercent,
            windowMinutes,
            resetsAt,
            resetDescription: nonEmptyString(bucket.description),
            ...(usageKnown ? {} : { usageKnown: false }),
          },
          usageKnown,
        },
      });
    }

    if (!buckets.length) continue;
    buckets.sort((a, b) => a.rank - b.rank || a.index - b.index);
    parsedGroups.push({ rank: groupRank, index: groupIndex, buckets });
  }

  parsedGroups.sort((a, b) => a.rank - b.rank || a.index - b.index);
  const windows = parsedGroups.flatMap((g) => g.buckets.map((b) => b.window));
  return windows.some((w) => w.usageKnown) ? windows : null;
}

const AUTH_ERROR = /authentication|unauthenticated|not logged in|login required/i;

const agyCliStrategy: ProviderFetchStrategy = {
  id: "agy-cli",
  sourceMode: "cli",
  isAvailable: () => true,
  shouldFallback: () => false,
  async fetch(_creds, ctx): Promise<UsageSnapshot> {
    if (!ctx.cli) throw new NotConfiguredError("此部署未启用 agy CLI");
    const run = await ctx.cli.agyUsage();
    if (run.authRequired) {
      throw new UnauthorizedError("agy 未登录或登录已失效，请在服务器上运行 node scripts/agy-login.mjs <账号 ID> 重新登录");
    }
    // A run can be killed after it already printed a complete report.
    const windows = parseAgyUsageReport(run.stdout);
    if (!windows) {
      if (run.timedOut) throw new UpstreamError(undefined, "agy 查询超时");
      const root = asRecord(safeJson(run.stdout));
      if (root?.status === "ERROR") {
        const error = nonEmptyString(root.error) ?? "";
        if (AUTH_ERROR.test(error)) {
          throw new UnauthorizedError("agy 未登录或登录已失效，请在服务器上运行 node scripts/agy-login.mjs <账号 ID> 重新登录");
        }
        throw new UpstreamError(undefined, `agy 返回错误：${error.slice(0, 200)}`);
      }
      throw new UpstreamError(undefined, "agy 未返回可用额度");
    }
    return {
      provider: "agy",
      primary: null,
      secondary: null,
      tertiary: null,
      extraRateWindows: windows,
      identity: run.accountEmail ? { providerID: "agy", accountEmail: run.accountEmail } : null,
      dataConfidence: "exact",
      updatedAt: ctx.now.toISOString(),
    };
  },
};

export const agyDescriptor: ProviderDescriptor = {
  provider: "agy",
  label: "Antigravity (agy CLI)",
  accentColor: "#60ba7e",
  producesRateWindows: true,
  credentialFields: [],
  resolveStrategies: (mode) => (mode === "auto" || mode === "cli" ? [agyCliStrategy] : []),
};
