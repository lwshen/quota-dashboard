"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/client/i18n";
import { BrandMark } from "@/components/layout/BrandMark";
import { LangSwitch } from "@/components/layout/LangSwitch";
import { UsageTrendPlot } from "@/components/dashboard/UsageTrendPlot";
import { isLocalUsageTool, LOCAL_USAGE_TOOLS, MINUTE_MS, usageGrain, type LocalUsageRange, type LocalUsageTrend } from "@/shared/local-usage";
import { fitInterval, INTERVALS, readRange, trendBounds, validWindow, type Interval } from "@/shared/trend-window";
import { intlLocale, type MessageKey } from "@/shared/i18n";
import "./trend.css";

type View = { range: LocalUsageRange; interval: Interval; minute: number | null };

function inputDate(minute: number) {
  const date = new Date(minute * MINUTE_MS);
  return new Date(date.getTime() - date.getTimezoneOffset() * MINUTE_MS).toISOString().slice(0, 16);
}

export default function UsageTrendPage() {
  const params = useSearchParams();
  const { t, lang } = useI18n();
  const locale = intlLocale(lang);
  const [view, setView] = useState<View>(() => ({ range: readRange(params), interval: 0, minute: null }));
  const [parents, setParents] = useState<View[]>([]);
  const [source, setSource] = useState(params.get("source") ?? "");
  const [tool, setTool] = useState(isLocalUsageTool(params.get("tool")) ? params.get("tool")! : "");
  const [model, setModel] = useState(params.get("model") ?? "");
  const [metric, setMetric] = useState<"tokens" | "tps">("tokens");
  const [byModel, setByModel] = useState(true);
  const [dates, setDates] = useState<{ start: string; end: string } | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<MessageKey | null>(null);
  const [result, setResult] = useState<{ query: string; trend: LocalUsageTrend } | null>(null);
  useEffect(() => {
    setNow(new Date());
  }, [attempt, view.range]);
  const { range, interval } = view;
  const bounds = useMemo(() => now ? trendBounds(range, interval, now) : [], [range, interval, now]);
  const start = bounds[0] ?? 0;
  const end = bounds.at(-1) ?? 0;
  const query = bounds.length ? String(new URLSearchParams({ bounds: bounds.join(","), source, tool, model })) : "";
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    setError(null);
    async function load() {
      try {
        const res = await fetch(`/api/local-usage?${query}`, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        if (res.status === 401) { setResult(null); setError("lu.errorExpired"); return; }
        if (!res.ok) throw new Error(String(res.status));
        const trend: LocalUsageTrend = await res.json();
        if (!controller.signal.aborted) setResult({ query, trend });
      } catch {
        if (!controller.signal.aborted) setError("lu.errorLoad");
      }
    }
    void load();
    return () => controller.abort();
  }, [query, attempt]);
  const trend = result?.query === query ? result.trend : undefined;
  function chooseRange(next: LocalUsageRange) {
    setParents([]);
    setDates(null);
    setView({ range: next, interval: 0, minute: null });
  }
  function zoom(next: LocalUsageRange, grain: Interval, anchor: number) {
    setParents([...parents, { ...view, minute: anchor }]);
    setView({ range: next, interval: grain, minute: anchor });
  }
  function chooseInterval(grain: Interval) {
    if (!now) return;
    const anchor = Math.min(end - 1, Math.max(start, view.minute ?? Math.floor(now.getTime() / MINUTE_MS)));
    const window = fitInterval(trendBounds(range, grain, now), anchor);
    if (window) zoom(window, grain, anchor);
    else setView({ ...view, interval: grain });
  }
  function grainLabel(value: Interval) {
    if (value === 0) return t("trend.auto");
    if (value === 1440) return t("trend.day");
    if (value === 60) return t("trend.hour");
    return t("trend.mins", { n: String(value) });
  }
  const autoGrain = usageGrain(range, end - start);
  const actual = interval || ({ day: 1440, hour: 60, minute: 1 } as const)[autoGrain];
  const from = Date.parse(dates?.start ?? "") / MINUTE_MS;
  const to = Date.parse(dates?.end ?? "") / MINUTE_MS;
  function formatDate(minute: number) {
    return new Date(minute * MINUTE_MS).toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  }
  return <>
    <header className="hdr"><div className="hdr-brand"><BrandMark /><span className="hdr-title mono">QUOTA // TELEMETRY</span></div><LangSwitch /></header>
    <main className="trend-page">
      <a href="/" className="trend-back">← {t("trend.back")}</a>
      <div className="trend-heading"><h1>{t("trend.title")}</h1>
        <div className="chip-row">{(["today", "7d", "30d", "mtd"] as const).map(key =>
          <button key={key} className="chip mono" aria-pressed={!dates && range === key} onClick={() => chooseRange(key)}>{t(key === "today" ? "trend.today" : `lu.range.${key}`)}</button>)}
          <button className="chip mono" disabled={!now} aria-pressed={!!dates || typeof range === "object"} onClick={() => setDates(dates ? null : { start: inputDate(start), end: inputDate(end) })}>{t("lu.range.custom")}</button>
        </div>
      </div>
      {dates && <form className="trend-dates" onSubmit={e => { e.preventDefault(); if (validWindow(from, to)) chooseRange({ start: from, end: to }); }}>
        <label>{t("lu.start")} <input type="datetime-local" value={dates.start} onChange={e => setDates({ ...dates, start: e.target.value })} /></label>
        <label>{t("lu.end")} <input type="datetime-local" value={dates.end} onChange={e => setDates({ ...dates, end: e.target.value })} /></label>
        <button className="btn" disabled={!validWindow(from, to)}>{t("lu.apply")}</button>
        {!validWindow(from, to) && <span role="status">{t("lu.rangeError")}</span>}
      </form>}
      <section className="trend-panel">
        <div className="trend-heading"><div><h2>{t(metric === "tps" ? "trend.tps" : "trend.tokens")}</h2>
          {now && <p className="mono">{formatDate(start)} – {formatDate(end)} · {t("trend.local")} · {grainLabel(actual)}</p>}</div>
          <div className="trend-modes">
            <div className="chip-row" role="group" aria-label={t("trend.metric")}>
              {(["tokens", "tps"] as const).map(item => <button className="chip mono" key={item} aria-pressed={item === metric} onClick={() => setMetric(item)}>{t(item === "tps" ? "trend.tps" : "trend.tokens")}</button>)}
            </div>
            <div className="chip-row">{[false, true].map(mode => <button className="chip mono" key={String(mode)} aria-pressed={mode === byModel} onClick={() => setByModel(mode)}>{t(mode ? "lu.byModel" : "lu.sum")}</button>)}</div>
          </div>
        </div>
        <div className="trend-controls"><div><div className="trend-label">{t("trend.interval")}</div>
          <div className="chip-row trend-grains">{INTERVALS.map(value => <button className="chip mono" key={value} aria-pressed={interval === value} onClick={() => chooseInterval(value)}>{grainLabel(value)}</button>)}</div>
          <select className="trend-grain-select" aria-label={t("trend.interval")} value={interval} onChange={e => chooseInterval(Number(e.target.value) as Interval)}>{INTERVALS.map(value => <option key={value} value={value}>{grainLabel(value)}</option>)}</select>
        </div>
        <div className="trend-filters"><label>{t("lu.device")}<select value={source} onChange={e => { setSource(e.target.value); setTool(""); setModel(""); }}>
          <option value="">{t("lu.allDevices", { count: result?.trend.sources.length ?? 0 })}</option>
          {Array.from(new Set([source, ...(result?.trend.sources ?? [])])).filter(Boolean).map(s => <option key={s}>{s}</option>)}</select></label>
          <label>{t("lu.tool")}<select value={tool} onChange={e => { setTool(e.target.value); setModel(""); }}><option value="">{t("lu.allTools")}</option>
          {Object.entries(LOCAL_USAGE_TOOLS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label></div></div>
        {model && <button className="btn" onClick={() => setModel("")}>{model} × {t("trend.clear")}</button>}
        {parents.length > 0 && <button className="btn" onClick={() => {setView(parents.at(-1)!); setParents(parents.slice(0, -1));}}>{t("lu.previous")}</button>}
        {error ? <div className="dlg-state" role="alert">{t(error)} {error === "lu.errorExpired" ? <a href="/login">{t("lu.signIn")}</a> : <button className="btn" onClick={() => setAttempt(attempt + 1)}>{t("lu.retry")}</button>}</div>
          : trend && now ? <UsageTrendPlot key={query} trend={trend} bounds={bounds} now={now.getTime()} metric={metric} byModel={byModel} grain={actual}
              minute={view.minute} select={minute => setView(prev => prev.minute === minute ? prev : { ...prev, minute })}
              drill={(start, end) => zoom({ start, end }, end - start > 60 ? 60 : 1, start)} />
          : <div className="dlg-state" role="status">{t("lu.loading")}</div>}
        {trend && <footer className="trend-footer mono">{t("lu.captionSync", { time: trend.lastImportedAt ? new Date(trend.lastImportedAt).toLocaleString(locale) : "—" })}</footer>}
      </section>
    </main></>;
}
