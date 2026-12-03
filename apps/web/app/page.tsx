"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Header } from "@/components/layout/Header";
import { LoginModal } from "@/components/auth/LoginModal";
import { ProviderCard, type ProviderView } from "@/components/dashboard/ProviderCard";
import { SummaryStrip } from "@/components/dashboard/SummaryStrip";
import { EmptyState } from "@/components/dashboard/EmptyState";
import { ProviderSettings } from "@/components/accounts/ProviderSettings";
import { useI18n } from "@/client/i18n";
import { deriveCardState } from "@/shared/card-state";
import { localizeTitle, splitLabel, type BadgeTone } from "@/shared/format";

const UsageHistoryDialog = dynamic(() => import("@/components/dashboard/UsageHistoryDialog").then((module) => module.UsageHistoryDialog));
const LocalUsageDialog = dynamic(() => import("@/components/dashboard/LocalUsageDialog").then((module) => module.LocalUsageDialog));

export default function Home() {
  const { lang, t } = useI18n();
  const [views, setViews] = useState<ProviderView[]>([]);
  const [usageLoaded, setUsageLoaded] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [sessionKnown, setSessionKnown] = useState(false);
  const [now, setNow] = useState(0);

  const [showLogin, setShowLogin] = useState(false);
  const [management, setManagement] = useState<{ provider?: string; creating?: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [historyProvider, setHistoryProvider] = useState<string | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const [showLocalUsage, setShowLocalUsage] = useState(false);

  const loadUsage = useCallback(async () => {
    try {
      const res = await fetch("/api/usage", { cache: "no-store" });
      if (!res.ok) return;
      const j = await res.json();
      setViews(j.providers ?? []);
      setUsageLoaded(true);
    } catch {
      // keep the last view on transient errors
    }
  }, []);

  const loadSession = useCallback(async () => {
    try {
      const j = await fetch("/api/session").then((r) => r.json());
      setAuthed(Boolean(j.authed));
    } catch {
      // ignore
    } finally {
      setSessionKnown(true);
    }
  }, []);

  // Live clock / countdown tick (client only, so no SSR hydration mismatch).
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    loadSession();
    loadUsage();
    const t = setInterval(loadUsage, 15_000);
    return () => clearInterval(t);
  }, [loadSession, loadUsage]);

  const refreshNow = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetch("/api/refresh", { method: "POST" });
      await loadUsage();
    } finally {
      setRefreshing(false);
    }
  }, [loadUsage]);

  async function logout() {
    try {
      await fetch("/api/logout", { method: "POST" });
    } finally {
      setAuthed(false);
      setManagement(null);
      setHistoryProvider(null);
      setShowLocalUsage(false);
      // Re-fetch so account identity (balance / email) drops from the public view.
      loadUsage();
    }
  }

  async function onLoginSuccess() {
    setShowLogin(false);
    await Promise.all([loadSession(), loadUsage()]);
  }

  // Named groups keep their first-seen order; the ungrouped bucket always comes last.
  const groups = useMemo(() => [...new Set(views.map((view) => view.groupName ?? ""))]
    .sort((a, b) => Number(a === "") - Number(b === ""))
    .map((name) => ({ name, views: views.filter((view) => (view.groupName ?? "") === name) })), [views]);
  // Drop a stale filter when its group disappears (account deleted or regrouped).
  const activeGroup = group !== null && groups.some((item) => item.name === group) ? group : null;
  const tones = useMemo(() => {
    const counts: Record<BadgeTone, number> = { good: 0, warn: 0, danger: 0, muted: 0 };
    for (const view of views) counts[deriveCardState(view, authed).badge.tone]++;
    return counts;
  }, [views, authed]);

  const selectedHistoryProvider = views.find((view) => view.accountId === historyProvider);
  const shownGroups = activeGroup === null ? groups : groups.filter((item) => item.name === activeGroup);

  return (
    <div className="app">
      <div className="shell">
        <Header
          now={now}
          authed={authed}
          sessionKnown={sessionKnown}
          refreshing={refreshing}
          onOpenLogin={() => setShowLogin(true)}
          onRefresh={refreshNow}
          onManageProviders={() => setManagement({})}
          onOpenLocalUsage={() => setShowLocalUsage(true)}
          onLogout={logout}
        />

        {sessionKnown && usageLoaded && !authed && views.length > 0 && (
          <div className="guest-banner">
            <span className="guest-dot" aria-hidden="true" />
            <span>{t("guest.banner")}</span>
            <button type="button" className="linkbtn accent mono" onClick={() => setShowLogin(true)}>{t("guest.unlock")}</button>
          </div>
        )}

        {sessionKnown && usageLoaded && views.length === 0 && (
          <EmptyState authed={authed} onAdd={() => setManagement({ creating: true })} onOpenConsole={() => setManagement({})}
            onSignIn={() => setShowLogin(true)} />
        )}

        {sessionKnown && views.length > 0 && (
          <>
            <SummaryStrip total={views.length} tones={tones} selected={activeGroup} onSelect={setGroup}
              groups={groups.map((item) => ({ name: item.name, count: item.views.length }))} />
            <section className="matrix" aria-label={t("matrix.label")}>
              <div className="matrix-head mono" aria-hidden="true">
                <span>{t("matrix.colAccount")}</span>
                <span>{t("matrix.colStatus")}</span>
                <span>{t("matrix.colMeters")}</span>
                <span>{t("matrix.colUpdated")}</span>
              </div>
              {shownGroups.map((item) => (
                <section className="matrix-group" key={item.name} aria-label={item.name || t("kpi.ungrouped")}>
                  <h2 className="group-head mono">
                    <span>GROUP :: {item.name || t("kpi.ungrouped")} [{item.views.length}]</span>
                    <span className="group-legend">{t("matrix.thresholds")}</span>
                  </h2>
                  {item.views.map((v) => (
                    <ProviderCard
                      key={v.accountId}
                      view={v}
                      now={now}
                      authed={authed}
                      onConfigure={authed ? (provider) => setManagement({ provider }) : undefined}
                      onHistory={setHistoryProvider}
                      onSignIn={() => setShowLogin(true)}
                    />
                  ))}
                </section>
              ))}
            </section>
          </>
        )}
      </div>

      {showLogin && <LoginModal onClose={() => setShowLogin(false)} onSuccess={onLoginSuccess} />}

      {authed && showLocalUsage && <LocalUsageDialog onClose={() => setShowLocalUsage(false)}
        onSignIn={() => { setShowLocalUsage(false); setShowLogin(true); }} />}

      {selectedHistoryProvider && (
        <UsageHistoryDialog key={selectedHistoryProvider.accountId} accountId={selectedHistoryProvider.accountId!}
          title={selectedHistoryProvider.alias ?? localizeTitle(selectedHistoryProvider.label, lang)}
          subtitle={(({ name, tag }) => (tag ? `${name} · ${localizeTitle(tag, lang)}` : name))(splitLabel(selectedHistoryProvider.label))}
          authed={authed} onClose={() => setHistoryProvider(null)} />
      )}

      {authed && management && (
        <ProviderSettings initialProvider={management.provider} initialCreating={management.creating}
          onClose={() => setManagement(null)} onChanged={loadUsage} />
      )}
    </div>
  );
}
