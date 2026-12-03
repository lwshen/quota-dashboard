"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { parseGrokAuthFile, type GrokAuthImport } from "@quota/core/grok-auth";
import { useI18n } from "@/client/i18n";
import { credentialStatus, type CredentialFieldMeta, type CredentialMeta, type ProviderMeta } from "@/shared/provider-management";
import { agyLoginCommands } from "@/shared/agy";
import { formatTimeOfDay, localizeFieldHelp, localizeFieldLabel, localizeTitle } from "@/shared/format";
import { errorFeedback, localizeError, renderFeedback, type FeedbackText } from "@/shared/feedback";
import { CredentialJsonImport } from "@/components/accounts/CredentialJsonImport";

const STATUS_BADGE = { success: "good", error: "danger", muted: "muted" } as const;

export function AddCredentialForm({ provider, accountId, credential, onBusyChange, onSaved }: {
  provider: ProviderMeta;
  accountId?: string;
  credential?: CredentialMeta;
  onBusyChange: (busy: boolean) => void;
  onSaved: () => Promise<void>;
}) {
  const { lang, t } = useI18n();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [errors, setErrors] = useState<Record<string, string | true>>({});
  const [feedback, setFeedback] = useState<{ text: FeedbackText; error?: boolean } | null>(null);
  const [accounts, setAccounts] = useState<GrokAuthImport[]>([]);
  const [scope, setScope] = useState("");
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [advanced, setAdvanced] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const mainFields = provider.credentialFields.filter((f) => f.required || f.key === "accountId");
  const extraFields = provider.credentialFields.filter((f) => !mainFields.includes(f));
  const status = credentialStatus(credential);
  const hasFields = provider.credentialFields.length > 0;
  // A fieldless provider only needs a credentials row to be polled.
  const canEnable = !hasFields && !credential;
  const loginCommands = agyLoginCommands(accountId ?? provider.provider, lang);
  const label = (field: CredentialFieldMeta) => localizeFieldLabel(field.label, lang);
  const lastSync = formatTimeOfDay(credential?.fetchedAt);

  useEffect(() => {
    if (Object.keys(errors).length) form.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  useEffect(() => {
    if (feedback && !Object.keys(errors).length) feedbackRef.current?.scrollIntoView({ block: "nearest" });
  }, [feedback, errors]);

  function setWorking(value: boolean) {
    pending.current = value;
    setBusy(value);
    onBusyChange(value);
  }

  function changeField(key: string, value: string) {
    setFields((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => { const next = { ...previous }; delete next[key]; return next; });
    setFeedback(null);
  }

  async function reloadAfterSave() {
    try { await onSaved(); }
    catch { setFeedback({ text: { key: "cred.reloadFailed" }, error: true }); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    const invalid: Record<string, true> = {};
    for (const field of provider.credentialFields) {
      if (field.required && !fields[field.key]?.trim()) {
        invalid[field.key] = true;
      }
    }
    setErrors(invalid);
    if (Object.keys(invalid).length) {
      setFeedback({ text: { key: "cred.checkFields" }, error: true });
      return;
    }
    setWorking(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/credentials", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: accountId ?? provider.provider, ...(hasFields ? {} : { mode: "cli" }), fields, action: "replace" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrors(data.fieldErrors ?? {});
        if (Object.keys(data.fieldErrors ?? {}).some((key) => extraFields.some((f) => f.key === key))) setAdvanced(true);
        throw new Error(data.error);
      }
      setFields({});
      setRevealed({});
      setAccounts([]);
      setScope("");
      const saved: FeedbackText = { key: hasFields ? "cred.saved" : "cred.enabledQuery" };
      setFeedback(data.disabled
        ? { text: { key: "cred.savedDisabled", vars: { saved } } }
        : data.result?.error
          ? { text: { key: "cred.savedFetchFailed", vars: { saved, error: data.result.error } }, error: true }
          : { text: { key: "cred.savedFetched", vars: { saved } } });
      await reloadAfterSave();
    } catch (e) { setFeedback({ text: errorFeedback(e, "cred.saveFailed"), error: true }); }
    finally { setWorking(false); }
  }

  async function fetchUsage(enable: boolean) {
    if (pending.current) return;
    setWorking(true);
    setFeedback(null);
    let enabled = false;
    try {
      if (enable) {
        const res = await fetch("/api/accounts", {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accountId: accountId ?? provider.provider, enabled: true }),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error);
        enabled = true;
      }
      const res = await fetch("/api/refresh", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId: accountId ?? provider.provider }),
      });
      const data = await res.json();
      if (!res.ok || data.result?.error) throw new Error(data.error ?? data.result?.error);
      setFeedback({ text: { key: enable ? "cred.fetchedEnabled" : "cred.fetched" } });
    } catch (e) {
      const error = errorFeedback(e, enable && !enabled ? "cred.enableFailed" : "cred.fetchFailed");
      // Keep the whole sentence in one message so each language controls its own word order.
      setFeedback({ text: enabled ? { key: "cred.enabledFetchFailed", vars: { error } } : error, error: true });
    } finally {
      await reloadAfterSave();
      setWorking(false);
    }
  }

  function applyImport(imported: Record<string, string>) {
    setFields(imported);
    setRevealed({});
    setAdvanced(true);
    setErrors({});
    setFeedback({ text: { key: "cred.imported" } });
  }

  function renderField(field: CredentialFieldMeta) {
    const id = `credential-${field.key}`;
    const fieldError = errors[field.key];
    const configured = !!credential?.configuredKeys.includes(field.key);
    return (
      <div className="field-block" key={field.key}>
        <div className="field-label-row mono">
          <label className="field-label" htmlFor={id}>{label(field)}{field.required && <span className="field-required">{t("cred.required")}</span>}</label>
          {configured && <span className="field-configured">{t("cred.configured")}</span>}
        </div>
        <div className="input-row">
          <input id={id} name={field.key} className="input mono" type={field.secret && !revealed[field.key] ? "password" : "text"}
            placeholder={field.placeholder}
            value={fields[field.key] ?? ""} disabled={busy} autoComplete="off" spellCheck={false}
            required={field.required} aria-invalid={!!errors[field.key]}
            aria-describedby={`${id}-help${errors[field.key] ? ` ${id}-error` : ""}`}
            onChange={(event) => changeField(field.key, event.target.value)} />
          {field.secret && <button type="button" className="btn btn-input mono" disabled={busy}
            aria-label={revealed[field.key] ? t("cred.hideLabel", { label: label(field) }) : t("cred.showLabel", { label: label(field) })} aria-pressed={!!revealed[field.key]}
            onClick={() => setRevealed((previous) => ({ ...previous, [field.key]: !previous[field.key] }))}>{revealed[field.key] ? t("cred.hide") : t("cred.show")}</button>}
        </div>
        <p className="field-help" id={`${id}-help`}>{field.help ? localizeFieldHelp(field.help, lang) : (field.required ? t("cred.requiredHelp") : t("cred.optionalHelp"))}</p>
        {fieldError && <p className="field-error" id={`${id}-error`}>{fieldError === true ? t("cred.fieldRequired", { label: label(field) }) : localizeError(fieldError, lang)}</p>}
      </div>
    );
  }

  return (
    <form ref={form} className="credential-form" onSubmit={submit} noValidate aria-label={t("cred.formLabel", { name: localizeTitle(provider.label, lang) })}>
      <section className="status-strip" aria-label={t("cred.formLabel", { name: localizeTitle(provider.label, lang) })}>
        <div className="status-strip-main">
          <span className={`badge ${STATUS_BADGE[status.tone]}`}>{t(`status.${status.key}`)}</span>
          <span className={`status-state mono${provider.enabled ? "" : " off"}`}>{provider.enabled ? t("cred.enabled") : t("cred.disabled")}</span>
        </div>
        <div className="status-strip-side">
          <span className="mono">{lastSync ? t("cred.lastSync", { time: lastSync }) : t("cred.never")}</span>
          {credential && <button type="button" className="btn mono" disabled={busy} onClick={() => fetchUsage(!provider.enabled)}>{provider.enabled ? t("cred.refetch") : t("cred.enableFetch")}</button>}
        </div>
      </section>
      {credential?.fetchError && <p className="alert danger mono" role="alert">{t("cred.lastError", { error: localizeError(credential.fetchError, lang) })}</p>}
      {!provider.enabled && <p className="form-note">{t("cred.disabledNote")}</p>}
      {(provider.provider === "codex" || provider.provider === "codex2" || provider.provider === "claude") &&
        <CredentialJsonImport provider={provider.provider} busy={busy} onBusyChange={setWorking}
          onImported={applyImport} />}
      {provider.provider === "grok" && <section className="import-box">
        <div className="field-block">
          <label className="field-label mono" htmlFor="grok-auth-file">{t("cred.grokImport")}</label>
          <input id="grok-auth-file" className="input input-file" type="file" accept=".json,application/json" disabled={busy} aria-describedby="grok-import-help"
            onChange={async (event) => {
              const input = event.currentTarget, file = input.files?.[0];
              if (!file) return;
              setWorking(true);
              try {
                if (file.size > 1024 * 1024) {
                  setFeedback({ text: { key: "cred.grokTooLarge" }, error: true });
                  return;
                }
                const imported = parseGrokAuthFile(await file.text());
                const single = imported.length === 1 ? imported[0] : undefined;
                setAccounts(imported);
                setScope(single?.scope ?? "");
                if (single) applyImport(single.fields);
                else setFeedback({ text: { key: "cred.grokMulti" } });
              } catch (e) { setFeedback({ text: errorFeedback(e, "cred.importFailed"), error: true }); }
              finally { input.value = ""; setWorking(false); }
            }} />
          <p className="field-help" id="grok-import-help">{t("cred.grokHelp")}</p>
        </div>
        {accounts.length > 1 && <div className="field-block"><label className="field-label mono" htmlFor="grok-account">{t("cred.grokPick")}</label><select id="grok-account" className="input select" value={scope} disabled={busy}
          onChange={(event) => { setScope(event.target.value); const account = accounts.find((a) => a.scope === event.target.value); if (account) applyImport(account.fields); }}>
          <option value="">{t("cred.grokPickPlaceholder")}</option>{accounts.map((account) => <option key={account.scope} value={account.scope}>{account.label}</option>)}
        </select></div>}
      </section>}
      {provider.provider === "agy" && <section className="cli-box">
        <h3 className="mono">SERVER CLI AUTH :: AGY</h3>
        <p className="cli-lead">{t("cred.agyTitle")}</p>
        <p>{t("cred.agyHelp")}</p>
        <p className="cli-label">{t("cred.agyDocker")}</p>
        <code>{loginCommands.docker}</code>
        <p className="cli-label">{t("cred.agyLocal")}</p>
        <code>{loginCommands.local}</code>
      </section>}
      {hasFields && <section className="fields-section" aria-labelledby="credential-fields-title">
        <div className="section-head">
          <h3 id="credential-fields-title" className="mono">{t("cred.fieldsTitle")}</h3>
          <p>{t("cred.encryptedNote")}</p>
          {credential && <p>{t("cred.replaceNote")}</p>}
        </div>
        {mainFields.map(renderField)}
      </section>}
      {extraFields.length > 0 && <details className="advanced" open={advanced} onToggle={(event) => setAdvanced(event.currentTarget.open)}>
        <summary className="mono">
          <span>{t("cred.advanced")}<span className="advanced-hint">{extraFields.some((field) => field.key === "refreshToken") ? t("cred.advancedRenew") : extraFields.map((field) => label(field).split(/[（(]/)[0]?.trim()).join(" · ")}</span></span>
          <span className="advanced-count">{t("cred.advancedCount", { count: extraFields.length })}</span>
        </summary>
        <div className="advanced-body">{extraFields.map(renderField)}</div>
      </details>}
      {feedback && <p ref={feedbackRef} className={`feedback${feedback.error ? " error" : ""}`} role={feedback.error ? "alert" : "status"}>{renderFeedback(feedback.text, lang)}</p>}
      {(hasFields || canEnable) && <div className="form-foot">
        {hasFields && <button type="submit" className="btn-primary" disabled={busy || (accounts.length > 1 && !scope)}>{busy ? t("cred.processing") : provider.enabled ? t("cred.saveFetch") : t("cred.save")}</button>}
        {canEnable && <button type="submit" className="btn-primary" disabled={busy}>{busy ? t("cred.processing") : t("cred.enableFetch")}</button>}
      </div>}
    </form>
  );
}
