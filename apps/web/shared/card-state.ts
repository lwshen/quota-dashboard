// Pure derivation of what a dashboard row shows. Both the matrix rows and the KPI strip
// use it, so the summary counts can never disagree with the row badges.
import type { RateWindow, UsageSnapshot } from "@quota/core";
import { computeBadge, laneMeta, localizeTitle, type Badge } from "@/shared/format";
import type { Lang } from "@/shared/i18n";

export interface ProviderView {
  accountId?: string;
  alias?: string;
  groupName?: string;
  provider: string;
  label: string;
  accentColor: string | null;
  producesRateWindows: boolean;
  snapshot: UsageSnapshot | null;
  error: string | null;
  fetchedAt: string | null;
}

// The exact string fetchAndStore stores when no credential is configured.
export const NOT_CONFIGURED = "未配置凭据";

export interface CardWindow {
  key: string;
  title: string;
  sub: string | null;
  window: RateWindow;
  /** Usage isn't trustworthy (limit unknown / usageKnown=false): show metadata, no fill. */
  indeterminate: boolean;
}

export type CardBody = "error" | "windows" | "value" | "cost" | "hidden" | "unconfigured" | "empty";

export interface CardState {
  windows: CardWindow[];
  badge: Badge;
  body: CardBody;
  rateLimited: boolean;
}

export function deriveCardState(view: ProviderView, authed: boolean, lang: Lang = "zh"): CardState {
  const s = view.snapshot;
  // New snapshots report confidence per window; retain the aggregate fallback for older data.
  const mainTrusted = s?.dataConfidence === "exact" || s?.dataConfidence === "estimated";
  const trusted = (window: RateWindow) => window.usageKnown ?? mainTrusted;
  const windows: CardWindow[] = [];
  for (const lane of ["primary", "secondary", "tertiary"] as const) {
    const window = s?.[lane];
    if (window) windows.push({ key: lane, ...laneMeta(view.provider, lane, window.windowMinutes, lang), window, indeterminate: !trusted(window) });
  }
  // NamedRateWindow.usageKnown === false means "show reset metadata, not real consumption".
  for (const e of s?.extraRateWindows ?? []) {
    windows.push({ key: `x-${e.id}`, title: localizeTitle(e.title, lang), sub: null, window: e.window, indeterminate: e.usageKnown === false });
  }

  const hasWindows = windows.length > 0;
  const metered = windows.filter((w) => !w.indeterminate).map((w) => w.window.usedPercent);
  const loginText = s?.identity?.loginMethod ?? null;
  const cost = s?.providerCost ?? null;
  const hasValueData = !!loginText || !!cost;
  // A real fetch error (not the "not configured" sentinel) with nothing to show.
  const errorState = !hasWindows && !hasValueData && !!view.error && view.error !== NOT_CONFIGURED;

  const badge = computeBadge({
    errorState,
    maxUsedPercent: metered.length ? Math.max(...metered) : null,
    hasWindows,
    hasValueData,
    snapshotPresent: !!s,
    authed,
  });

  const body: CardBody = errorState ? "error"
    : hasWindows ? "windows"
      : loginText ? "value"
        : cost ? "cost"
          : !s ? "unconfigured"
            : authed ? "empty" : "hidden";

  return { windows, badge, body, rateLimited: errorState && /rate limit/i.test(view.error ?? "") };
}
