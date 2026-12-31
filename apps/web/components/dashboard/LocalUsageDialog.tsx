"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useModalDialog } from "@/client/hooks";
import { useI18n } from "@/client/i18n";
import { trendUrl } from "@/shared/trend-window";
import { LocalUsageBreakdown } from "./LocalUsageBreakdown";
import { LangSwitch } from "@/components/layout/LangSwitch";
import { intlLocale, type MessageKey } from "@/shared/i18n";
import {
  buildLocalUsageBounds, buildLocalUsageChart, compactTokens, formatRate, LOCAL_USAGE_IMPORT_LIMIT, LOCAL_USAGE_TOOLS, MAX_RANGE_MINUTES, MINUTE_MS, usageGrain,
  type LocalUsageColumn, type LocalUsageMetric, type LocalUsageRange, type LocalUsagePreset, type LocalUsageTool, type LocalUsageTrend,
} from "@/shared/local-usage";

const RANGES: LocalUsagePreset[] = ["today", "7d", "30d", "mtd"];
const METRICS: { id: LocalUsageMetric; label: string }[] = [
  { id: "total", label: "TOTAL" }, { id: "input", label: "INPUT" }, { id: "output", label: "OUTPUT" },
  { id: "cacheWrite", label: "CACHE_W" }, { id: "cacheRead", label: "CACHE_R" }, { id: "tps", label: "TOK/S" },
];
const REFRESH_MS = 30_000;

type Feedback = { key: MessageKey; vars?: Record<string, string>; error?: boolean };
type LoadError = "lu.errorLoad" | "lu.errorExpired";

const pad = (value: number) => String(value).padStart(2, "0");
const dateKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const clock = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

function localDateTime(minute: number) {
  const date = new Date(minute * MINUTE_MS);
  return `${dateKey(date)}T${clock(date)}`;
}

/** "UTC+8", "UTC-3:30": the browser offset the buckets are cut in. */
function utcOffset(date: Date): string {
  const minutes = -date.getTimezoneOffset();
  const abs = Math.abs(minutes);
  return `UTC${minutes < 0 ? "-" : "+"}${Math.floor(abs / 60)}${abs % 60 ? `:${pad(abs % 60)}` : ""}`;
}

/** Map the import endpoint's status (its error text is Chinese-only) to a localized message. */
function importErrorKey(status: number, error: unknown): MessageKey {
  if (status === 413) return "lu.importTooLarge";
  if (status === 400) return typeof error === "string" && error.includes("JSON") ? "lu.importBadJson" : "lu.importBadFormat";
  return "lu.importFailed";
}

