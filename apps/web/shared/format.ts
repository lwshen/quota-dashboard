// Pure UI formatting helpers shared by the dashboard client components.
// No server-only imports here — this module is bundled into the browser.
// Server callers (notifications, usage history) use the default Chinese output, so every
// `lang` parameter defaults to "zh" and translation happens at display time only.
import type { ProviderCostSnapshot } from "@quota/core";
import { CODEX_PLAN_NAMES, localizeSource, type Lang } from "@/shared/i18n";

export function formatCost(cost: ProviderCostSnapshot, lang: Lang = "zh"): string {
  const unit = cost.currencyCode ? ` ${cost.currencyCode}` : "";
  const balance = cost.balance != null ? `${cost.balance.toFixed(2)}${unit}` : null;
  const cap = cost.limit > 0 ? `${cost.used.toFixed(2)} / ${cost.limit.toFixed(2)}${unit}` : null;
  // Older stored snapshots used limit for the balance; preserve their display until the next poll.
  if (balance == null && cost.used === 0 && /balance/i.test(cost.period ?? "")) return `${cost.limit.toFixed(2)}${unit}`;
  if (cap) return balance != null ? `${cap} · ${lang === "zh" ? "余额" : "BAL"} ${balance}` : cap;
  if (balance != null) return balance;
  return cost.used > 0 ? `${cost.used.toFixed(2)} / ∞${unit}` : `∞${unit}`;
}

export type BadgeTone = "good" | "warn" | "danger" | "muted";
export type BadgeKey = "ok" | "warn" | "high" | "full" | "limited" | "unknown" | "empty" | "hidden" | "unconfigured";

export interface Badge {
  key: BadgeKey;
  tone: BadgeTone;
}

