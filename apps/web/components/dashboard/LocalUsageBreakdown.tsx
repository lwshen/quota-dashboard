"use client";

import { Fragment, useMemo, useState } from "react";
import { useI18n } from "@/client/i18n";
import { intlLocale } from "@/shared/i18n";
import {
  formatRate, TOKEN_FIELDS, tokensPerSecond,
  type LocalUsageColumn, type LocalUsagePoint,
} from "@/shared/local-usage";
import { summarizeUsage, usdFormatter, type Amount } from "@/shared/local-cost";

export { summarizeUsage };

export function LocalUsageBreakdown({ points, columns, pricesSyncedAt }: {
  points: LocalUsagePoint[]; columns: LocalUsageColumn[]; pricesSyncedAt: number | null;
}) {
  const { lang, t } = useI18n();
  const [daily, setDaily] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const { days, models, total } = useMemo(() => summarizeUsage(points, columns), [points, columns]);
  const locale = intlLocale(lang);
  const formatUsd = usdFormatter(locale);
  const counts = new Intl.NumberFormat(locale);
  function cells(row: Amount | null) {
    const tps = row ? tokensPerSecond(row.timedOutput, row.durationMs) : null;
    const partialUsd = !!row && row.hasUnpriced && row.hasPriced;
    const usdText = !row ? "—"
      : !row.hasUnpriced ? formatUsd(row.usd ?? 0)
        : row.hasPriced ? `≥ ${formatUsd(row.knownUsd)}`
          : t("lu.unpriced");
    return <>
      <td className={partialUsd ? "lu-usd-partial" : undefined} title={partialUsd ? t("lu.partialUsdNote") : undefined}>{usdText}</td>
      <td>{tps === null ? "—" : formatRate(tps, locale)}</td>
      {TOKEN_FIELDS.map(field => <td key={field}>{row ? counts.format(row[field]) : "—"}</td>)}
    </>;
  }
  function modelRows(items: Map<string, Amount>) {
    return Array.from(items).sort(([a], [b]) => a.localeCompare(b)).map(([model, amount]) => (
      <tr key={model}><th scope="row">{model}</th>{cells(amount)}</tr>
    ));
  }
  return (
    <section className="lu-breakdown" aria-labelledby="lu-breakdown-title">
      <header>
        <h3 id="lu-breakdown-title">{t("lu.breakdown")}</h3>
        <div className="chip-row" role="group" aria-labelledby="lu-breakdown-title">
          <button className="chip chip-info" type="button" aria-pressed={!daily} onClick={() => setDaily(false)}>{t("lu.byModel")}</button>
          <button className="chip chip-info" type="button" aria-pressed={daily} onClick={() => setDaily(true)}>{t("lu.byDay")}</button>
        </div>
      </header>
      <div className="lu-table-scroll" tabIndex={0} role="region" aria-labelledby="lu-breakdown-title">
        <table className="mono">
          <thead><tr><th scope="col">{t(daily ? "lu.dateModel" : "lu.model")}</th><th scope="col">{t("lu.estimatedUsd")}</th><th scope="col">{t("lu.tps")}</th>
            {TOKEN_FIELDS.map(field => <th key={field} scope="col">{t(`lu.metric.${field}`)}</th>)}</tr></thead>
          <tbody>{daily ? Array.from(days).reverse().map(([date, day]) => (
            <Fragment key={date}>
              <tr><th scope="row">{day.models.size > 0 ? (
                <button type="button" className="lu-day-toggle" aria-expanded={expanded === date}
                  onClick={() => setExpanded(expanded === date ? null : date)}>
                  {expanded === date ? "▾" : "▸"} {date}
                </button>
              ) : day.covered ? date : `${date} · ${t("lu.notCollected")}`}</th>{cells(day.covered ? day.total : null)}</tr>
              {expanded === date ? modelRows(day.models) : null}
            </Fragment>
          )) : modelRows(models)}</tbody>
          <tfoot><tr><th scope="row">{t("lu.sum")}</th>{cells(total)}</tr></tfoot>
        </table>
      </div>
      <small>
        {pricesSyncedAt == null ? t("lu.bundledPrices") : t("lu.pricesSynced", {
          time: new Date(pricesSyncedAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }),
        })}{" "}
        {t("lu.rateNote")}
        {models.has("codex-auto-review") && <> {t("lu.autoReviewRateNote")}</>}
      </small>
    </section>
  );
}
