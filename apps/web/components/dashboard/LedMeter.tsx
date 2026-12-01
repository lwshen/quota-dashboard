import type { RateWindow } from "@quota/core";
import { useI18n } from "@/client/i18n";
import { extractFraction, formatReset, LED_SEGMENTS, litSegments, usageTone } from "@/shared/format";

// Unlit segments 15 and 19 carry a faint tick so the 70% (warn) and 90% (high) lines stay readable.
const THRESHOLD_TICKS = new Set([14, 18]);

/** One quota window: label, 20-segment LED bar, percentage and reset countdown. */
export function LedMeter({ title, sub, window: w, now, indeterminate = false }: {
  title: string;
  sub?: string | null;
  window: RateWindow;
  now: number;
  /** Usage isn't trustworthy (e.g. limit unknown / usageKnown=false): show metadata, hatch the bar. */
  indeterminate?: boolean;
}) {
  const { lang, t } = useI18n();
  const used = Math.round(w.usedPercent);
  const lit = litSegments(w.usedPercent);
  const tone = indeterminate ? "muted" : usageTone(used);
  const fraction = extractFraction(w.resetDescription);
  const reset = formatReset(w.resetsAt, now, lang);
  const resetText = !reset ? "" : reset.soon ? t("row.resetSoon") : reset.days ? reset.text : `${t("row.resetPrefix")} ${reset.text}`;

  return (
    <div className={`meter tone-${tone}`}>
      <span className="meter-label">
        <span>{title}</span>
        {sub ? <small className="mono">{sub}</small> : null}
        {fraction ? <small className="mono">{fraction}</small> : null}
      </span>
      {indeterminate ? (
        <span className="bar-unknown" role="img" aria-label={`${title} · ${t("row.unknownUsage")}`}>
          {Array.from({ length: LED_SEGMENTS }, (_, i) => <i key={i} />)}
        </span>
      ) : (
        <span className="bar" role="meter" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={used}>
          {Array.from({ length: LED_SEGMENTS }, (_, i) => (
            <i key={i} className={i < lit ? "on" : THRESHOLD_TICKS.has(i) ? "tick" : undefined} />
          ))}
        </span>
      )}
      <span className="meter-pct mono">{indeterminate ? "--%" : `${used}%`}</span>
      <span className="meter-reset mono">{resetText}</span>
    </div>
  );
}