/** 24-hour wall-clock string for the live header clock. `now` of 0 means "not mounted yet". */
export function formatClock(now: number): string {
  if (!now) return "--:--:--";
  return new Date(now).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

/** Time-of-day of a fetch, `HH:MM:SS`. */
export function formatTimeOfDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

/**
 * Countdown to `resetsAt` in the matrix's mono format: `HH:MM:SS` under a day,
 * `3天 02:55` / `3D 02:55` beyond. Returns null when there is nothing to show
 * and "soon" once the reset time has passed.
 */
export function formatReset(resetsAt: string | null | undefined, now: number, lang: Lang = "zh"): { text: string; soon: boolean; days: boolean } | null {
  if (!resetsAt || !now) return null;
  const target = new Date(resetsAt).getTime();
  if (Number.isNaN(target)) return null;
  let s = Math.floor((target - now) / 1000);
  if (s <= 0) return { text: "", soon: true, days: false };
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  const p = (n: number) => String(n).padStart(2, "0");
  if (d > 0) return { text: `${d}${lang === "zh" ? "天" : "D"} ${p(h)}:${p(m)}`, soon: false, days: true };
  return { text: `${p(h)}:${p(m)}:${p(s)}`, soon: false, days: false };
}

/** Meter tone by used percent, mirroring the badge thresholds (70% warn, 90% high). */
export function usageTone(usedPercent: number): "good" | "warn" | "danger" {
  if (usedPercent >= 90) return "danger";
  if (usedPercent >= 70) return "warn";
  return "good";
}

export const LED_SEGMENTS = 20;

/**
 * Lit segments of the 20-segment LED meter (5% each). Any non-zero usage lights at least
 * one segment and anything short of 100% leaves at least one dark, so the meter never
 * reads as empty or full when it is not.
 */
export function litSegments(usedPercent: number): number {
  if (!Number.isFinite(usedPercent) || usedPercent <= 0) return 0;
  if (usedPercent >= 100) return LED_SEGMENTS;
  return Math.min(LED_SEGMENTS - 1, Math.max(1, Math.round(usedPercent / (100 / LED_SEGMENTS))));
}

/** Split a descriptor label like "Kimi (Code API)" into name + parenthetical tag. */
export function splitLabel(label: string): { name: string; tag: string | null } {
  const m = label.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  if (m) return { name: (m[1] ?? label).trim(), tag: (m[2] ?? "").trim() };
  return { name: label, tag: null };
}

/** Meter title + sub-label for a given provider lane. */
export function laneMeta(
  provider: string,
  lane: "primary" | "secondary" | "tertiary",
  windowMinutes?: number | null,
  lang: Lang = "zh",
): { title: string; sub: string | null } {
  const zh = lang === "zh";
  if (lane === "tertiary") return { title: zh ? "模型窗口" : "Model window", sub: null };
  const fiveHour = { title: zh ? "5小时窗口" : "5h window", sub: zh ? "5h" : null };
  const sevenDay = { title: zh ? "7天窗口" : "7d window", sub: zh ? "7d" : null };
  const generic = lane === "primary"
    ? { title: zh ? "主窗口" : "Primary window", sub: null }
    : { title: zh ? "次窗口" : "Secondary window", sub: null };
  if (provider === "claude") return lane === "primary" ? fiveHour : sevenDay;
  if (provider === "codex" || provider === "codex2") {
    // Codex may return only one window. Label it from its actual duration rather
    // than assuming that the first response field is always the 5-hour limit.
    if (windowMinutes != null && windowMinutes >= 10080) return sevenDay;
    if (windowMinutes != null && windowMinutes <= 300) return fiveHour;
    return generic;
  }
  if (provider === "kimi") {
    if (lane === "primary") return { title: zh ? "周用量" : "Weekly usage", sub: zh ? "Weekly" : null };
    const duration = windowMinutes != null && windowMinutes > 0
      ? windowMinutes % 60 === 0
        ? zh ? `${windowMinutes / 60}小时` : `${windowMinutes / 60}h`
        : zh ? `${windowMinutes}分钟` : `${windowMinutes}m`
      : "";
    return zh ? { title: `${duration}速率`, sub: "Rate" } : { title: duration ? `${duration} rate limit` : "Rate limit", sub: null };
  }
  if (provider === "grok") {
    if (windowMinutes === 10080) return { title: zh ? "周用量" : "Weekly usage", sub: zh ? "Weekly" : null };
    if (windowMinutes != null && windowMinutes >= 28 * 1440 && windowMinutes <= 31 * 1440) {
      return { title: zh ? "月用量" : "Monthly usage", sub: zh ? "Monthly" : null };
    }
    return { title: zh ? "额度用量" : "Credits usage", sub: zh ? "Credits" : null };
  }
  return generic;
}

// Chinese fragments produced by provider adapters and by server-side laneMeta (history series,
// agy/kimi extra windows). They stay Chinese in storage; English is applied at display time.
const TITLE_FRAGMENTS_EN: [RegExp, string][] = [
  [/5小时窗口/g, "5h window"], [/7天窗口/g, "7d window"], [/主窗口/g, "Primary window"], [/次窗口/g, "Secondary window"],
  [/模型窗口/g, "Model window"], [/周用量/g, "Weekly usage"], [/月用量/g, "Monthly usage"], [/月总用量/g, "Monthly total"],
  [/额度用量/g, "Credits usage"], [/(\d+)小时速率/g, "$1h rate limit"], [/(\d+)分钟速率/g, "$1m rate limit"], [/速率/g, "Rate limit"],
  [/5小时/g, "5h"], [/每周/g, "Weekly"], [/订阅/g, "plan"], [/预付余额/g, localizeSource("预付余额", "en")], [/中转余额/g, "Gateway balance"], [/周期已用/g, "Period used"], [/月度额度/g, "Monthly credits"], [/已用/g, "used"], [/余额/g, "Balance"], [/额度/g, "Credits"],
];

/** Display-time English for window / series titles that adapters emit in Chinese. */
export function localizeTitle(title: string, lang: Lang): string {
  if (lang === "zh") return title;
  return TITLE_FRAGMENTS_EN.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), title);
}

// Credential field labels come from provider descriptors in Chinese; translate their
// parenthetical notes for English display. Known descriptor help is localized below.
const FIELD_LABEL_EN: [RegExp, string][] = [
  [/（可选，用于自动刷新）/g, " (optional, for auto refresh)"], [/（可选，用于自动续期）/g, " (optional, for auto renewal)"],
  [/（自动续期时必填）/g, " (required for auto renewal)"], [/（推荐）/g, " (recommended)"], [/（可选）/g, " (optional)"],
  [/过期时间/g, "Expiry"], [/货币符号/g, "Currency symbol"], [/（/g, " ("], [/）/g, ")"],
];

