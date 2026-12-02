import { useI18n } from "@/client/i18n";

/** First-run panel when no account is shown. Admins get the setup path; guests a short note. */
export function EmptyState({ authed, onAdd, onOpenConsole, onSignIn }: {
  authed: boolean;
  onAdd: () => void;
  onOpenConsole: () => void;
  onSignIn: () => void;
}) {
  const { t } = useI18n();
  if (!authed) {
    return (
      <section className="empty-panel">
        <div className="empty-head">
          <div className="empty-copy">
            <h2>{t("empty.guestTitle")}</h2>
            <p>{t("empty.guestDesc")}</p>
          </div>
          <button type="button" className="btn btn-accent mono" onClick={onSignIn}>{t("header.signIn")}</button>
        </div>
      </section>
    );
  }
  const steps = [
    { code: "STEP 01 // ACCOUNT", title: t("empty.step1Title"), desc: t("empty.step1Desc") },
    { code: "STEP 02 // CREDENTIALS", title: t("empty.step2Title"), desc: t("empty.step2Desc") },
    { code: "STEP 03 // TELEMETRY", title: t("empty.step3Title"), desc: t("empty.step3Desc") },
  ];
  return (
    <section className="empty-panel" aria-labelledby="empty-title">
      <div className="empty-head">
        <div className="empty-copy">
          <span className="kicker mono">{t("empty.kicker")}</span>
          <h2 id="empty-title">{t("empty.title")}</h2>
          <p>{t("empty.desc")}</p>
        </div>
        <div className="empty-actions">
          <button type="button" className="btn btn-accent btn-lg mono" onClick={onAdd}>{t("empty.add")}</button>
          <button type="button" className="btn btn-lg mono" onClick={onOpenConsole}>{t("empty.openConsole")}</button>
        </div>
      </div>
      <ol className="empty-steps">
        {steps.map((step) => (
          <li key={step.code}>
            <span className="kicker mono">{step.code}</span>
            <strong>{step.title}</strong>
            <span>{step.desc}</span>
          </li>
        ))}
      </ol>
      <p className="empty-foot mono">SUPPORTED: CODEX · CLAUDE · ANTIGRAVITY · KIMI · MOONSHOT · GROK · RIGHTAPI</p>
    </section>
  );
}
