"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useModalDialog } from "@/client/hooks";
import { useI18n } from "@/client/i18n";
import { LangSwitch } from "@/components/layout/LangSwitch";
import { formatTimeOfDay, localizeTitle, splitLabel } from "@/shared/format";
import type { MessageKey } from "@/shared/i18n";
import { credentialStatus, type AccountMeta, type CredentialMeta, type ProviderMeta } from "@/shared/provider-management";
import { AddCredentialForm } from "@/components/accounts/AddCredentialForm";
import { AccountProfileForm } from "@/components/accounts/AccountProfileForm";

type Filter = "all" | "unconfigured" | "error";
type Message = { key: MessageKey } | { text: string };

/** Accounts console: account list on the left, the selected account's profile,
 *  credentials and danger zone on the right. Profile and credentials keep separate
 *  saves because replacing credentials clears that account's usage history. */
export function ProviderSettings({ initialProvider, initialCreating = false, onClose, onChanged }: {
  initialProvider?: string; initialCreating?: boolean; onClose: () => void; onChanged: () => Promise<void>;
}) {
  const { lang, t } = useI18n();
  const [providers, setProviders] = useState<ProviderMeta[]>([]);
  const [accounts, setAccounts] = useState<AccountMeta[]>([]);
  const [credentials, setCredentials] = useState<CredentialMeta[]>([]);
  const [selected, setSelected] = useState<string | null>(initialProvider ?? null);
  const [creating, setCreating] = useState(initialCreating);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Message | null>(null);
  const [notice, setNotice] = useState<Message | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [group, setGroup] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dialog = useModalDialog();
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const toggleFocus = useRef<HTMLInputElement | null>(null);
  const message = (m: Message) => ("key" in m ? t(m.key) : m.text);

  const load = useCallback(async (signal?: AbortSignal) => {
    const responses = await Promise.all(["providers", "accounts", "credentials"].map((path) => fetch(`/api/${path}`, { cache: "no-store", signal })));
    if (responses.some((res) => !res.ok)) throw new Error("load");
    const [providerData, accountData, credentialData] = await Promise.all(responses.map((res) => res.json()));
    setProviders(providerData.providers); setAccounts(accountData.accounts); setCredentials(credentialData.credentials);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).catch(() => { if (!controller.signal.aborted) setError({ key: "acct.loadError" }); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [load]);

  // Master-detail: keep an account selected whenever one exists (first one by default,
  // or the next one after a deletion).
  useEffect(() => {
    if (loading || creating) return;
    if (!selected || !accounts.some((item) => item.id === selected)) setSelected(accounts[0]?.id ?? null);
  }, [loading, creating, selected, accounts]);

  useEffect(() => {
    if (loading) return;
    dialog.current?.querySelector(".console-detail")?.scrollTo({ top: 0 });
    detailTitle.current?.focus({ preventScroll: true });
  }, [selected, creating, loading, dialog]);

  useEffect(() => { if (!busy && toggleFocus.current) { toggleFocus.current.focus({ preventScroll: true }); toggleFocus.current = null; } }, [busy]);
  useEffect(() => { if (confirmDelete) dialog.current?.querySelector<HTMLButtonElement>(".danger-confirm .btn-danger")?.focus(); }, [confirmDelete, dialog]);
  useEffect(() => { if (group && !accounts.some((item) => item.groupName === group)) setGroup(""); }, [accounts, group]);

  async function changed() { await Promise.all([load(), onChanged()]); }
  async function retryLoad() {
    setLoading(true); setError(null);
    try { await changed(); } catch { setError({ key: "acct.loadError" }); }
    finally { setLoading(false); }
  }
  function open(id: string) {
    setSelected(id); setCreating(false); setConfirmDelete(false); setError(null); setNotice(null);
  }
  function startCreate() {
    setCreating(true); setConfirmDelete(false); setError(null); setNotice(null);
  }
  async function toggle(account: AccountMeta, trigger: HTMLInputElement) {
    if (busy) return;
    toggleFocus.current = trigger; setBusy(true); setError(null); setNotice(null);
    setAccounts((items) => items.map((item) => item.id === account.id ? { ...item, enabled: !account.enabled } : item));
    let saved = false;
    try {
      const res = await fetch("/api/accounts", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId: account.id, enabled: !account.enabled }) });
      if (!res.ok) throw new Error((await res.json()).error ?? t("acct.saveFailed"));
      saved = true;
      await changed();
      setNotice({ key: account.enabled ? "acct.noticeDisabled" : "acct.noticeEnabled" });
    } catch (e) {
      if (!saved) setAccounts((items) => items.map((item) => item.id === account.id ? { ...item, enabled: account.enabled } : item));
      setError(saved ? { key: "acct.toggleReloadFailed" } : { text: e instanceof Error ? e.message : t("acct.saveFailed") });
    }
    finally { setBusy(false); }
  }
  async function remove(account: AccountMeta) {
    if (busy) return;
    setBusy(true); setError(null);
    let removed = false;
    try {
      const res = await fetch(`/api/accounts?accountId=${encodeURIComponent(account.id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json()).error ?? t("acct.deleteFailed"));
      removed = true; setConfirmDelete(false); setSelected(null); setNotice({ key: "acct.deleted" }); await changed();
    } catch (e) { setError(removed ? { key: "acct.deletedReloadFailed" } : { text: e instanceof Error ? e.message : t("acct.deleteFailed") }); }
    finally { setBusy(false); }
  }

  const account = creating ? undefined : accounts.find((item) => item.id === selected);
  const descriptor = providers.find((item) => item.provider === account?.provider);
  const credential = credentials.find((item) => item.accountId === account?.id);
  const groups = [...new Set(accounts.map((item) => item.groupName).filter(Boolean))].sort();
  const credentialFor = (item: AccountMeta) => credentials.find((c) => c.accountId === item.id);
  const providerName = (item: AccountMeta) => splitLabel(providers.find((p) => p.provider === item.provider)?.label ?? item.provider).name;
  const pad = (n: number) => String(n).padStart(2, "0");
  const filters: { key: Filter; count: number }[] = [
    { key: "all", count: accounts.length },
    { key: "unconfigured", count: accounts.filter((item) => !credentialFor(item)).length },
    { key: "error", count: accounts.filter((item) => !!credentialFor(item)?.fetchError).length },
  ];
  const visible = accounts.filter((item) => (!group || item.groupName === group)
    && (filter === "all" || (filter === "unconfigured" ? !credentialFor(item) : !!credentialFor(item)?.fetchError)));

  return (
    <dialog ref={dialog} className="dlg dlg-console" aria-labelledby="provider-settings-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={(event) => {
        if (event.target !== event.currentTarget || busy) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
      }}>
      <header className="dlg-head">
        <div className="dlg-heading">
          <h2 className="dlg-title mono" id="provider-settings-title">{t("acct.title")}</h2>
          <span className="dlg-sub mono">AES-256-GCM ENCRYPTED</span>
        </div>
        <div className="dlg-tools">
          <LangSwitch size="sm" />
          <button type="button" className="btn btn-accent mono" disabled={busy || loading || !providers.length} onClick={startCreate}>{t("acct.add")}</button>
          <button type="button" className="btn mono" aria-label={t("acct.closeLabel")} disabled={busy} onClick={onClose}>{t("acct.close")}</button>
        </div>
      </header>

      <div className="console">
        <aside className="console-list" aria-label={t("acct.list")}>
          <div className="console-filters">
            <div className="chip-row" role="group" aria-label={t("acct.filters")}>
              {filters.map((item) => (
                <button type="button" key={item.key} className="chip mono" aria-pressed={filter === item.key} onClick={() => setFilter(item.key)}>
                  {t(`acct.filter.${item.key}`)} {pad(item.count)}
                </button>
              ))}
            </div>
            {groups.length > 0 && (
              <select className="input select select-sm" aria-label={t("acct.group")} value={group} onChange={(event) => setGroup(event.target.value)}>
                <option value="">{t("acct.allGroups")}</option>
                {groups.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            )}
          </div>
          <ul className="account-list">
            {visible.map((item) => {
              const status = credentialStatus(credentialFor(item));
              const fetched = formatTimeOfDay(credentialFor(item)?.fetchedAt);
              return (
                <li key={item.id} className="account-item" aria-current={!creating && selected === item.id ? "true" : undefined}>
                  <button type="button" className="account-pick" disabled={busy} onClick={() => open(item.id)}>
                    <span className="account-name">{item.alias}</span>
                    <span className={`account-meta mono tone-${item.enabled ? status.tone : "muted"}`}>
                      {item.groupName || t("acct.ungrouped")} · {providerName(item)} · {item.enabled ? t(`status.${status.key}`) : t("acct.disabled")}{fetched && item.enabled ? ` · ${fetched}` : ""}
                    </span>
                  </button>
                  <label className="switch mono">
                    <input type="checkbox" role="switch" aria-label={t("acct.switchLabel", { name: item.alias })} checked={item.enabled}
                      disabled={busy} onChange={(event) => toggle(item, event.currentTarget)} />
                    <span aria-hidden="true">{item.enabled ? "ON" : "OFF"}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          {!loading && !visible.length && <p className="console-empty">{accounts.length ? t("acct.emptyFiltered") : t("acct.emptyAll")}</p>}
          <p className="console-note">{t("acct.disableNote")}</p>
        </aside>

        <section className="console-detail" aria-busy={loading}>
          {loading && <p className="form-note" role="status">{t("acct.loading")}</p>}
          {error && <div className="alert danger" role="alert">{message(error)} <button type="button" className="linkbtn underline" disabled={busy} onClick={retryLoad}>{t("acct.retry")}</button></div>}
          {notice && <p className="feedback" role="status">{message(notice)}</p>}

          {!loading && creating && <>
            <div className="detail-head">
              <h3 ref={detailTitle} tabIndex={-1} className="detail-title">{t("acct.createTitle")}</h3>
            </div>
            <AccountProfileForm providers={providers} groups={groups} initialGroup={group} onBusyChange={setBusy}
              onCancel={() => setCreating(false)}
              onSaved={async (created) => { await changed(); open(created.id); }} />
          </>}

          {!loading && account && descriptor && <>
            <div className="detail-head">
              <span className="accent-strip" style={{ background: descriptor.accentColor ?? "var(--faint)" }} aria-hidden="true" />
              <div className="detail-names">
                <h3 ref={detailTitle} tabIndex={-1} className="detail-title">{account.alias}</h3>
                <span className="dlg-sub mono">{(({ name, tag }) => tag ? `${name} · ${localizeTitle(tag, lang)}` : name)(splitLabel(descriptor.label))}{account.groupName ? ` · ${account.groupName}` : ""}</span>
              </div>
            </div>
            <fieldset className="plain-fieldset" disabled={busy}>
              <AccountProfileForm key={`profile-${account.id}`} account={account} providers={providers} groups={groups} onBusyChange={setBusy} onSaved={changed} />
            </fieldset>
            <fieldset className="plain-fieldset" disabled={busy}>
              <AddCredentialForm key={account.id} accountId={account.id} provider={{ ...descriptor, enabled: account.enabled, label: account.alias }}
                credential={credential} onBusyChange={setBusy} onSaved={changed} />
            </fieldset>
            <section className="danger-zone" aria-label={t("acct.delete")}>
              <p>{confirmDelete ? t("acct.dangerConfirm", { name: account.alias }) : t("acct.dangerText")}</p>
              {confirmDelete ? (
                <div className="danger-confirm" role="alert">
                  <button type="button" className="btn mono" disabled={busy} onClick={() => setConfirmDelete(false)}>{t("acct.cancel")}</button>
                  <button type="button" className="btn btn-danger mono" disabled={busy} onClick={() => remove(account)}>{t("acct.confirmDelete")}</button>
                </div>
              ) : (
                <button type="button" className="btn btn-danger-outline mono" disabled={busy} onClick={() => setConfirmDelete(true)}>{t("acct.delete")}</button>
              )}
            </section>
          </>}

          {!loading && !creating && !account && !error && (
            <div className="dlg-state">
              <span className="state-tag mono">{accounts.length ? "NO_SELECTION" : "0 ACCOUNTS"}</span>
              <p>{accounts.length ? t("acct.selectHint") : t("acct.emptyAll")}</p>
              {!accounts.length && <button type="button" className="btn btn-accent btn-lg mono" disabled={busy || !providers.length} onClick={startCreate}>{t("acct.add")}</button>}
            </div>
          )}
        </section>
      </div>
    </dialog>
  );
}
