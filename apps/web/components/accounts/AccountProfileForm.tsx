"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/client/i18n";
import { localizeTitle, splitLabel } from "@/shared/format";
import { errorFeedback, renderFeedback, type FeedbackText } from "@/shared/feedback";
import type { MessageKey } from "@/shared/i18n";
import type { AccountMeta, ProviderMeta } from "@/shared/provider-management";

// Short credential-method hint under each provider card (codex2 shares Codex's).
function methodKey(provider: string): MessageKey | null {
  const key = provider === "codex2" ? "codex" : provider;
  return ["codex", "claude", "agy", "kimi", "moonshot", "grok", "rightapi"].includes(key) ? `method.${key}` as MessageKey : null;
}

export function AccountProfileForm({ account, providers, groups, initialGroup = "", onBusyChange, onSaved, onCancel }: {
  account?: AccountMeta; providers: ProviderMeta[]; groups: string[]; initialGroup?: string;
  onBusyChange: (value: boolean) => void; onSaved: (account: AccountMeta) => Promise<void>;
  /** Create mode only: leave without creating. */
  onCancel?: () => void;
}) {
  const { lang, t } = useI18n();
  const [provider, setProvider] = useState(account?.provider ?? providers[0]?.provider ?? "codex");
  const [alias, setAlias] = useState(account?.alias ?? "");
  const [group, setGroup] = useState(account?.groupName ?? initialGroup);
  const [busy, setBusy] = useState(false);
  const [createdAccount, setCreatedAccount] = useState<AccountMeta | null>(null);
  const [feedback, setFeedback] = useState<{ error?: boolean; text: FeedbackText } | null>(null);
  const pending = useRef(false);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (feedback) feedbackRef.current?.focus(); }, [feedback]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true; setBusy(true); onBusyChange(true); setFeedback(null);
    let saved = false;
    try {
      if (createdAccount) {
        saved = true;
        await onSaved(createdAccount);
        return;
      }
      const res = await fetch("/api/accounts", {
        method: account ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(account ? { accountId: account.id, alias, groupName: group } : { provider, alias, groupName: group }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      saved = true;
      if (!account) setCreatedAccount(data.account);
      await onSaved(data.account);
      setFeedback({ text: { key: "profile.saved" } });
    } catch (e) {
      setFeedback({ error: true, text: saved ? { key: "profile.savedReloadFailed" } : errorFeedback(e, "acct.saveFailed") });
    } finally { pending.current = false; setBusy(false); onBusyChange(false); }
  }

  const locked = busy || !!createdAccount;
  const fields = (
    <div className="field-grid">
      <div className="field-block">
        <label className="field-label mono" htmlFor="account-alias">{account ? t("profile.alias") : t("profile.aliasCreate")}</label>
        <input id="account-alias" className="input" required maxLength={80} autoComplete="off" disabled={locked}
          placeholder={t("profile.aliasPlaceholder")} value={alias} onChange={(event) => { setAlias(event.target.value); setFeedback(null); }} />
      </div>
      <div className="field-block">
        <label className="field-label mono" htmlFor="account-group">{account ? t("profile.group") : t("profile.groupCreate")}</label>
        <input id="account-group" className="input" list="account-groups" maxLength={80} autoComplete="off" disabled={locked}
          placeholder={t("profile.groupPlaceholder")} value={group} onChange={(event) => { setGroup(event.target.value); setFeedback(null); }} />
      </div>
      <datalist id="account-groups">{groups.map((name) => <option key={name} value={name} />)}</datalist>
    </div>
  );
  const message = feedback && <p ref={feedbackRef} tabIndex={-1} className={`feedback${feedback.error ? " error" : ""}`} role={feedback.error ? "alert" : "status"}>{renderFeedback(feedback.text, lang)}</p>;

  if (account) {
    return (
      <form className="profile-form" onSubmit={submit} aria-label={t("profile.alias")}>
        {fields}
        <div className="profile-foot">
          <p className="form-note">{t("profile.helpEdit")}</p>
          <button type="submit" className="btn mono" disabled={busy || !alias.trim()}>{busy ? t("profile.saving") : t("profile.save")}</button>
        </div>
        {message}
      </form>
    );
  }

  return (
    <form className="create-form" onSubmit={submit} aria-label={t("acct.createTitle")}>
      <fieldset className="provider-picker" disabled={locked}>
        <legend className="field-label mono">{t("profile.provider")}</legend>
        <div className="provider-cards">
          {providers.map((item) => {
            const { name, tag } = splitLabel(item.label);
            const method = methodKey(item.provider);
            return (
              <label key={item.provider} className="provider-card">
                <input type="radio" name="account-provider" value={item.provider} checked={provider === item.provider}
                  onChange={() => setProvider(item.provider)} />
                <span className="accent-strip" style={{ background: item.accentColor ?? "var(--faint)" }} aria-hidden="true" />
                <span className="provider-card-text">
                  <span className="provider-card-name">{name}</span>
                  <span className="provider-card-sub mono">{method ? t(method) : tag ? localizeTitle(tag, lang) : item.provider}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {fields}
      <p className="form-note boxed">{t("profile.helpCreate")}</p>
      {message}
      <div className="form-foot">
        {onCancel && !createdAccount && <button type="button" className="btn btn-lg mono" disabled={busy} onClick={onCancel}>{t("acct.cancel")}</button>}
        <button type="submit" className="btn-primary" disabled={busy || !alias.trim()}>{busy ? t("profile.saving") : createdAccount ? t("profile.reload") : t("profile.create")}</button>
      </div>
    </form>
  );
}
