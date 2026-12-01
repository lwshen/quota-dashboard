"use client";

import { useEffect, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useModalDialog } from "@/client/hooks";
import {
  buildLocalUsageBounds, LOCAL_USAGE_IMPORT_LIMIT, LOCAL_USAGE_TOOLS, MINUTE_MS,
  type LocalUsageRange, type LocalUsageTool, type LocalUsageTrend, type TokenCounts,
} from "@/shared/local-usage";

const RANGES: { value: LocalUsageRange; label: string }[] = [
  { value: "today", label: "今天" }, { value: "7d", label: "近 7 天" }, { value: "30d", label: "近 30 天" },
];
const METRICS: Record<keyof TokenCounts, string> = {
  total: "总 Token", input: "非缓存输入", output: "输出", cacheWrite: "缓存写入", cacheRead: "缓存读取",
};
const formatNumber = new Intl.NumberFormat("zh-CN").format;
const compactNumber = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 }).format;

function formatBucket(minute: number, range: LocalUsageRange, detailed = false): string {
  const date = new Date(minute * MINUTE_MS);
  return date.toLocaleString("zh-CN", range === "today"
    ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23", ...(detailed ? { timeZoneName: "shortOffset" } : {}) }
    : { month: "numeric", day: "numeric" });
}

export function LocalUsageDialog({ onClose }: { onClose: () => void }) {
  const dialog = useModalDialog();
  const fileInput = useRef<HTMLInputElement>(null);
  const [range, setRange] = useState<LocalUsageRange>("today");
  const [source, setSource] = useState("");
  const [tool, setTool] = useState<LocalUsageTool | "">("");
  const [model, setModel] = useState("");
  const [metric, setMetric] = useState<keyof TokenCounts>("total");
  const [trend, setTrend] = useState<LocalUsageTrend | null>(null);
  const [loading, setLoading] = useState(true);
  const [queryError, setQueryError] = useState("");
  const [reload, setReload] = useState(0);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    setLoading(true);
    setQueryError("");
    async function load(initial: boolean) {
      const params = new URLSearchParams({ bounds: buildLocalUsageBounds(range, new Date()).join(",") });
      if (source) params.set("source", source);
      if (tool) params.set("tool", tool);
      if (model) params.set("model", model);
      try {
        const response = await fetch(`/api/local-usage?${params}`, { cache: "no-store", signal: controller.signal });
        if (response.status === 401 && !controller.signal.aborted) {
          setTrend(null);
          setQueryError("管理员会话已过期，请重新登录。");
          return;
        }
        if (!response.ok) throw new Error("无法加载本地用量，请重试。");
        const result: LocalUsageTrend = await response.json();
        if (!controller.signal.aborted) {
          setTrend(result);
          setQueryError("");
        }
      } catch (error) {
        if (initial && !controller.signal.aborted) setQueryError(error instanceof Error ? error.message : "无法加载本地用量。");
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          timer = window.setTimeout(() => void load(false), 30_000);
        }
      }
    }
    void load(true);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [range, source, tool, model, reload]);

  async function importReport(file: File) {
    if (file.size > LOCAL_USAGE_IMPORT_LIMIT) {
      setFeedback({ message: "用量文件不能超过 16 MB。", error: true });
      return;
    }
    setImporting(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/local-usage", { method: "POST", headers: { "Content-Type": "application/json" }, body: file });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? "导入失败，请重试。");
      setFeedback({ message: result.updated ? `已导入 ${result.source} 的本地用量。` : "已保存相同或更新的报告。" });
      setSource(result.source);
      setTool("");
      setModel("");
      setReload((current) => current + 1);
    } catch (error) {
      setFeedback({ message: error instanceof Error ? error.message : "导入失败，请重试。", error: true });
    } finally {
      setImporting(false);
    }
  }

  const points = trend?.points.map((point) => ({ ...point, value: point.tokens?.[metric] ?? null })) ?? [];
  const total = points.reduce((sum, point) => sum + (point.value ?? 0), 0);
  const peak = points.reduce<typeof points[number] | null>((max, point) =>
    point.value !== null && (max?.value == null || point.value > max.value) ? point : max, null);
  const tick = (minute: number) => formatBucket(minute, range);

  return (
    <dialog ref={dialog} className="modal management-dialog history-dialog local-usage-dialog" aria-labelledby="local-usage-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="management-header">
        <div>
          <h2 id="local-usage-title" className="modal-title">本地用量趋势</h2>
          <p className="modal-sub">Claude Code 和 Codex · 本地日志</p>
        </div>
        <button type="button" className="tgl" autoFocus onClick={onClose} aria-label="关闭本地用量趋势">关闭</button>
      </div>
      <div className="management-body history-body">
        <div className="local-usage-toolbar">
          <div className="history-ranges" role="group" aria-label="本地用量时间范围">
            {RANGES.map((item) => <button key={item.value} type="button" className="tgl" aria-pressed={range === item.value}
              onClick={() => setRange(item.value)}>{item.label}</button>)}
          </div>
          <input type="file" hidden accept=".json,application/json" ref={fileInput} onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void importReport(file);
          }} />
          <button type="button" className="management-action" disabled={importing} onClick={() => fileInput.current?.click()}>
            {importing ? "导入中…" : "导入用量"}
          </button>
        </div>
        {feedback && <p className={`management-feedback ${feedback.error ? "error" : "success"}`} role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
        {trend && trend.sources.length > 0 && <div className="local-usage-filters">
          <label className="history-select-label">设备
            <select className="field" value={source} onChange={(event) => { setSource(event.target.value); setTool(""); setModel(""); }}>
              <option value="">全部设备</option>
              {trend.sources.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label className="history-select-label">工具
            <select className="field" value={tool} onChange={(event) => { setTool(event.target.value as LocalUsageTool | ""); setModel(""); }}>
              <option value="">全部工具</option>
              {trend.tools.map((item) => <option key={item} value={item}>{LOCAL_USAGE_TOOLS[item]}</option>)}
            </select>
          </label>
          <label className="history-select-label">模型
            <select className="field" value={model} onChange={(event) => setModel(event.target.value)}>
              <option value="">全部模型</option>
              {trend.models.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label className="history-select-label">指标
            <select className="field" value={metric} onChange={(event) => setMetric(event.target.value as keyof TokenCounts)}>
              {Object.entries(METRICS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>}
        <div aria-busy={loading}>
          {loading ? <div className="history-state" role="status">正在加载本地用量…</div>
            : queryError ? <div className="history-state history-error" role="alert">
              <p>{queryError}</p><button type="button" className="tgl" onClick={() => setReload((current) => current + 1)}>重新加载</button>
            </div>
            : !trend?.sources.length ? <div className="history-state" role="status">
              <p>还没有本地用量。</p>
              <p className="management-help">在运行 Claude Code 或 Codex 的设备上，从仓库目录执行以下命令，再导入生成的 JSON。</p>
              <code className="local-usage-command">{'node scripts/export-local-usage.mjs "我的设备" > local-usage.json'}</code>
            </div>
            : peak === null ? <div className="history-state" role="status">当前时间范围内暂无已采集的用量。</div>
            : <>
              <dl className="history-stats">
                <div><dt>已记录合计</dt><dd className="mono">{formatNumber(total)}</dd></div>
                <div><dt>{range === "today" ? "小时峰值" : "单日峰值"}</dt><dd className="mono">{formatNumber(peak.value ?? 0)}</dd></div>
                <div><dt>峰值时段</dt><dd className="mono">{(peak.value ?? 0) > 0 ? tick(peak.minute) : "—"}</dd></div>
              </dl>
              <div className="history-chart" aria-label={`${METRICS[metric]}趋势`}>
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart data={points} accessibilityLayer margin={{ top: 12, right: 12, left: 0, bottom: 8 }}
                    title={`${METRICS[metric]}趋势`} desc="使用左右方向键查看各时段。空白表示缺少统计覆盖。">
                    <CartesianGrid stroke="var(--border)" vertical={false} />
                    <XAxis dataKey="minute" tickFormatter={tick} tick={{ fill: "var(--dim)", fontSize: 12 }} tickLine={false} minTickGap={20} />
                    <YAxis tickFormatter={compactNumber} tick={{ fill: "var(--dim)", fontSize: 12 }} tickLine={false} axisLine={false} width={54} allowDecimals={false} />
                    <Tooltip isAnimationActive={false} filterNull={false} cursor={{ fill: "var(--track)" }}
                      content={({ active, payload }) => {
                        const point = payload?.[0]?.payload as typeof points[number] | undefined;
                        return active && point ? <div className="history-tooltip">
                          <time>{formatBucket(point.minute, range, true)}</time>
                          {point.value === null ? <span>该时段缺少采集覆盖</span> : <>
                            <strong className="mono">{formatNumber(point.value)} token</strong>
                            {point.partial && <span>仅包含已采集用量</span>}
                          </>}
                        </div> : null;
                      }} />
                    <Bar dataKey="value" name={METRICS[metric]} fill="var(--history-line)" radius={[3, 3, 0, 0]}
                      maxBarSize={34} minPointSize={(value) => value === 0 ? 2 : 0} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="history-caption">
                <span>{range === "today" ? "按小时" : "按天"} · 浏览器时区</span>
                {trend.lastImportedAt != null && <span>最近导入 {new Date(trend.lastImportedAt).toLocaleString("zh-CN", { hour12: false })}</span>}
              </div>
            </>}
        </div>
      </div>
    </dialog>
  );
}
