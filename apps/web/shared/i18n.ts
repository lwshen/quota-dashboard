// UI dictionary and language resolution. Pure module: it is imported by server
// components (layout), client components and the test loader, so it must not
// import next/* or browser globals at module scope.

export type Lang = "zh" | "en";
export type LangPref = "auto" | Lang;

/** Cookie (read by the server for a flash-free first paint) and localStorage mirror. */
export const LANG_STORAGE_KEY = "qd-lang";

export function isLang(value: unknown): value is Lang {
  return value === "zh" || value === "en";
}

/** Any zh-* tag (zh-CN, zh-TW, zh-HK, zh-Hans…) resolves to Simplified Chinese; everything else to English. */
export function langFromTag(tag: string | null | undefined): Lang | null {
  if (!tag) return null;
  return /^zh\b/i.test(tag.trim()) ? "zh" : "en";
}

/** First language of an Accept-Language header, ignoring quality ordering subtleties. */
export function langFromAcceptLanguage(header: string | null | undefined): Lang | null {
  const first = header?.split(",")[0]?.split(";")[0];
  return langFromTag(first);
}

export function resolveLang(pref: LangPref, detected: Lang | null): Lang {
  if (pref !== "auto") return pref;
  // Without any signal keep the historical default of the dashboard (Chinese).
  return detected ?? "zh";
}

export function htmlLang(lang: Lang): string {
  return lang === "zh" ? "zh-CN" : "en";
}

/** BCP 47 locale for Intl date/number formatting. */
export function intlLocale(lang: Lang): string {
  return lang === "zh" ? "zh-CN" : "en-US";
}