export function localizeFieldLabel(label: string, lang: Lang): string {
  if (lang === "zh") return label;
  return FIELD_LABEL_EN.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), label);
}

/** Display-time English for the common "<file> 里的 <key>" credential help pattern; and provider-specific guidance. */
export function localizeFieldHelp(help: string, lang: Lang): string {
  if (lang === "zh") return help;
  const m = help.match(/^(\S+) 里的 (\S+)$/);
  return m ? `${m[2]} in ${m[1]}` : localizeSource(help, lang);
}

/** Extract a `used/limit` fraction from a reset description (e.g. "Rate: 100/100 per 5h" → "100/100"). */
export function extractFraction(desc: string | null | undefined): string | null {
  if (!desc) return null;
  const m = desc.match(/\d[\d,]*\s*\/\s*\d[\d,]*/);
  return m ? m[0].replace(/\s+/g, "") : null;
}

const PLAN_LABEL = { zh: "套餐", en: "Plan" };
const VALUE_LABELS: Record<string, { zh: string; en: string }> = {
  Balance: { zh: "余额", en: "Balance" },
  Credits: { zh: "额度", en: "Credits" },
  Plan: PLAN_LABEL,
};

export function formatCodexIdentity(text: string, lang: Lang): string {
  const details = lang === "en"
    ? text.replace(/(^| · )(重置次数|当前可用)(?=: )/g, (_, prefix, label) => prefix + localizeSource(label, lang))
    : text;
  return details.replace(/^Plan: (\w+)(?= · |$)/, (original, id: string) => {
    const name = CODEX_PLAN_NAMES.get(id.toLowerCase());
    return name ? `${PLAN_LABEL[lang]}: ${name}` : original;
  });
}

export function formatRightApiIdentity(text: string, lang: Lang): string {
  if (lang === "zh") return text;
  return text.replace(/( · )(待入账|并发|账号已封禁)(?= |$)/g, (_, prefix, label) => prefix + localizeSource(label, lang));
}

/** Parse a freeform identity string like "Balance: $128.40 · $5 in deficit" into a value block. */
export function parseValueBlock(text: string, lang: Lang = "zh"): { label: string; value: string; sub: string | null } {
  const segments = text.split(" · ");
  const first = segments[0] ?? text;
  const m = first.match(/^([^:]+):\s*(.*)$/);
  const labelRaw = m ? (m[1] ?? "").trim() : null;
  const valuePart = m ? (m[2] ?? "").trim() : "";
  const value = valuePart || first;
  const sub = segments.slice(1).join(" · ") || null;
  const known = labelRaw ? VALUE_LABELS[labelRaw] : undefined;
  const label = known?.[lang] ?? labelRaw ?? (lang === "zh" ? "状态" : "Status");
  return { label, value, sub };
}

/** Derive the status badge from error state and usage. */
export function computeBadge(opts: {
  errorState: boolean;
  /** Highest used% across lanes whose consumption is actually known; null if none. */
  maxUsedPercent: number | null;
  /** Any rate windows present, even ones with indeterminate usage. */
  hasWindows: boolean;
  /** Balance / credits / cost the viewer can see. */
  hasValueData: boolean;
  snapshotPresent: boolean;
  authed: boolean;
}): Badge {
  if (opts.errorState) return { key: "limited", tone: "danger" };
  const p = opts.maxUsedPercent;
  if (p != null) {
    if (p >= 100) return { key: "full", tone: "danger" };
    if (p >= 90) return { key: "high", tone: "danger" };
    if (p >= 70) return { key: "warn", tone: "warn" };
    return { key: "ok", tone: "good" };
  }
  // Windows exist but none has trustworthy usage — don't imply a reassuring "OK".
  if (opts.hasWindows) return { key: "unknown", tone: "muted" };
  if (opts.hasValueData) return { key: "ok", tone: "good" };
  // Snapshot exists but carries no usage the current viewer can see (identity/cost are
  // admin-only, so anonymous viewers get an empty snapshot for balance providers).
  if (opts.snapshotPresent) return { key: opts.authed ? "empty" : "hidden", tone: "muted" };
  return { key: "unconfigured", tone: "muted" };
}
