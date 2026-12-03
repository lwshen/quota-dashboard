"use client";

import { useState, type FormEvent } from "react";
import { useI18n } from "@/client/i18n";
import { renderFeedback, type FeedbackText } from "@/shared/feedback";
import { BrandMark } from "@/components/layout/BrandMark";
import { LangSwitch } from "@/components/layout/LangSwitch";

/** Admin sign-in card shared by the login dialog and the /login page. */
export function LoginPanel({ onSuccess, onBack, titleId = "login-title" }: {
  onSuccess: () => void;
  /** Leaves sign-in for the public read-only dashboard. */
  onBack: () => void;
  titleId?: string;
}) {
  const { lang, t } = useI18n();
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<{ code: string; message: FeedbackText } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const pw = password.trim();
    if (!pw) {
      setError({ code: "ERR_REQUIRED", message: { key: "login.required" } });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pw }),
      });
      if (res.ok) {
        onSuccess();
        return;
      }
      const j = await res.json().catch(() => ({}));
      setError(res.status === 401
        ? { code: "ERR_AUTH_DENIED", message: { key: "login.failed" } }
        : { code: `ERR_AUTH_${res.status}`, message: j.error ?? { key: "login.failed" } });
    } catch {
      setError({ code: "ERR_NETWORK", message: { key: "login.network" } });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-card" onSubmit={submit} noValidate aria-labelledby={titleId}>
      <div className="auth-head">
        <div className="auth-brand">
          <BrandMark className="auth-mark" />
          <span className="mono">AUTH // ADMIN</span>
        </div>
        <LangSwitch size="sm" />
      </div>
      <div className="auth-body">
        <div className="auth-copy">
          <h1 id={titleId}>{t("login.title")}</h1>
          <p>{t("login.desc")}</p>
        </div>
        <div className="field-block">
          <label className="field-label mono" htmlFor="login-password">{t("login.password")}</label>
          <div className="input-row">
            <input id="login-password" className="input mono" type={visible ? "text" : "password"} autoComplete="current-password"
              autoFocus value={password} aria-invalid={!!error} aria-describedby={error ? "login-error" : undefined}
              onChange={(event) => { setPassword(event.target.value); setError(null); }} />
            <button type="button" className="btn btn-input mono" aria-pressed={visible}
              aria-label={visible ? t("login.hideLabel") : t("login.showLabel")} onClick={() => setVisible((v) => !v)}>
              {visible ? t("login.hide") : t("login.show")}
            </button>
          </div>
        </div>
        {error ? <div id="login-error" className="alert danger mono" role="alert">{error.code} :: {renderFeedback(error.message, lang)}</div> : null}
        <div className="auth-actions">
          <button type="submit" className="btn-solid mono" disabled={busy}>{busy ? t("login.submitting") : t("login.submit")}</button>
          <button type="button" className="btn btn-quiet mono" onClick={onBack}>{t("login.back")}</button>
        </div>
      </div>
      <div className="auth-foot mono">{t("login.footer")}</div>
    </form>
  );
}
