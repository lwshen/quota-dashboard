"use client";

import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, Brush, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useI18n } from "@/client/i18n";
import { intlLocale } from "@/shared/i18n";
import { buildLocalUsageChart, compactTokens, formatRate, MINUTE_MS, tokensPerSecond, type LocalUsageTrend } from "@/shared/local-usage";
import { assignModelColors, trendAxisTop } from "@/shared/trend-window";

export function UsageTrendPlot({ trend, bounds, now, metric, byModel, grain, minute, pinned, hover, move, pin, onShown, drill }: {
  trend: LocalUsageTrend; bounds: number[]; now: number; metric: "tokens" | "tps"; byModel: boolean; grain: number;
  minute: number | null; pinned: boolean; hover: (minute: number) => void; move: (minute: number) => void;
  pin: (minute: number) => void; onShown: (minute: number | null) => void; drill: (start: number, end: number) => void;
}) {
  const { lang, t } = useI18n();
  const locale = intlLocale(lang);
  const isTps = metric === "tps";
  const [hidden, setHidden] = useState<string[]>([]);
  const [window, setWindow] = useState({ startIndex: 0, endIndex: bounds.length - 2 });
  const chart = useMemo(
    () => buildLocalUsageChart(trend.points, bounds, isTps ? "tps" : "total", now, trend.lastImportedAt),
    [trend, bounds, isTps, now],
  );
  const models = useMemo(() => Array.from(new Set(trend.points.flatMap(p => p.models.map(m => m.model)))).sort(), [trend]);
  const modelColors = useMemo(() => assignModelColors(models), [models]);
  const modelAvgTps = useMemo(() => {
    const sums = new Map<string, { timedOutput: number; durationMs: number }>();
    for (const [index, point] of trend.points.entries()) {
      if (chart.columns[index]?.state === "future") continue;
      for (const m of point.models) {
        const entry = sums.get(m.model) ?? { timedOutput: 0, durationMs: 0 };
        entry.timedOutput += m.timedOutput;
        entry.durationMs += m.durationMs;
        sums.set(m.model, entry);
      }
    }
    return new Map(Array.from(sums, ([name, s]) => [name, tokensPerSecond(s.timedOutput, s.durationMs)]));
  }, [trend, chart]);
  const rows = useMemo(() => chart.columns.map((column, index) => {
    const point = trend.points[index]!;
    const collected = column.state !== "future" && column.state !== "gap";
    return {
      minute: column.minute,
      total: isTps
        ? (collected ? tokensPerSecond(point.timedOutput ?? 0, point.durationMs ?? 0) : null)
        : column.value,
      counts: new Map(point.models.map(m => [
        m.model,
        isTps ? tokensPerSecond(m.timedOutput, m.durationMs) : m.total,
      ])),
    };
  }), [chart, trend, isTps]);
  let lastPast = chart.columns.length - 1;
  while (lastPast > 0 && chart.columns[lastPast]?.state === "future") lastPast--;
  const fallbackIndex = chart.peakIndex >= 0 ? chart.peakIndex : Math.max(0, lastPast);
  const selected = minute === null ? fallbackIndex : chart.columns.findIndex(c => c.minute <= minute && c.end > minute);
  const index = Math.max(window.startIndex, Math.min(window.endIndex, selected >= 0 ? selected : fallbackIndex));
  const current = chart.columns[index];
  const row = rows[index];
  const shown = chart.hasData ? current?.minute ?? null : null;
  useEffect(() => {
    onShown(shown);
    return () => onShown(null);
  }, [shown, onShown]);
  const split = byModel && models.length > 0;
  const displayed = models.filter(model => !hidden.includes(model));
  const allHidden = split && displayed.length === 0;
  const series = split ? displayed.map(name => ({
    name,
    color: modelColors.get(name) ?? "var(--info-ink)",
    value: (r: typeof rows[number]) => isTps
      ? (r.counts.get(name) ?? null)
      : (r.total === null ? null : r.counts.get(name) ?? 0),
  })) : [{ name: isTps ? t("trend.tps") : t("lu.sum"), color: "var(--info-ink)", value: (r: typeof rows[number]) => r.total }];
  // Compute Y-axis ceiling strictly from the currently visible series inside the brushed window.
  // Without an explicit domain, Recharts inherits the nested Brush AreaChart's `total` scale and leaves hidden-series ranges stale.
  const yAxisTop = useMemo(() => {
    let max = 0;
    const startIdx = Math.max(0, window.startIndex);
    const endIdx = Math.min(rows.length - 1, window.endIndex);
    for (let i = startIdx; i <= endIdx; i++) {
      const item = rows[i]!;
      for (const s of series) {
        const value = s.value(item);
        if (value !== null && value > max) max = value;
      }
    }
    return trendAxisTop(max, isTps);
  }, [rows, series, window.startIndex, window.endIndex, isTps]);
  function soloModel(name: string) {
    const others = models.filter(item => item !== name);
    const alreadySolo = hidden.length === others.length && !hidden.includes(name);
    setHidden(alreadySolo ? [] : others);
  }
  const format = (minute: number, date = false) => new Date(minute * MINUTE_MS).toLocaleString(locale, {
    ...(date || grain === 1440 ? { month: "short", day: "numeric" } as const : {}),
    ...(grain < 1440 || date ? { hour: "2-digit", minute: "2-digit", hour12: false } as const : {}),
  });
  const formatValue = (value: number | null) => value === null ? "—"
    : isTps ? `${formatRate(value, locale)} tok/s` : value.toLocaleString(locale);
  if (!chart.hasData || !current || !row) return <div className="dlg-state" role="status"><h3>{t("lu.emptyTitle")}</h3><p>{t("lu.emptyDesc")}</p></div>;
  const canDrill = current.value !== null && current.end - current.minute > 1 && grain !== 1;
  const when = `${format(current.minute, true)} – ${format(current.end)}`;
  return <>
    {allHidden ? (
      <div className="trend-plot trend-plot-empty" role="status">
        <p>{t("trend.allHidden")}</p>
        <button type="button" className="btn" onClick={() => setHidden([])}>{t("trend.showAll")}</button>
      </div>
    ) : (
      <div className="trend-plot" tabIndex={0} role="group" aria-label={t("lu.chartHelp")} onKeyDown={event => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" && canDrill) drill(current.minute, current.end);
        else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          const i = Math.min(window.endIndex, Math.max(window.startIndex, index + (event.key === "ArrowRight" ? 1 : -1)));
          move(rows[i]!.minute);
        }
      }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ left: 0, right: 14, top: 12, bottom: 4 }} accessibilityLayer={false}
            onMouseMove={state => { if (typeof state.activeLabel === "number") hover(state.activeLabel); }}
            onClick={state => { if (typeof state.activeLabel === "number") pin(state.activeLabel); }}>
            <CartesianGrid vertical={false} stroke="var(--border2)" />
            <XAxis dataKey="minute" tickFormatter={m => format(m)} minTickGap={24} tick={{ fill: "var(--dim)", fontSize: 11 }} />
            <YAxis width={48} domain={[0, yAxisTop]} ticks={[0, yAxisTop * 0.25, yAxisTop * 0.5, yAxisTop * 0.75, yAxisTop]}
              allowDataOverflow allowDecimals={isTps} tickFormatter={compactTokens} tick={{ fill: "var(--dim)", fontSize: 11 }} />
            <Tooltip content={() => null} cursor={false} />
            <ReferenceLine x={current.minute} stroke={pinned ? "var(--info)" : "var(--dim)"} strokeDasharray={pinned ? undefined : "3 4"} />
            {series.map(s => <Line key={s.name} name={s.name} dataKey={s.value} stroke={s.color} strokeWidth={2}
              dot={{ r: isTps ? 3 : 2, fill: s.color }} activeDot={false} type="linear" isAnimationActive={false} />)}
            {rows.length > 1 && <Brush dataKey="minute" height={25} stroke="var(--dim)" fill="var(--group)" travellerWidth={7}
              tickFormatter={m => format(m)} startIndex={window.startIndex} endIndex={window.endIndex}
              onChange={next => { if (next.startIndex != null && next.endIndex != null) setWindow({ startIndex: next.startIndex, endIndex: next.endIndex }); }}>
              <AreaChart data={rows}><YAxis yAxisId="brush" hide domain={[0, "dataMax"]} /><Area yAxisId="brush" dataKey="total" stroke="var(--info)" fill="var(--info)" fillOpacity={0.16} isAnimationActive={false} /></AreaChart>
            </Brush>}
          </LineChart>
        </ResponsiveContainer>
      </div>
    )}
    {split && <div className="trend-legend">{models.map(name => {
      const avg = isTps ? modelAvgTps.get(name) ?? null : null;
      return <button key={name} type="button" aria-pressed={!hidden.includes(name)} title={t("trend.legendHint")}
        onClick={event => {
          if (event.altKey) soloModel(name);
          else setHidden(hidden.includes(name) ? hidden.filter(n => n !== name) : [...hidden, name]);
        }}
        onDoubleClick={() => soloModel(name)}>
        <i style={{ backgroundColor: modelColors.get(name) }} />{name}
        {avg !== null && <span className="trend-legend-rate mono">{formatRate(avg, locale)} tok/s</span>}
      </button>;
    })}
    {hidden.length > 0 && <button type="button" className="trend-legend-reset mono" onClick={() => setHidden([])}>{t("trend.showAll")}</button>}
    </div>}
    <section className="trend-detail">
      <div><span className="trend-label">{t("trend.window")}</span><strong className="mono">{when}</strong>
        <small>{t(pinned ? "trend.pinned" : "trend.pinHint")}</small>
        {current.partial && <small>{t("lu.partialNote")}</small>}
        {isTps && !split && chart.averageTps !== null && <small className="mono">{t("trend.rangeAvg")}: {formatRate(chart.averageTps, locale)} tok/s</small>}
      </div>
      {allHidden ? <p>{t("trend.allHidden")}</p>
        : row.total === null ? <p>{t(current.state === "future" ? "trend.future" : current.state === "gap" ? "lu.gapNote" : "trend.noSpeed")}</p>
          : <dl>{series.map(s => <div key={s.name}><dt>{split && <i className="trend-swatch" style={{ backgroundColor: s.color }} aria-hidden="true" />}{s.name}</dt><dd className="mono">{formatValue(s.value(row))}</dd></div>)}</dl>}
      {canDrill && <button type="button" className="btn" onClick={() => drill(current.minute, current.end)}>{t("lu.openInterval", { when: format(current.minute) })} →</button>}
    </section>
  </>;
}
