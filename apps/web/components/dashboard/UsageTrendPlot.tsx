"use client";

import { useMemo, useState } from "react";
import { Area, AreaChart, Brush, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useI18n } from "@/client/i18n";
import { intlLocale } from "@/shared/i18n";
import { buildLocalUsageChart, compactTokens, MINUTE_MS, type LocalUsageTrend } from "@/shared/local-usage";

function modelColor(name: string) {
  let hash = 0;
  for (const character of name) hash = (Math.imul(31, hash) + character.charCodeAt(0)) >>> 0;
  return `light-dark(hsl(${hash % 360} 65% 36%), hsl(${hash % 360} 78% 74%))`;
}

export function UsageTrendPlot({ trend, bounds, now, byModel, grain, minute, select, drill }: {
  trend: LocalUsageTrend; bounds: number[]; now: number; byModel: boolean; grain: number;
  minute: number | null; select: (minute: number) => void; drill: (start: number, end: number) => void;
}) {
  const { lang, t } = useI18n();
  const locale = intlLocale(lang);
  const [hidden, setHidden] = useState<string[]>([]);
  const [window, setWindow] = useState({ startIndex: 0, endIndex: bounds.length - 2 });
  const chart = useMemo(() => buildLocalUsageChart(trend.points, bounds, "total", now, trend.lastImportedAt), [trend, bounds, now]);
  const models = useMemo(() => Array.from(new Set(trend.points.flatMap(p => p.models.map(m => m.model)))).sort(), [trend]);
  const rows = useMemo(() => chart.columns.map((column, index) => ({
    minute: column.minute, total: column.value,
    counts: new Map(trend.points[index]!.models.map(m => [m.model, m.total])),
  })), [chart, trend]);
  const selected = minute === null ? chart.peakIndex : chart.columns.findIndex(c => c.minute <= minute && c.end > minute);
  const index = Math.max(window.startIndex, Math.min(window.endIndex, selected));
  const current = chart.columns[index];
  const row = rows[index];
  const split = byModel && models.length > 0;
  const displayed = models.filter(model => !hidden.includes(model));
  const series = split ? displayed.map(name => ({ name, color: modelColor(name), value: (r: typeof rows[number]) => r.total === null ? null : r.counts.get(name) ?? 0 }))
    : [{ name: t("lu.sum"), color: "var(--info-ink)", value: (r: typeof rows[number]) => r.total }];
  const format = (minute: number, date = false) => new Date(minute * MINUTE_MS).toLocaleString(locale, {
    ...(date || grain === 1440 ? { month: "short", day: "numeric" } as const : {}),
    ...(grain < 1440 || date ? { hour: "2-digit", minute: "2-digit", hour12: false } as const : {}),
  });
  if (!chart.hasData || !current || !row) return <div className="dlg-state" role="status"><h3>{t("lu.emptyTitle")}</h3><p>{t("lu.emptyDesc")}</p></div>;
  const canDrill = current.value !== null && current.end - current.minute > 1 && grain !== 1;
  const when = `${format(current.minute, true)} – ${format(current.end)}`;
  return <>
    <div className="trend-plot" tabIndex={0} role="group" aria-label={t("lu.chartHelp")} onKeyDown={event => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter" && canDrill) drill(current.minute, current.end);
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const i = Math.min(window.endIndex, Math.max(window.startIndex, index + (event.key === "ArrowRight" ? 1 : -1)));
        select(rows[i]!.minute);
      }
    }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ left: 0, right: 14, top: 12, bottom: 4 }} accessibilityLayer={false}
          onMouseMove={state => { if (typeof state.activeLabel === "number") select(state.activeLabel); }}
          onClick={state => { if (typeof state.activeLabel === "number") select(state.activeLabel); }}>
          <CartesianGrid vertical={false} stroke="var(--border2)" />
          <XAxis dataKey="minute" tickFormatter={m => format(m)} minTickGap={24} tick={{ fill: "var(--dim)", fontSize: 11 }} />
          <YAxis width={48} tickFormatter={compactTokens} tick={{ fill: "var(--dim)", fontSize: 11 }} />
          <Tooltip content={() => null} cursor={false} />
          <ReferenceLine x={current.minute} stroke="var(--dim)" strokeDasharray="3 4" />
          {series.map(s => <Line key={s.name} name={s.name} dataKey={s.value} stroke={s.color} strokeWidth={2}
            dot={{ r: 2, fill: s.color }} activeDot={false} type="linear" isAnimationActive={false} />)}
          {rows.length > 1 && <Brush dataKey="minute" height={25} stroke="var(--dim)" fill="var(--group)" travellerWidth={7}
            tickFormatter={m => format(m)} startIndex={window.startIndex} endIndex={window.endIndex}
            onChange={next => { if (next.startIndex != null && next.endIndex != null) setWindow({ startIndex: next.startIndex, endIndex: next.endIndex }); }}>
            <AreaChart data={rows}><Area dataKey="total" stroke="var(--info)" fill="var(--info)" fillOpacity={0.16} isAnimationActive={false} /></AreaChart>
          </Brush>}
        </LineChart>
      </ResponsiveContainer>
    </div>
    {split && <div className="trend-legend">{models.map(name => <button key={name} aria-pressed={!hidden.includes(name)}
      onClick={() => setHidden(hidden.includes(name) ? hidden.filter(n => n !== name) : [...hidden, name])}>
      <i style={{ backgroundColor: modelColor(name) }} />{name}</button>)}</div>}
    <section className="trend-detail">
      <div><span className="trend-label">{t("trend.window")}</span><strong className="mono">{when}</strong>
        {current.partial && <small>{t("lu.partialNote")}</small>}</div>
      {row.total === null ? <p>{t(current.state === "future" ? "trend.future" : "lu.gapNote")}</p> :
        <dl>{series.map(s => <div key={s.name}><dt>{s.name}</dt><dd className="mono">{s.value(row)?.toLocaleString(locale)}</dd></div>)}</dl>}
      {canDrill && <button className="btn" onClick={() => drill(current.minute, current.end)}>{t("lu.openInterval", { when: format(current.minute) })} →</button>}
    </section>
  </>;
}