export function LocalUsageDialog({ onClose, onSignIn }: { onClose: () => void; onSignIn?: () => void }) {
  const { lang, t } = useI18n();
  const locale = intlLocale(lang);
  const dialog = useModalDialog();
  const fileInput = useRef<HTMLInputElement>(null);
  const touchStart = useRef<number | null>(null);
  const scrubbed = useRef(false);
  const plotRef = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<LocalUsageRange>("today");
  const [parents, setParents] = useState<LocalUsageRange[]>([]);
  const [editingDates, setEditingDates] = useState(false);
  const [draftStart, setDraftStart] = useState("");
  const [draftEnd, setDraftEnd] = useState("");
  const startMinute = new Date(draftStart).getTime() / MINUTE_MS;
  const endMinute = new Date(draftEnd).getTime() / MINUTE_MS;
  const validDates = Number.isSafeInteger(startMinute) && startMinute >= 0 && Number.isSafeInteger(endMinute)
    && endMinute > startMinute && endMinute - startMinute <= MAX_RANGE_MINUTES;
  const [metric, setMetric] = useState<LocalUsageMetric>("total");
  const [source, setSource] = useState("");
  const [tool, setTool] = useState<LocalUsageTool | "">("");
  const [model, setModel] = useState("");
  // The range travels with the data, so labels never mix a new range with the previous response.
  const [data, setData] = useState<{ trend: LocalUsageTrend; range: LocalUsageRange; source: string; tool: string; bounds: number[]; now: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  const [reload, setReload] = useState(0);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [origin, setOrigin] = useState("https://<dashboard>");

  useEffect(() => setOrigin(window.location.origin), []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    setLoading(true);
    setLoadError(null);
    async function load(initial: boolean) {
      const now = new Date();
      const bounds = buildLocalUsageBounds(range, now);
      const params = new URLSearchParams({ bounds: bounds.join(",") });
      if (source) params.set("source", source);
      if (tool) params.set("tool", tool);
      if (model) params.set("model", model);
      try {
        const response = await fetch(`/api/local-usage?${params}`, { cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          // An expired session never recovers by polling, so stop here.
          setData(null);
          setLoadError("lu.errorExpired");
          setLoading(false);
          return;
        }
        if (!response.ok) throw new Error(String(response.status));
        const trend: LocalUsageTrend = await response.json();
        if (controller.signal.aborted) return;
        setData({ trend, range, source, tool, bounds, now: now.getTime() });
        setLoadError(null);
      } catch {
        // Background refreshes keep the last chart; only the first load shows the error state.
        if (initial && !controller.signal.aborted) setLoadError("lu.errorLoad");
      }
      if (!controller.signal.aborted) {
        setLoading(false);
        timer = window.setTimeout(() => void load(false), REFRESH_MS);
      }
    }
    void load(true);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [range, source, tool, model, reload]);

  // A new range or filter starts again from the peak.
  useEffect(() => setCursor(null), [range, source, tool, model, metric]);

  async function importReport(file: File) {
    if (file.size > LOCAL_USAGE_IMPORT_LIMIT) {
      setFeedback({ key: "lu.importTooLarge", error: true });
      return;
    }
    setImporting(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/local-usage", { method: "POST", headers: { "Content-Type": "application/json" }, body: file });
      const result = await response.json().catch(() => null);
      if (response.status === 401) {
        setData(null);
        setLoadError("lu.errorExpired");
        return;
      }
      if (!response.ok) {
        setFeedback({ key: importErrorKey(response.status, result?.error), error: true });
        return;
      }
      setFeedback({ key: result.updated ? "lu.imported" : "lu.importUnchanged", vars: { source: result.source } });
      setSource(result.source);
      setTool("");
      setModel("");
      setReload((current) => current + 1);
    } catch {
      setFeedback({ key: "lu.importFailed", error: true });
    } finally {
      setImporting(false);
    }
  }

  const trend = data?.trend;
  const firstRun = !loadError && trend !== undefined && trend.sources.length === 0;
  const chart = useMemo(() => data
    ? buildLocalUsageChart(data.trend.points, data.bounds, metric, data.now, data.trend.lastImportedAt)
    : null, [data, metric]);
  const columns = chart?.columns ?? [];
  const selectable = (index: number) => columns[index] !== undefined && columns[index].state !== "future";
  let lastPast = columns.length - 1;
  while (lastPast >= 0 && columns[lastPast]!.state === "future") lastPast--;
  const cursorIndex = cursor !== null && selectable(cursor) ? cursor : chart && chart.peakIndex >= 0 ? chart.peakIndex : lastPast;
  const current = columns[cursorIndex];
  const shownRange = data?.range ?? range;
  const rangeKey = typeof shownRange === "string" ? shownRange : "custom";
  const unit = usageGrain(shownRange, data ? data.bounds.at(-1)! - data.bounds[0]! : 0);
  const hourly = unit !== "day";
  const grain = t(unit === "minute" ? "lu.minute" : hourly ? "lu.hourly" : "lu.daily");
  const tickEvery = Math.max(1, Math.ceil(columns.length / 8));
  function choose(next: LocalUsageRange) {
    setRange(next);
    setEditingDates(false);
    setParents([]);
  }
  function toggleDates() {
    if (editingDates) {
      setEditingDates(false);
      return;
    }
    const bounds = buildLocalUsageBounds(range, new Date());
    setDraftStart(localDateTime(bounds[0]!));
    setDraftEnd(localDateTime(bounds.at(-1)!));
    setEditingDates(true);
  }
  function canOpen(column: LocalUsageColumn) {
    return !loading && column.value !== null && data?.range === range
      && (data.bounds[0] !== column.minute || data.bounds.at(-1) !== column.end);
  }
  function openColumn(column: LocalUsageColumn) {
    if (!canOpen(column)) return;
    setParents(previous => [...previous, range]);
    setEditingDates(false);
    setRange({ start: column.minute, end: column.end });
  }

  const isTps = metric === "tps";
  const metricName = t(`lu.metric.${metric}`);
  const formatNumber = (value: number) => value.toLocaleString(locale);
  const formatTps = (value: number) => `${formatRate(value, locale)} tok/s`;

  const when = (column: LocalUsageColumn, withDate: boolean) => {
    const start = new Date(column.minute * MINUTE_MS);
    if (!hourly) return dateKey(start);
    const span = `${clock(start)}–${clock(new Date(column.end * MINUTE_MS))}`;
    return withDate ? `${dateKey(start)} ${span}` : span;
  };
  const tick = (column: LocalUsageColumn) => {
    const start = new Date(column.minute * MINUTE_MS);
    if (unit === "minute") return pad(start.getMinutes());
    return hourly ? pad(start.getHours()) : `${start.getMonth() + 1}/${start.getDate()}`;
  };
  const barLabel = (column: LocalUsageColumn) => column.state === "gap"
    ? t("lu.barGap", { when: when(column, true) })
    : isTps
      ? `${when(column, true)} · ${column.state === "value" ? formatTps(column.value!) : "—"}${column.partial ? t("lu.barPartial") : ""}`
      : `${when(column, true)} · ${formatNumber(column.value ?? 0)} token${column.partial ? t("lu.barPartial") : ""}`;

  function focusColumn(index: number) {
    setCursor(index);
    plotRef.current?.querySelector<HTMLButtonElement>(`[data-index="${index}"]`)?.focus();
  }

  function onPlotKey(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    let next: number | undefined;
    if (step) {
      let index = cursorIndex + step;
      while (index >= 0 && index < columns.length && !selectable(index)) index += step;
      next = index;
    } else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = lastPast;
    if (next === undefined) return;
    event.preventDefault();
    if (selectable(next)) focusColumn(next);
  }

  // Bars are a few pixels wide on phones, so a touch drag scrubs across the plot instead of
  // requiring a hit on one bar.
  function onPlotPointer(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.type === "pointermove") return;
    if (event.type === "pointerdown") {
      touchStart.current = event.pointerType === "touch" ? event.clientX : null;
      scrubbed.current = false;
    } else if (touchStart.current !== null && Math.abs(touchStart.current - event.clientX) > 6) {
      scrubbed.current = true;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const index = Math.min(columns.length - 1, Math.max(0, Math.floor(((event.clientX - rect.left) / rect.width) * columns.length)));
    if (selectable(index) && index !== cursor) setCursor(index);
  }

  const lastImported = trend?.lastImportedAt != null ? new Date(trend.lastImportedAt) : null;
  const lastSyncShort = lastImported
    ? dateKey(lastImported) === dateKey(new Date(data!.now)) ? clock(lastImported) : `${lastImported.getMonth() + 1}/${lastImported.getDate()} ${clock(lastImported)}`
    : "—";
  const deviceName = t("lu.deviceName");
  const autoCommand = `export LOCAL_USAGE_UPLOAD_TOKEN=<token>\nexport LOCAL_USAGE_DASHBOARD_URL=${origin}\nnode scripts/export-local-usage.mjs "${deviceName}" --watch`;
  const manualCommand = `node scripts/export-local-usage.mjs "${deviceName}" > local-usage.json`;
  // A new range or filter keeps the previous chart on screen, so mark it as outdated until the response lands.
  const updating = loading && data !== null;
  // Until then the option lists still belong to the previous device or tool and must not be picked from.
  const toolsStale = updating && data.source !== source;
  const modelsStale = toolsStale || (updating && data.tool !== tool);
  // Keep an active filter listed even when the response no longer offers it; otherwise the select would show "all".
  const withActive = <T extends string>(items: T[], active: T | "") => active && !items.includes(active) ? [active, ...items] : items;
  const showFilters = !firstRun && loadError !== "lu.errorExpired" && trend !== undefined;

  let body;
  if (loadError) {
    const expired = loadError === "lu.errorExpired";
    body = (
      <div className="dlg-state" role="alert">
        <span className="state-tag danger mono">{expired ? "ERR_SESSION_EXPIRED" : "ERR_LOCAL_USAGE_FETCH"}</span>
        <p className="state-title danger">{t(loadError)}</p>
        {expired
          ? onSignIn ? <button type="button" className="btn btn-lg btn-accent mono" onClick={onSignIn}>{t("lu.signIn")}</button> : null
          : <button type="button" className="btn btn-lg mono" onClick={() => setReload((n) => n + 1)}>{t("lu.retry")}</button>}
      </div>
    );
  } else if (!data) {
    body = <div className="dlg-state" role="status"><span className="state-tag tone-info mono">LOADING</span><p>{t("lu.loading")}</p></div>;
  } else if (firstRun) {
    body = (
      <div className="lu-first">
        <div className="lu-first-head">
          <span className="state-tag mono">NO_LOCAL_USAGE_YET</span>
          <h3>{t("lu.frTitle")}</h3>
          <p>{t("lu.frDesc")}</p>
        </div>
        <div className="lu-first-grid">
          <section className="lu-card lu-card-accent">
            <div className="lu-card-head">
              <h4 className="mono">{t("lu.autoTitle")}</h4>
              <span className="lu-badge mono">{t("lu.recommended")}</span>
            </div>
            <ol className="lu-steps">
              <li><span className="mono">01</span><span>{t("lu.autoStep1")}</span></li>
              <li>
                <span className="mono">02</span>
                <div><span>{t("lu.autoStep2")}</span><code className="lu-cmd lu-cmd-accent mono">{autoCommand}</code></div>
              </li>
              <li><span className="mono">03</span><span>{t("lu.autoStep3")}</span></li>
            </ol>
          </section>
          <section className="lu-card">
            <div className="lu-card-head">
              <h4 className="mono">{t("lu.manualTitle")}</h4>
              <span className="lu-limit mono">≤ 16 MB</span>
            </div>
            <div className="lu-card-body">
              <span>{t("lu.manualDesc")}</span>
              <code className="lu-cmd mono">{manualCommand}</code>
              <button type="button" className="btn btn-lg mono" disabled={importing} onClick={() => fileInput.current?.click()}>
                {importing ? t("lu.importing") : t("lu.pickFile")}
              </button>
            </div>
          </section>
        </div>
        <p className="lu-privacy mono">{t("lu.privacy")}</p>
      </div>
    );
  } else if (!chart?.hasData) {
    body = (
      <div className="dlg-state" role="status">
        <span className="state-tag mono">NO_USAGE_IN_RANGE</span>
        <p className="state-title">{t("lu.emptyTitle")}</p>
        <p>{t("lu.emptyDesc")}</p>
      </div>
    );
  } else {
    const peak = chart.peakIndex >= 0 ? columns[chart.peakIndex] : undefined;
    const top = chart.axisTop;
    const note = !current ? null
      : current.state === "gap" ? { text: t("lu.gapNote"), tone: "dim" }
      : current.partial ? { text: t(current.current ? "lu.inProgressNote" : "lu.partialNote"), tone: "info" }
      : cursorIndex === chart.peakIndex ? { text: t("lu.peakNote"), tone: "warn" }
      : null;
    body = (
      <>
        <dl className="history-stats lu-stats">
          <div>
            <dt className="mono">{t(isTps ? "lu.kAvgTps" : "lu.kTotal")}</dt>
            <dd className="mono" title={isTps ? (chart.averageTps !== null ? formatTps(chart.averageTps) : undefined) : `${formatNumber(chart.total)} token`}>
              {isTps ? (chart.averageTps !== null ? formatTps(chart.averageTps) : "—") : compactTokens(chart.total)}
            </dd>
          </div>
          <div>
            <dt className="mono">{t(isTps ? "lu.kPeakTps" : unit === "minute" ? "lu.kPeakMinute" : hourly ? "lu.kPeakHour" : "lu.kPeakDay")}</dt>
            <dd className="mono tone-warn" title={peak ? (isTps ? formatTps(peak.value ?? 0) : `${formatNumber(peak.value ?? 0)} token`) : undefined}>
              {peak ? (isTps ? formatTps(peak.value ?? 0) : compactTokens(peak.value ?? 0)) : "—"}
            </dd>
          </div>
          <div><dt className="mono">{t("lu.kPeakAt")}</dt><dd className="mono tone-warn">{peak ? hourly ? when(peak, false).slice(0, 5) : tick(peak) : "—"}</dd></div>
          <div>
            <dt className="mono">{t("lu.kLast")}</dt>
            <dd className="mono" title={lastImported ? lastImported.toLocaleString(locale, { hour12: false }) : undefined}>{lastSyncShort}</dd>
          </div>
        </dl>

        <div className="history-main lu-main">
          {current ? (
            <div className="history-cursor lu-cursor mono" aria-live="polite">
              <span>CURSOR :: <b>{when(current, true)}</b> · <strong data-tone={current.state === "gap" ? "dim" : cursorIndex === chart.peakIndex ? "warn" : "info"}>
                {current.state === "gap"
                  ? t("lu.notCollected")
                  : isTps
                    ? (current.state === "value" ? formatTps(current.value!) : "—")
                    : `${formatNumber(current.value ?? 0)} token`}
              </strong></span>
              {note ? <span className={`tone-${note.tone}`}>{note.text}</span> : null}
            </div>
          ) : null}

          <div className="lu-chart">
            <div className="lu-plot-row">
              <div className="lu-yaxis mono" aria-hidden="true">
                {[1, 0.75, 0.5, 0.25].map((share) => <span key={share}>{compactTokens(top * share)}</span>)}
                <span>0</span>
              </div>
              <div className="lu-plot">
                {[0, 25, 50, 75].map((offset) => <div key={offset} className="lu-grid" style={{ top: `${offset}%` }} aria-hidden="true" />)}
                <div className="lu-grid lu-grid-base" aria-hidden="true" />
                <div ref={plotRef} className="lu-bars" data-range={rangeKey} data-grain={unit} role="group"
                  aria-label={t("lu.chartLabel", { metric: metricName, grain })} aria-description={t("lu.chartHelp")}
                  onKeyDown={onPlotKey} onPointerDown={onPlotPointer} onPointerMove={onPlotPointer}>
                  {columns.map((column, index) => {
                    const height = column.state === "value" ? `${Math.max(1.5, (column.value! / top) * 100).toFixed(2)}%` : undefined;
                    const className = `lu-col lu-col-${column.state}${index === chart.peakIndex ? " is-peak" : ""}${column.partial ? " is-partial" : ""}${index === cursorIndex ? " is-on" : ""}`;
                    if (column.state === "future") return <span key={column.minute} className={className} aria-hidden="true" />;
                    return (
                      <button key={column.minute} type="button" className={className} data-index={index}
                        tabIndex={index === cursorIndex ? 0 : -1} aria-disabled={!canOpen(column)} aria-label={barLabel(column)}
                        title={canOpen(column) ? t("lu.openInterval", { when: when(column, true) }) : barLabel(column)}
                        onClick={event => { if (!event.detail || !scrubbed.current) openColumn(column); }} onFocus={() => setCursor(index)}
                        onMouseEnter={() => setCursor(index)}>
                        <span className="lu-bar" style={height ? { height } : undefined} />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="lu-xaxis mono" data-range={rangeKey} data-grain={unit} aria-hidden="true">
              {columns.map((column, index) => <span key={column.minute}>{index % tickEvery === 0 ? tick(column) : ""}</span>)}
            </div>
          </div>

          <div className="history-caption lu-caption mono">
            <span>
              {t("lu.caption", { grain, tz: utcOffset(new Date(data.now)) })}
              {lastImported ? ` · ${t("lu.captionSync", { time: `${dateKey(lastImported)} ${lastImported.toLocaleTimeString(locale, { hour12: false })}` })}` : ""}
            </span>
            <span className="lu-legend">
              <span><i className="lu-key lu-key-value" aria-hidden="true" />{t("lu.lgCollected")}</span>
              <span><i className="lu-key lu-key-peak" aria-hidden="true" />{t("lu.lgPeak")}</span>
              <span><i className="lu-key lu-key-partial" aria-hidden="true" />{t("lu.lgPartial")}</span>
              <span><i className="lu-key lu-key-gap" aria-hidden="true" />{t("lu.lgGap")}</span>
            </span>
          </div>
          <LocalUsageBreakdown points={data.trend.points} columns={columns} pricesSyncedAt={data.trend.pricesSyncedAt} />
        </div>
      </>
    );
  }

  return (
    <dialog ref={dialog} className="dlg dlg-wide lu-dialog" aria-labelledby="local-usage-title" aria-modal="true"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <header className="dlg-head">
        <div className="dlg-heading">
          <span className="dlg-strip lu-strip" aria-hidden="true" />
          <h2 id="local-usage-title" className="dlg-title mono">{t("lu.title")}</h2>
          <span className="dlg-sub mono">{t("lu.subtitle")}</span>
        </div>
        <div className="dlg-tools">
          <LangSwitch size="sm" />
          <input type="file" hidden accept=".json,application/json" ref={fileInput} onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void importReport(file);
          }} />
          {loadError !== "lu.errorExpired" ? (
            <button type="button" className="btn btn-info mono" disabled={importing} onClick={() => fileInput.current?.click()}>
              {importing ? t("lu.importing") : t("lu.import")}
            </button>
          ) : null}
          <a className="btn mono" href={trendUrl(range, source, tool, model, metric === "tps" ? { metric: "tps" } : undefined)}>{t("trend.open")} →</a>
          <a className="btn mono" href={trendUrl(range, source, tool, model, { cost: true })}>{t("cost.title")} →</a>
          <button type="button" className="btn mono" autoFocus onClick={onClose} aria-label={t("lu.closeLabel")}>{t("dialog.close")}</button>
        </div>
      </header>

      {/* Feedback and filters scroll with the body: on a phone the fixed header already takes a third of the height. */}
      <div className="dlg-body" aria-busy={loading}>
        {feedback ? (
          <div className={`lu-feedback mono${feedback.error ? " error" : ""}`} role={feedback.error ? "alert" : "status"}>
            <span>{t(feedback.key, feedback.vars)}</span>
            <button type="button" className="lu-dismiss" onClick={() => setFeedback(null)} aria-label={t("lu.dismiss")}>×</button>
          </div>
        ) : null}

        {showFilters ? (
          <div className="lu-toolbar">
            <div className="lu-toolbar-row">
              <div className="chip-row" role="group" aria-label={t("lu.ranges")}>
                {RANGES.map((item) => (
                  <button key={item} type="button" className="chip chip-info mono" aria-pressed={!editingDates && range === item} onClick={() => choose(item)}>
                    {t(`lu.range.${item}`)}
                  </button>
                ))}
                <button type="button" className="chip chip-info mono" aria-pressed={editingDates || typeof range === "object"}
                  onClick={toggleDates}>{t("lu.range.custom")}</button>
              </div>
              <div className="chip-row" role="group" aria-label={t("lu.metrics")}>
                {METRICS.map((item) => (
                  <button key={item.id} type="button" className="chip mono" aria-pressed={metric === item.id} title={t(`lu.metric.${item.id}`)}
                    onClick={() => setMetric(item.id)}>
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            {editingDates ? (
              <form className="lu-dates" onSubmit={event => {
                event.preventDefault();
                if (validDates) choose({ start: startMinute, end: endMinute });
              }}>
                <label className="lu-filter">{t("lu.start")}
                  <input className="input" required type="datetime-local" value={draftStart} onChange={e => setDraftStart(e.target.value)} />
                </label>
                <label className="lu-filter">{t("lu.end")}
                  <input className="input" required type="datetime-local" value={draftEnd} onChange={e => setDraftEnd(e.target.value)} />
                </label>
                <button type="submit" className="btn btn-info" disabled={!validDates}>{t("lu.apply")}</button>
                <button type="button" className="btn" onClick={() => setEditingDates(false)}>{t("lu.cancel")}</button>
                {!validDates ? <span role="status">{t("lu.rangeError")}</span> : null}
              </form>
            ) : null}
            {typeof range === "object" || range === "mtd" ? (
              <div className="lu-period mono" aria-live="polite">
                {parents.length ? <button className="btn" type="button" onClick={() => {
                  setRange(parents[parents.length - 1]!);
                  setParents(parents.slice(0, -1));
                  setEditingDates(false);
                }}>{t("lu.previous")}</button> : null}
                {data?.range === range ? (
                  typeof range === "object" ? (
                    <button type="button" className="lu-period-edit mono" onClick={toggleDates} aria-expanded={editingDates} title={t("lu.editRange")}>
                      {[data.bounds[0]!, data.bounds.at(-1)!].map(minute => localDateTime(minute).replace("T", " ")).join(" – ")}
                    </button>
                  ) : [data.bounds[0]!, data.bounds.at(-1)!].map(minute => localDateTime(minute).replace("T", " ")).join(" – ")
                ) : null}
              </div>
            ) : null}
            <div className="lu-filters">
              <label className="lu-filter">
                <span className="mono">{t("lu.device")}</span>
                <select className="input select mono" value={source} onChange={(event) => { setSource(event.target.value); setTool(""); setModel(""); }}>
                  <option value="">{t("lu.allDevices", { count: String(trend.sources.length) })}</option>
                  {withActive(trend.sources, source).map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label className="lu-filter">
                <span className="mono">{t("lu.tool")}</span>
                <select className="input select mono" value={tool} disabled={toolsStale} onChange={(event) => { setTool(event.target.value as LocalUsageTool | ""); setModel(""); }}>
                  <option value="">{t("lu.allTools")}</option>
                  {withActive(trend.tools, tool).map((item) => <option key={item} value={item}>{LOCAL_USAGE_TOOLS[item]}</option>)}
                </select>
              </label>
              <label className="lu-filter">
                <span className="mono">{t("lu.model")}</span>
                <select className="input select mono" value={model} disabled={modelsStale} onChange={(event) => setModel(event.target.value)}>
                  <option value="">{t("lu.allModels")}</option>
                  {withActive(trend.models, model).map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <div className="lu-refresh mono" role="status" data-updating={updating || undefined}>
                <span className="lu-refresh-dot" aria-hidden="true" />
                <span>{t(updating ? "lu.loading" : "lu.autoRefresh")}</span>
              </div>
            </div>
          </div>
        ) : null}

        <div className="lu-result" data-updating={updating || undefined}>{body}</div>
      </div>
    </dialog>
  );
}
