"use client";

import { Fragment, useMemo, useState } from "react";
import { useI18n } from "@/client/i18n";
import { intlLocale } from "@/shared/i18n";
import {
  emptyTokenCounts, formatRate, MINUTE_MS, TOKEN_FIELDS, tokensPerSecond,
  type LocalUsageColumn, type LocalUsagePoint, type ModelUsage,
} from "@/shared/local-usage";

type Amount = Omit<ModelUsage, "model"> & {
  knownUsd: number;
  hasPriced: boolean;
  hasUnpriced: boolean;
};

function emptyAmount(): Amount {
  return { ...emptyTokenCounts(), usd: 0, knownUsd: 0, hasPriced: false, hasUnpriced: false, durationMs: 0, timedOutput: 0 };
}

function addAmount(to: Amount, row: Omit<ModelUsage, "model">) {
  for (const field of TOKEN_FIELDS) to[field] += row[field];
  if (row.usd === null) {
    to.usd = null;
    to.hasUnpriced = true;
  } else {
    to.knownUsd += row.usd;
    if (row.total > 0 || row.usd > 0) to.hasPriced = true;
    if (to.usd !== null) to.usd += row.usd;
  }
  to.durationMs += row.durationMs;
  to.timedOutput += row.timedOutput;
}

function addModel(models: Map<string, Amount>, row: ModelUsage) {
  const amount = models.get(row.model) ?? emptyAmount();
  addAmount(amount, row);
  models.set(row.model, amount);
}

export function summarizeUsage(points: LocalUsagePoint[], columns: LocalUsageColumn[]) {
  const models = new Map<string, Amount>();
  const days = new Map<string, { models: Map<string, Amount>; total: Amount; covered: boolean }>();
  const total = emptyAmount();
  for (const [index, point] of points.entries()) {
    const column = columns[index]!;
    if (column.state === "future") continue;
    const date = new Date(point.minute * MINUTE_MS);
    const key = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
    const day = days.get(key) ?? { models: new Map<string, Amount>(), total: emptyAmount(), covered: false };
    day.covered ||= column.value !== null;
    for (const row of point.models) {
      addModel(models, row);
      addModel(day.models, row);
      addAmount(day.total, row);
      addAmount(total, row);
    }
    days.set(key, day);
  }
  return { days, models, total };
}

export function LocalUsageBreakdown({ points, columns, pricesSyncedAt }: {
  points: LocalUsagePoint[]; columns: LocalUsageColumn[]; pricesSyncedAt: number | null;
}) {
  const { lang, t } = useI18n();
  const [daily, setDaily] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const { days, models, total } = useMemo(() => summarizeUsage(points, columns), [points, columns]);
  const locale = intlLocale(lang);
  const currency = { style: "currency", currency: "USD" } as const;
  const money = new Intl.NumberFormat(locale, currency);
  const subCent = new Intl.NumberFormat(locale, { ...currency, maximumSignificantDigits: 2 });
  const formatUsd = (usd: number) => (usd > 0 && usd < 0.01 ? subCent : money).format(usd);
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