const zh = {
  // Language switch
  "lang.group": "界面语言",
  "lang.auto": "跟随浏览器 / 系统语言",
  "lang.metaAuto": "跟随系统语言 · 中文",
  "lang.metaPinned": "已固定语言 · 中文",

  // Header
  "header.subtitle": "AI 服务商配额 · 用量看板",
  "header.live": "实时",
  "header.themeToLight": "[ 浅色 ]",
  "header.themeToDark": "[ 深色 ]",
  "header.themeLabel": "切换浅色 / 深色主题",
  "header.refresh": "[ 刷新 ]",
  "header.refreshing": "[ 刷新中… ]",
  "header.refreshLabel": "立即刷新全部账号",
  "header.accounts": "账号管理",
  "header.signIn": "管理员登录",
  "header.admin": "ADMIN",
  "header.signedIn": "已登录 · 管理员",
  "header.signOut": "退出管理员登录",

  // KPI strip
  "kpi.active": "监控账号",
  "kpi.ok": "正常",
  "kpi.warn": "预警 ≥70%",
  "kpi.danger": "高位 / 受限",
  "kpi.groups": "按分组筛选",
  "kpi.all": "全部",
  "kpi.ungrouped": "未分组",

  // Matrix
  "matrix.label": "账号配额矩阵",
  "matrix.colAccount": "账号 / 服务商",
  "matrix.colStatus": "状态",
  "matrix.colMeters": "配额窗口与刻度",
  "matrix.colUpdated": "更新时间 / 操作",
  "matrix.thresholds": "70% 预警 | 90% 高位",

  // Status badges
  "badge.ok": "正常",
  "badge.warn": "预警",
  "badge.high": "高位",
  "badge.full": "已满",
  "badge.limited": "受限",
  "badge.unknown": "未知",
  "badge.empty": "无数据",
  "badge.hidden": "已隐藏",
  "badge.unconfigured": "未配置",

  // Rows
  "row.unknownUsage": "用量未知",
  "row.resetPrefix": "重置",
  "row.resetSoon": "即将重置",
  "row.days": "{d}天",
  "row.cost": "额度",
  "row.breakdown": "用量明细",
  "row.resetCreditsExpiry": "重置次数最近到期：",
  "row.errRateLimit": "上游限流，系统将在下个轮询周期自动重试",
  "row.hiddenValue": "登录以查看可用余额与消费明细",
  "row.signInToView": "[ 登录查看 ]",
  "row.unconfiguredAdmin": "尚未配置凭据，可在账号管理中完成配置。",
  "row.unconfiguredGuest": "账号已建档但尚未配置凭据，管理员登录后可完成配置。",
  "row.noUsage": "暂无用量数据",
  "row.history": "曲线",
  "row.historyLabel": "查看 {name} 历史曲线",
  "row.config": "配置",
  "row.inspect": "排查",
  "row.configLocked": "配置已锁定",
  "row.notFetched": "未采集",
  "value.balance": "余额",
  "value.credits": "额度",
  "value.plan": "套餐",
  "value.status": "状态",

  // Guest + empty states
  "guest.tag": "公开只读",
  "guest.banner": "公开只读视图：余额、邮箱与凭据仅管理员可见。",
  "guest.unlock": "登录解锁余额与管理 →",
  "empty.kicker": "INIT // 0 个账号",
  "empty.title": "尚未接入任何 AI 订阅或 API 账号",
  "empty.desc": "Quota Dashboard 按轮询间隔（默认 5 分钟）采集各服务商额度与余额，写入本地 SQLite 历史，并可在用量触达阈值时推送飞书提醒。先添加第一个服务商账号开始监控。",
  "empty.add": "+ 新增首个账号",
  "empty.openConsole": "打开账号管理",
  "empty.step1Title": "添加账号",
  "empty.step1Desc": "选择服务商并设置别名与分组。同一服务商可以添加多个账号。",
  "empty.step2Title": "配置凭据",
  "empty.step2Desc": "导入 Codex / Claude JSON、Grok auth.json，填写 Kimi / Moonshot / RightAPI 密钥，或在服务器上登录 agy CLI。",
  "empty.step3Title": "自动采集与提醒",
  "empty.step3Desc": "定时轮询生成 24 小时 / 7 天 / 30 天历史曲线；配额触达阈值、重置或连续失败时可通知飞书。",
  "empty.guestTitle": "暂无公开显示的账号",
  "empty.guestDesc": "管理员登录后可以添加或启用账号。",
  // Dialog chrome
  "dialog.close": "[ ESC / 关闭 ]",

  // Usage history
  "history.title": "历史曲线",
  "history.closeLabel": "关闭历史曲线",
  "history.ranges": "历史时间范围",
  "history.range.24h": "近 24 小时",
  "history.range.7d": "近 7 天",
  "history.range.30d": "近 30 天",
  "history.metrics": "查看指标",
  "history.latest": "最近记录",
  "history.min": "最低",
  "history.max": "最高",
  "history.resets": "重置次数",
  "history.latestAt": "最近采样",
  "history.resetDetected": "[ 事件：检测到配额重置 ]",
  "history.resetLegend": "■ 检测到重置",
  "history.resetTooltip": "检测到配额重置",
  "history.footnote": "{count} 条有效记录 · 本地时区 · 断线表示未知用量或采集空档",
  "history.singleSample": "目前只有一条有效记录，继续采集后将形成曲线。",
  "history.chartDesc": "使用左右方向键查看各采样点。空白处表示缺少有效数据。",
  "history.loading": "正在加载历史数据…",
  "history.emptyTitle": "该时间范围内暂无可绘制的历史数据",
  "history.emptyDesc": "采集到有效用量后会自动积累记录，可尝试切换至更长时间范围。",
  "history.emptyGuest": "余额历史需登录后查看。",
  "history.errorNotFound": "该账号不存在或已停用，请关闭后重新加载看板。",
  "history.errorLoad": "历史数据加载失败，请重试。",
  "history.retry": "[ 重新加载 ]",
  "history.warnLine": "70% 预警",
  "history.highLine": "90% 高位",

  // Admin sign-in
  "login.title": "管理员登录",
  "login.desc": "输入管理员密码，解锁账号管理、凭据配置与账户余额视图。",
  "login.password": "管理员密码",
  "login.show": "显示",
  "login.hide": "隐藏",
  "login.showLabel": "显示密码",
  "login.hideLabel": "隐藏密码",
  "login.submit": "[ 验证并进入控制台 ]",
  "login.submitting": "[ 验证中… ]",
  "login.back": "返回公开只读看板",
  "login.footer": "只读访客视图保持可用",
  "login.required": "请输入管理员密码",
  "login.failed": "管理员密码校验失败",
  "login.network": "无法连接服务器，请稍后重试",
} as const;

