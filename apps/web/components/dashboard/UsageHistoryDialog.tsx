"use client";

import { useEffect, useRef, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useModalDialog } from "@/client/hooks";
import { useI18n } from "@/client/i18n";
import { LangSwitch } from "@/components/layout/LangSwitch";
import { localizeTitle } from "@/shared/format";
import { intlLocale, type MessageKey } from "@/shared/i18n";
import type { HistoryPoint, HistoryRange, HistorySeries, UsageHistory } from "@/shared/usage-history";

const RANGES: HistoryRange[] = ["24h", "7d", "30d"];

// Chart marks read theme tokens so dark and light themes need no separate chart config.
const MONO_TICK = { fill: "var(--dim)", fontSize: 10.5, fontFamily: "var(--font-mono)" };

function ResetMarker({ cx, cy }: { cx?: number; cy?: number }) {
  if (cx == null || cy == null) return <g />;
  return <rect x={cx - 3.5} y={cy - 3.5} width={7} height={7} fill="var(--warn)" />;
}

function SampleMarker({ cx, cy }: { cx?: number; cy?: number }) {
  if (cx == null || cy == null) return <g />;
  return <rect x={cx - 3} y={cy - 3} width={6} height={6} fill="var(--history-line)" />;
}

export function UsageHistoryDialog({ accountId, title, subtitle, authed, onClose }: {
  accountId: string; title: string; subtitle: string; authed: boolean; onClose: () => void;
}) {
  const { lang, t } = useI18n();
  const locale = intlLocale(lang);
  const dialog = useModalDialog();
  const [range, setRange] = useState<HistoryRange>("24h");
  const [history, setHistory] = useState<UsageHistory | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<MessageKey | null>(null);
  const [attempt, setAttempt] = useState(0);
  const errorRef = useRef<HTMLDivElement>(null);
  const restoreRetryFocus = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setHistory(null);
    async function load() {
      try {
        const res = await fetch(`/api/history?accountId=${encodeURIComponent(accountId)}&range=${range}`, {
          cache: "no-store", signal: controller.signal,
        });
        if (!res.ok) {
          if (!controller.signal.aborted) setError(res.status === 404 ? "history.errorNotFound" : "history.errorLoad");
          return;
        }
        const data: UsageHistory = await res.json();
        if (!controller.signal.aborted) setHistory(data);
      } catch {
        if (!controller.signal.aborted) setError("history.errorLoad");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [accountId, range, authed, attempt]);

  useEffect(() => {
    if (!loading && restoreRetryFocus.current) {
      (errorRef.current ?? dialog.current?.querySelector<HTMLButtonElement>(".history-metrics button"))?.focus();
      restoreRetryFocus.current = false;
    }
  }, [loading, dialog]);

  const selected: HistorySeries | undefined = history?.series.find((series) => series.id === selectedId) ?? history?.series[0];
  const resets = selected?.points.filter((point) => point.reset && point.value != null) ?? [];
  // Isolated samples (no neighbours) would be invisible as a line, so they get a marker too.
  const isolated = selected?.points.filter((point, i, points) => point.value != null && !point.reset
    && points[i - 1]?.value == null && points[i + 1]?.value == null) ?? [];
  const latestPoint = selected ? [...selected.points].reverse().find((point) => point.value != null) : undefined;
  const quota = selected?.kind === "quota";
  const formatValue = (value: number) => {
    const unit = selected?.unit ?? "";
    return `${value.toLocaleString(locale, { maximumFractionDigits: 2 })}${unit === "%" ? "%" : unit ? ` ${unit}` : ""}`;
  };
  const formatTime = (time: number) => new Date(time).toLocaleString(locale, { hour12: false });
  const dateTick = (time: number) => new Date(time).toLocaleString(locale, range === "24h"
    ? { hour: "2-digit", minute: "2-digit", hour12: false }
    : { month: "numeric", day: "numeric" });

  return (
    <dialog ref={dialog} className="dlg dlg-wide history-dialog" aria-labelledby="history-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <header className="dlg-head">
        <div className="dlg-heading">
          <span className="dlg-strip" aria-hidden="true" />
          <h2 id="history-title" className="dlg-title mono">{t("history.title")} // {title}</h2>
          <span className="dlg-sub mono">{subtitle}</span>
        </div>
        <div className="dlg-tools">
          <LangSwitch size="sm" />
          <button type="button" className="btn mono" autoFocus onClick={onClose} aria-label={t("history.closeLabel")}>{t("dialog.close")}</button>
        </div>
      </header>

      <div className="history-toolbar">
        <div className="chip-row" role="group" aria-label={t("history.ranges")}>
          {RANGES.map((item) => (
            <button key={item} type="button" className="chip chip-accent mono" aria-pressed={range === item} onClick={() => setRange(item)}>
              {t(`history.range.${item}`)}
            </button>
          ))}
        </div>
        {history && history.series.length > 0 ? (
          <div className="chip-row history-metrics" role="group" aria-label={t("history.metrics")}>
            {history.series.map((series) => (
              <button key={series.id} type="button" className="chip mono" aria-pressed={selected?.id === series.id} onClick={() => setSelectedId(series.id)}>
                {localizeTitle(series.title, lang)}{series.unit !== "%" && series.unit ? ` · ${series.unit}` : ""}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="dlg-body history-body" aria-busy={loading}>
        {loading ? (
          <div className="dlg-state" role="status"><span className="state-tag mono">LOADING</span><p>{t("history.loading")}</p></div>
        ) : error ? (
          <div className="dlg-state" role="alert" ref={errorRef} tabIndex={-1}>
            <span className="state-tag danger mono">ERR_HISTORY_FETCH</span>
            <p className="state-title danger">{t(error)}</p>
            <button type="button" className="btn btn-lg mono" onClick={() => { restoreRetryFocus.current = true; setAttempt((n) => n + 1); }}>{t("history.retry")}</button>
          </div>
        ) : !history || !selected ? (
          <div className="dlg-state" role="status">
            <span className="state-tag mono">NO_SAMPLES_IN_RANGE</span>
            <p className="state-title">{t("history.emptyTitle")}</p>
            <p>{t("history.emptyDesc")}{!authed ? ` ${t("history.emptyGuest")}` : ""}</p>
          </div>
        ) : (
          <>
            <dl className="history-stats">
              {[
                { key: "history.latest", value: selected.latest, tone: "" },
                { key: "history.min", value: selected.min, tone: quota ? "good" : "" },
                { key: "history.max", value: selected.max, tone: quota ? "warn" : "" },
              ].map((stat) => (
                <div key={stat.key}>
                  <dt className="mono">{t(stat.key as MessageKey)}</dt>
                  <dd className={`mono${stat.tone ? ` tone-${stat.tone}` : ""}`}>{formatValue(stat.value)}</dd>
                </div>
              ))}
              <div>
                <dt className="mono">{t("history.resets")}</dt>
                <dd className={`mono${resets.length ? " tone-warn" : ""}`}>{String(resets.length).padStart(2, "0")}</dd>
              </div>
            </dl>

            <div className="history-main" data-kind={selected.kind}>
              {latestPoint && latestPoint.value != null ? (
                <div className="history-cursor mono">
                  <span>{t("history.latestAt")} :: <b>{formatTime(latestPoint.time)}</b> · <strong>{formatValue(latestPoint.value)}</strong></span>
                  {latestPoint.reset ? <span className="tone-warn">{t("history.resetDetected")}</span> : null}
                </div>
              ) : null}

              <div className="history-chart" aria-label={`${localizeTitle(selected.title, lang)}`}>
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <LineChart data={selected.points} accessibilityLayer margin={{ top: 12, right: 16, left: 0, bottom: 4 }}
                    title={`${title} · ${localizeTitle(selected.title, lang)}`} desc={t("history.chartDesc")}>
                    <CartesianGrid stroke="var(--row-line)" />
                    <XAxis dataKey="time" type="number" scale="time" domain={[history.from, history.to]} tickFormatter={dateTick}
                      tick={MONO_TICK} tickLine={false} axisLine={{ stroke: "var(--border2)" }} minTickGap={range === "24h" ? 40 : 64} />
                    <YAxis domain={quota ? [0, Math.max(100, selected.max)] : ["auto", "auto"]}
                      tickFormatter={(value: number) => selected.unit === "%" ? `${value}` : value.toLocaleString(locale, { notation: "compact", maximumFractionDigits: 1 })}
                      tick={MONO_TICK} tickLine={false} axisLine={false} width={48} />
                    {quota ? (
                      <>
                        <ReferenceLine y={70} stroke="var(--warn)" strokeOpacity={0.55} strokeDasharray="3 3"
                          label={{ value: t("history.warnLine"), position: "insideTopRight", fill: "var(--warn-ink)", fontSize: 10, fontFamily: "var(--font-mono)" }} />
                        <ReferenceLine y={90} stroke="var(--danger)" strokeOpacity={0.55} strokeDasharray="3 3"
                          label={{ value: t("history.highLine"), position: "insideTopRight", fill: "var(--danger-ink)", fontSize: 10, fontFamily: "var(--font-mono)" }} />
                      </>
                    ) : null}
                    <Tooltip isAnimationActive={false} cursor={{ stroke: "var(--good)", strokeOpacity: 0.5, strokeDasharray: "2 2" }}
                      content={({ active, payload }) => {
                        const point = payload?.[0]?.payload as HistoryPoint | undefined;
                        return active && point && point.value != null ? (
                          <div className="history-tooltip mono">
                            <time>{formatTime(point.time)}</time>
                            <strong>{formatValue(point.value)}</strong>
                            {point.reset && <span className="tone-warn">{t("history.resetTooltip")}</span>}
                          </div>
                        ) : null;
                      }} />
                    <Line type="linear" dataKey="value" name={localizeTitle(selected.title, lang)} stroke="var(--history-line)" strokeWidth={2}
                      connectNulls={false} isAnimationActive={false} dot={false}
                      activeDot={{ r: 4, fill: "var(--history-line)", stroke: "var(--text)", strokeWidth: 1.5 }} />
                    {isolated.map((point) => <ReferenceDot key={`s-${point.time}`} x={point.time} y={point.value!} shape={SampleMarker} />)}
                    {resets.map((point) => <ReferenceDot key={`r-${point.time}`} x={point.time} y={point.value!} shape={ResetMarker} />)}
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div className="history-caption mono">
                <span>{t("history.footnote", { count: selected.samples.toLocaleString(locale) })}</span>
                {resets.length > 0 ? <span className="tone-warn">{t("history.resetLegend")}</span> : null}
              </div>
              {selected.samples === 1 ? <p className="history-note">{t("history.singleSample")}</p> : null}
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
