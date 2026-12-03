import { useI18n } from "@/client/i18n";
import { localizeError } from "@/shared/feedback";
import { LedMeter } from "@/components/dashboard/LedMeter";
import { deriveCardState, type ProviderView } from "@/shared/card-state";
import { formatCodexIdentity, formatRightApiIdentity, formatCost, formatTimeOfDay, localizeTitle, parseValueBlock, splitLabel } from "@/shared/format";
import { intlLocale } from "@/shared/i18n";

export type { ProviderView } from "@/shared/card-state";

/** One account row of the quota matrix (stacks into a card below the mobile breakpoint). */
export function ProviderCard({
  view,
  now,
  authed,
  onConfigure,
  onHistory,
  onSignIn,
}: {
  view: ProviderView;
  now: number;
  authed: boolean;
  onConfigure?: (provider: string) => void;
  onHistory?: (provider: string) => void;
  onSignIn?: () => void;
}) {
  const { lang, t } = useI18n();
  const s = view.snapshot;
  const { name, tag } = splitLabel(view.label);
  const providerLine = `${name}${tag ? ` · ${localizeTitle(tag, lang)}` : ""}`;
  const state = deriveCardState(view, authed, lang);
  const { badge, body } = state;
  const id = view.accountId ?? view.provider;
  const displayName = view.alias ?? name;

  const loginMethod = s?.identity?.loginMethod;
  const loginText = loginMethod && (view.provider === "codex" || view.provider === "codex2")
    ? formatCodexIdentity(loginMethod, lang)
    : loginMethod && view.provider === "rightapi" ? formatRightApiIdentity(loginMethod, lang) : loginMethod;
  const email = s?.identity?.accountEmail ?? null;
  const cost = s?.providerCost ?? null;
  const resetCreditsExpireAt = s?.identity?.resetCreditsExpireAt;
  const resetCreditsExpiry = resetCreditsExpireAt ? new Date(resetCreditsExpireAt) : null;
  const fetchedAt = formatTimeOfDay(view.fetchedAt);

  return (
    <div className="qrow" data-tone={badge.tone}>
      <div className="qrow-id">
        <span className="accent-strip" style={{ background: view.accentColor ?? "var(--faint)" }} aria-hidden="true" />
        <div className="qrow-names">
          <span className="qrow-name">{displayName}</span>
          <span className="qrow-sub mono">{view.alias ? providerLine : tag ? localizeTitle(tag, lang) : name}</span>
          {email ? <span className="qrow-sub mono">{email}</span> : null}
        </div>
      </div>

      <div className="qrow-status">
        <span className={`badge ${badge.tone}`}>{t(`badge.${badge.key}`)}</span>
      </div>

      <div className="qrow-body">
        {body === "error" ? (
          <p className="row-error mono">
            {state.rateLimited ? `ERR_RATE_LIMIT :: ${t("row.errRateLimit")}` : `ERR_FETCH :: ${localizeError(view.error ?? "", lang)}`}
          </p>
        ) : body === "windows" ? (
          <>
            <div className="meters">
              {state.windows.map((w) => (
                <LedMeter key={w.key} title={w.title} sub={w.sub} window={w.window} now={now} indeterminate={w.indeterminate} />
              ))}
            </div>
            {loginText ? <p className="row-note mono">{loginText}</p> : null}
          </>
        ) : body === "value" && loginText ? (
          (() => {
            const { label, value, sub } = parseValueBlock(loginText, lang);
            return (
              <div className="valblock">
                <span className="vval mono">{value}</span>
                <span className="vmeta mono">{label}{sub ? ` · ${sub}` : ""}</span>
              </div>
            );
          })()
        ) : body === "cost" && cost ? (
          <div className="valblock">
            <span className="vval mono">{formatCost(cost, lang)}</span>
            <span className="vmeta mono">{cost.period ? localizeTitle(cost.period, lang) : t("row.cost")}</span>
          </div>
        ) : body === "hidden" ? (
          <div className="row-redacted">
            <span className="mono redacted-value">***.**</span>
            <span className="redacted-note">{t("row.hiddenValue")}</span>
            {onSignIn ? <button type="button" className="linkbtn mono" onClick={onSignIn}>{t("row.signInToView")}</button> : null}
          </div>
        ) : (
          <p className="row-note">{body === "unconfigured" ? t(authed ? "row.unconfiguredAdmin" : "row.unconfiguredGuest") : t("row.noUsage")}</p>
        )}

        {resetCreditsExpiry && !Number.isNaN(resetCreditsExpiry.getTime()) ? (
          <p className="row-note mono">
            {t("row.resetCreditsExpiry")}<time dateTime={resetCreditsExpiry.toISOString()}>{resetCreditsExpiry.toLocaleString(intlLocale(lang), {
              year: "numeric", month: "2-digit", day: "2-digit",
              hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZoneName: "short",
            })}</time>
          </p>
        ) : null}

        {s?.usageBreakdown?.length ? (
          <dl className="row-breakdown mono" aria-label={t("row.breakdown")}>
            {s.usageBreakdown.map((product) => (
              <div key={product.id}><dt>{product.title}</dt><dd>{Number(product.usedPercent.toFixed(2))}%</dd></div>
            ))}
          </dl>
        ) : null}
        {cost && (body === "windows" || body === "value") ? (
          <p className="row-note mono">{cost.period ? localizeTitle(cost.period, lang) : t("row.cost")} :: {formatCost(cost, lang)}</p>
        ) : null}
      </div>

      <div className="qrow-meta">
        <span className="qrow-time mono">{fetchedAt ?? t("row.notFetched")}</span>
        <div className="qrow-actions mono">
          {onHistory ? (
            <button type="button" className="linkbtn underline" onClick={() => onHistory(id)}
              aria-label={t("row.historyLabel", { name: view.alias ?? localizeTitle(view.label, lang) })}>{t("row.history")}</button>
          ) : null}
          {authed && onConfigure ? (
            <button type="button" className={`linkbtn${badge.key === "limited" ? " danger" : ""}`} onClick={() => onConfigure(id)}>
              {badge.key === "limited" ? t("row.inspect") : t("row.config")}
            </button>
          ) : !authed ? <span className="locked">{t("row.configLocked")}</span> : null}
        </div>
      </div>
    </div>
  );
}