export type MessageKey = keyof typeof zh;

const en: Record<MessageKey, string> = {
  "lang.group": "Interface language",
  "lang.auto": "Follow browser / system language",
  "lang.metaAuto": "SYSTEM LOCALE · EN",
  "lang.metaPinned": "PINNED LOCALE · EN",

  "header.subtitle": "AI provider quota & usage dashboard",
  "header.live": "LIVE",
  "header.themeToLight": "[ LIGHT ]",
  "header.themeToDark": "[ DARK ]",
  "header.themeLabel": "Toggle light / dark theme",
  "header.refresh": "[ REFRESH ]",
  "header.refreshing": "[ SYNCING… ]",
  "header.refreshLabel": "Refresh all accounts now",
  "header.accounts": "ACCOUNTS",
  "header.signIn": "SIGN IN",
  "header.admin": "ADMIN",
  "header.signedIn": "Signed in · Administrator",
  "header.signOut": "Sign out of admin",

  "kpi.active": "ACCOUNTS",
  "kpi.ok": "HEALTHY",
  "kpi.warn": "WARNING ≥70%",
  "kpi.danger": "HIGH / LIMITED",
  "kpi.groups": "Filter by group",
  "kpi.all": "ALL",
  "kpi.ungrouped": "UNGROUPED",

  "matrix.label": "Account quota matrix",
  "matrix.colAccount": "ACCOUNT / PROVIDER",
  "matrix.colStatus": "STATUS",
  "matrix.colMeters": "QUOTA WINDOWS & METERS",
  "matrix.colUpdated": "UPDATED / ACTIONS",
  "matrix.thresholds": "70% WARN | 90% HIGH",

  "badge.ok": "OK",
  "badge.warn": "WARN",
  "badge.high": "HIGH",
  "badge.full": "FULL",
  "badge.limited": "LIMITED",
  "badge.unknown": "UNKNOWN",
  "badge.empty": "NO DATA",
  "badge.hidden": "HIDDEN",
  "badge.unconfigured": "UNCONFIGURED",

  "row.unknownUsage": "Usage unknown",
  "row.resetPrefix": "RST",
  "row.resetSoon": "RESETTING",
  "row.days": "{d}D",
  "row.cost": "Credits",
  "row.breakdown": "Usage breakdown",
  "row.resetCreditsExpiry": "Reset credits expire: ",
  "row.errRateLimit": "Upstream rate limited; auto-retrying on the next poll",
  "row.hiddenValue": "Sign in to view available balance and spend",
  "row.signInToView": "[ SIGN IN ]",
  "row.unconfiguredAdmin": "No credentials yet. Configure them in Accounts.",
  "row.unconfiguredGuest": "Account created without credentials. An administrator can configure it after signing in.",
  "row.noUsage": "No usage data yet",
  "row.history": "HISTORY",
  "row.historyLabel": "View usage history for {name}",
  "row.config": "CONFIG",
  "row.inspect": "INSPECT",
  "row.configLocked": "CONFIG LOCKED",
  "row.notFetched": "NOT FETCHED",
  "value.balance": "Balance",
  "value.credits": "Credits",
  "value.plan": "Plan",
  "value.status": "Status",

  "guest.tag": "PUBLIC // READ-ONLY",
  "guest.banner": "Public read-only view: balances, emails and credentials are visible to administrators only.",
  "guest.unlock": "SIGN IN TO UNLOCK BALANCES →",
  "empty.kicker": "INIT // 0 ACCOUNTS CONFIGURED",
  "empty.title": "No AI subscription or API accounts connected yet",
  "empty.desc": "Quota Dashboard polls provider quotas and prepaid balances on an interval (5 minutes by default), keeps the history in local SQLite, and can send Feishu alerts when usage crosses a threshold. Add your first provider account to start.",
  "empty.add": "+ ADD FIRST ACCOUNT",
  "empty.openConsole": "OPEN ACCOUNTS",
  "empty.step1Title": "Add an account",
  "empty.step1Desc": "Pick a provider and set an alias and group. A provider can have several accounts.",
  "empty.step2Title": "Configure credentials",
  "empty.step2Desc": "Import Codex / Claude JSON or Grok auth.json, enter Kimi / Moonshot / RightAPI keys, or sign in to the agy CLI on the server.",
  "empty.step3Title": "Polling & alerts",
  "empty.step3Desc": "Scheduled polls build 24h / 7d / 30d history charts; Feishu can be notified on thresholds, resets or repeated failures.",
  "empty.guestTitle": "No public accounts to show",
  "empty.guestDesc": "An administrator can add or enable accounts after signing in.",
  "dialog.close": "[ ESC / CLOSE ]",

  "history.title": "HISTORY",
  "history.closeLabel": "Close usage history",
  "history.ranges": "History range",
  "history.range.24h": "24H",
  "history.range.7d": "7D",
  "history.range.30d": "30D",
  "history.metrics": "Metric",
  "history.latest": "LATEST",
  "history.min": "MIN",
  "history.max": "MAX",
  "history.resets": "RESETS",
  "history.latestAt": "LAST SAMPLE",
  "history.resetDetected": "[ EVENT: QUOTA_RESET_DETECTED ]",
  "history.resetLegend": "■ RESET MARKER",
  "history.resetTooltip": "Quota reset detected",
  "history.footnote": "{count} SAMPLES · LOCAL TZ · GAPS = UNKNOWN OR OFFLINE",
  "history.singleSample": "Only one valid sample so far; the curve appears as more samples arrive.",
  "history.chartDesc": "Use the left and right arrow keys to step through samples. Gaps mean no valid data.",
  "history.loading": "Loading usage history…",
  "history.emptyTitle": "No usage history in this range",
  "history.emptyDesc": "Samples accumulate automatically after successful polls. Try a wider time range.",
  "history.emptyGuest": "Balance history requires admin sign-in.",
  "history.errorNotFound": "This account no longer exists or is disabled. Close this dialog and reload the dashboard.",
  "history.errorLoad": "Failed to load history data. Please retry.",
  "history.retry": "[ RETRY ]",
  "history.warnLine": "70% WARN",
  "history.highLine": "90% HIGH",

  "login.title": "Admin Sign In",
  "login.desc": "Enter the administrator password to unlock account management, credentials and balances.",
  "login.password": "ADMIN_PASSWORD",
  "login.show": "SHOW",
  "login.hide": "HIDE",
  "login.showLabel": "Show password",
  "login.hideLabel": "Hide password",
  "login.submit": "[ AUTHENTICATE ]",
  "login.submitting": "[ AUTHENTICATING… ]",
  "login.back": "Back to public read-only view",
  "login.footer": "READ-ONLY PUBLIC VIEW ACTIVE",
  "login.required": "Enter the administrator password",
  "login.failed": "Invalid administrator password",
  "login.network": "Cannot reach the server. Please retry.",
};

const MESSAGES: Record<Lang, Record<MessageKey, string>> = { zh, en };

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function translator(lang: Lang): Translate {
  const table = MESSAGES[lang];
  return (key, vars) => {
    const text = table[key] ?? zh[key] ?? key;
    return vars ? text.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match)) : text;
  };
}
