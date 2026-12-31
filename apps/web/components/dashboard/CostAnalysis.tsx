"use client";

import { useEffect, useMemo } from "react";
import { useI18n } from "@/client/i18n";
import { intlLocale } from "@/shared/i18n";
import { buildLocalUsageChart, compactTokens, MINUTE_MS, type LocalUsageTrend } from "@/shared/local-usage";
import { costMetrics, summarizeUsage, usdFormatter, type Amount } from "@/shared/local-cost";
import { assignModelColors, trendAxisTop } from "@/shared/trend-window";

export function CostAnalysis({ trend, bounds, now, grain, byModel, minute, pinned, hover, move, pin, onShown, drill }: {
  trend: LocalUsageTrend; bounds: number[]; now: number; grain: number; byModel: boolean;
  minute: number | null; pinned: boolean; hover: (minute: number) => void; move: (minute: number) => void;
  pin: (minute: number) => void; onShown: (minute: number | null) => void; drill: (start: number, end: number) => void;
}) {
  const { t, lang } = useI18n();
  const locale = intlLocale(lang);
  const { columns, hasData } = useMemo(() =>
    buildLocalUsageChart(trend.points, bounds, "total", now, trend.lastImportedAt), [trend, bounds, now]);
  const { models, total, intervals, days } = useMemo(() => summarizeUsage(trend.points, columns), [trend, columns]);
  const ranked = useMemo(() => [...models].sort((a, b) => b[1].knownUsd - a[1].knownUsd), [models]);
  const colors = useMemo(() => assignModelColors(ranked.map(([name]) => name)), [ranked]);
  // `peak` and `active` stay -1 when nothing was collected; the empty state below covers that case.
  const peak = intervals.reduce((best, item, index) => columns[index]!.value !== null &&
    (best < 0 || item.knownUsd > intervals[best]!.knownUsd) ? index : best, -1);
  const index = minute === null ? -1 : columns.findIndex(c => minute >= c.minute && minute < c.end);
  const active = index < 0 ? peak : index;
  const shown = hasData ? columns[active]?.minute ?? null : null;
  useEffect(() => {
    onShown(shown);
    return () => onShown(null);
  }, [shown, onShown]);
  if (!hasData) return <div className="dlg-state" role="status"><h3>{t("lu.emptyTitle")}</h3><p>{t("lu.emptyDesc")}</p></div>;

  const usd = usdFormatter(locale);
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const pct = (value: number | null) => value === null ? "—" : percent.format(value);
  const money = (value: number | null) => value === null ? "—" : usd(value);
  const actual = (amount: Amount) => !amount.hasUnpriced ? usd(amount.knownUsd)
    : amount.hasPriced ? `≥ ${usd(amount.knownUsd)}` : t("lu.unpriced");
  const tone = (value: number | null) => !value ? "" : value < 0 ? "cost-loss" : "cost-gain";
  const stats = costMetrics(total);
  const coveredDays = [...days.values()].filter(day => day.covered).length;
  const top = trendAxisTop(intervals[peak]!.knownUsd, false);
  const current = columns[active]!;
  const selected = intervals[active]!;
  const detail = costMetrics(selected);
  const when = (value: number, full = false) => new Date(value * MINUTE_MS).toLocaleString(locale, {
    ...(full || grain === 1440 ? { month: "numeric", day: "numeric" } as const : {}),
    ...(grain < 1440 || full ? { hour: "2-digit", minute: "2-digit", hour12: false } as const : {}),
  });
  const unavailable = current.state === "future" ? t("trend.future") : current.state === "gap" ? t("lu.gapNote") : null;
  const canDrill = !unavailable && current.end - current.minute > 1;
  const tick = Math.ceil(columns.length / 7);
  const ticks = new Intl.NumberFormat(locale, { maximumSignificantDigits: 4, notation: "compact" });
  const sortedModels = ranked.filter(([, amount]) => amount.knownUsd > 0);
  const split = byModel && sortedModels.length > 0;
  const selectedCosts = new Map(trend.points[active]!.models.map(m => [m.model, m.usd ?? m.pricedUsd]));

  return <div className="cost-analysis">
    <div className="cost-kpis">
      <div><span>{t("cost.actual")}</span><strong className="mono">{actual(total)}</strong>
        <small>{t("cost.daily", { value: stats.usd === null ? "—" : usd(stats.usd / coveredDays) })}</small></div>
      <div><span>{t("cost.baseline")}</span><strong className="mono">{money(stats.withoutCache)}</strong>
        <small>{t("cost.baselineHint")}</small></div>
      <div><span>{t("cost.saved")}</span><strong className={`mono ${tone(stats.savings)}`}>{money(stats.savings)}</strong>
        <small>{t("cost.savingRate")} · {pct(stats.savingsRate)}</small></div>
      <div><span>{t("cost.hit")}</span><strong className="mono">{pct(stats.hitRate)}</strong>
        <small>{t("cost.read", { value: compactTokens(total.cacheRead) })}</small></div>
    </div>
    {total.hasUnpriced && <p className="cost-warning">{t("cost.partial")}</p>}
    {columns.some(c => c.state === "gap") && <p className="cost-warning">{t("cost.coverage")}</p>}

    <div className="cost-plot mono" role="group" aria-label={t("cost.chartHelp")}>
      {[0, 1, 2, 3, 4].map(i => <div key={i} className="cost-grid" aria-hidden="true" style={{ bottom: `${i * 25}%` }}>
        <span>${ticks.format(top * i / 4)}</span>
      </div>)}
      {columns.map((column, i) => {
        const amount = intervals[i]!;
        const missing = column.value === null;
        const label = column.state === "future" ? t("trend.future") : missing ? t("lu.lgGap") : actual(amount);
        const parts = split && !missing ? new Map(trend.points[i]!.models.map(m => [m.model, m.usd ?? m.pricedUsd])) : null;
        return <button type="button" key={column.minute} className={`cost-bar ${column.state}`}
          aria-label={`${when(column.minute, true)} · ${label}`} aria-pressed={active === i}
          tabIndex={i === active ? 0 : -1}
          onMouseEnter={() => hover(column.minute)} onClick={() => pin(column.minute)}
          onKeyDown={event => {
            if (event.key === "Enter" && canDrill) {
              event.preventDefault();
              drill(current.minute, current.end);
            } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
              event.preventDefault();
              const next = event.key === "ArrowRight" ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
              const target = columns[event.key === "ArrowRight" ? i + 1 : i - 1];
              if (target && next instanceof HTMLButtonElement) {
                move(target.minute);
                next.focus();
              }
            }
          }}>
          {!missing && amount.hasUnpriced && <span className="cost-unknown" aria-hidden="true">?</span>}
          {!missing && amount.knownUsd > 0 && <span className="cost-stack" style={{ height: `${100 * amount.knownUsd / top}%` }}>
            {parts && sortedModels.map(([name]) => {
              const value = parts.get(name);
              return value ? <i key={name} style={{ flexGrow: value / amount.knownUsd, background: colors.get(name) }} /> : null;
            })}
          </span>}
          {i % tick === 0 && <span className={`cost-tick ${(i / tick) % 2 ? "minor" : ""}`}>{when(column.minute)}</span>}
        </button>;
      })}
    </div>
    {split && <div className="cost-legend">{sortedModels.map(([name]) =>
      <span key={name}><i className="trend-swatch" style={{ background: colors.get(name) }} />{name}
        <b className="mono">{unavailable || (selectedCosts.has(name) && selectedCosts.get(name) == null)
          ? "—" : usd(selectedCosts.get(name) ?? 0)}</b>
      </span>)}</div>}
    <section className="trend-detail">
      <div><span className="trend-label">{t("trend.window")}</span>
        <strong className="mono">{when(current.minute, true)} – {when(current.end, true)}</strong>
        <small>{t(pinned ? "trend.pinned" : "trend.pinHint")}</small>
        {current.partial && <small>{t("lu.partialNote")}</small>}</div>
      {unavailable ? <p>{unavailable}</p> : <dl>
        <div><dt>{t("cost.actual")}</dt><dd className="mono">{actual(selected)}</dd></div>
        <div><dt>{t("cost.baseline")}</dt><dd className="mono">{money(detail.withoutCache)}</dd></div>
        <div><dt>{t("cost.saved")}</dt><dd className={`mono ${tone(detail.savings)}`}>{money(detail.savings)}</dd></div>
        <div><dt>{t("cost.hit")}</dt><dd className="mono">{pct(detail.hitRate)}</dd></div>
      </dl>}
      {canDrill && <button className="btn" onClick={() => drill(current.minute, current.end)}>
        {t("lu.openInterval", { when: when(current.minute) })} →</button>}
    </section>
    <h3>{t("cost.models")}</h3>
    <div className="lu-table-scroll" tabIndex={0} role="region" aria-label={t("cost.models")}>
      <table className="mono">
        <thead><tr>{(["lu.model", "cost.actual", "cost.share", "cost.baseline", "cost.saved", "cost.savingRate", "cost.hit", "lu.metric.cacheRead", "lu.metric.cacheWrite"] as const)
          .map(key => <th key={key} scope="col">{t(key)}</th>)}</tr></thead>
        <tbody>{ranked.map(([name, amount]) => {
          const info = costMetrics(amount);
          const share = info.usd !== null && total.knownUsd > 0 ? info.usd / total.knownUsd : null;
          return <tr key={name}>
            <th scope="row"><span className="cost-name"><i className="trend-swatch" style={{ background: colors.get(name) }} />{name}</span></th>
            <td data-label={t("cost.actual")}>{actual(amount)}</td>
            <td data-label={t("cost.share")}><div className="cost-share"><span><i style={{ width: `${100 * (share ?? 0)}%`, background: colors.get(name) }} /></span>{pct(share)}</div></td>
            <td data-label={t("cost.baseline")}>{money(info.withoutCache)}</td>
            <td data-label={t("cost.saved")} className={tone(info.savings)}>{money(info.savings)}</td>
            <td data-label={t("cost.savingRate")}>{pct(info.savingsRate)}</td>
            <td data-label={t("cost.hit")}>{pct(info.hitRate)}</td>
            <td data-label={t("lu.metric.cacheRead")} title={amount.cacheRead.toLocaleString(locale)}>{compactTokens(amount.cacheRead)}</td>
            <td data-label={t("lu.metric.cacheWrite")} title={amount.cacheWrite.toLocaleString(locale)}>{compactTokens(amount.cacheWrite)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <div className="cost-notes">
      <p>{t("cost.method")}</p>
      <p>{t("cost.pricing")} {models.has("codex-auto-review") && t("lu.autoReviewRateNote")} {trend.pricesSyncedAt == null
        ? t("lu.bundledPrices") : t("lu.pricesSynced", { time: new Date(trend.pricesSyncedAt).toLocaleString(locale) })}</p>
    </div>
  </div>;
}
