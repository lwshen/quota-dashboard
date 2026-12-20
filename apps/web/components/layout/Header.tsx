"use client";

import { useEffect, useState } from "react";
import { formatClock } from "@/shared/format";
import { useOnEscape } from "@/client/hooks";
import { useI18n } from "@/client/i18n";
import { BrandMark } from "@/components/layout/BrandMark";
import { LangSwitch } from "@/components/layout/LangSwitch";

export function Header({
  now,
  authed,
  sessionKnown,
  refreshing,
  onOpenLogin,
  onRefresh,
  onManageProviders,
  onOpenLocalUsage,
  onLogout,
}: {
  now: number;
  authed: boolean;
  /** False until /api/session answered; guest-only chrome waits for it. */
  sessionKnown: boolean;
  refreshing: boolean;
  onOpenLogin: () => void;
  onRefresh: () => void;
  onManageProviders: () => void;
  onOpenLocalUsage: () => void;
  onLogout: () => void;
}) {
  const { pref, t } = useI18n();
  // The no-flash script in layout.tsx sets data-theme before hydration, but the server
  // always renders "dark". Start from that and sync after mount so the label gets patched.
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [menuOpen, setMenuOpen] = useState(false);

  useOnEscape(() => setMenuOpen(false));
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  }, []);

  function toggleTheme() {
    setTheme((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem("qd-theme", next);
      } catch {
        // ignore storage failures (private mode, etc.)
      }
      return next;
    });
  }

  return (
    <header className="hdr">
      <div className="hdr-brand">
        <BrandMark />
        <h1 className="hdr-title mono" title={t("header.subtitle")}>QUOTA // TELEMETRY</h1>
        {authed ? (
          <span className="hdr-live mono" aria-label={t("header.live")}>LIVE {formatClock(now)}</span>
        ) : sessionKnown ? (
          <span className="hdr-guest mono">{t("guest.tag")}</span>
        ) : null}
        <span className="hdr-meta mono">{t(pref === "auto" ? "lang.metaAuto" : "lang.metaPinned")}</span>
      </div>

      <div className="hdr-ctl">
        <LangSwitch />
        <button type="button" className="btn mono" onClick={toggleTheme} title={t("header.themeLabel")}>
          {theme === "dark" ? t("header.themeToLight") : t("header.themeToDark")}
        </button>
        {authed ? (
          <>
            <button type="button" className="btn mono" disabled={refreshing} onClick={onRefresh} title={t("header.refreshLabel")}>
              {refreshing ? t("header.refreshing") : t("header.refresh")}
            </button>
            <button type="button" className="btn mono" onClick={onOpenLocalUsage}>{t("header.localUsage")}</button>
            <a className="btn mono" href="/cost-analysis?range=7d">{t("cost.title")}</a>
            <button type="button" className="btn btn-accent mono" onClick={onManageProviders}>{t("header.accounts")}</button>
            <div className="menu-anchor">
              <button type="button" className="btn mono" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
                {t("header.admin")} <span className="caret" aria-hidden="true">▾</span>
              </button>
              {menuOpen ? (
                <>
                  <div className="menu-scrim" onClick={() => setMenuOpen(false)} />
                  <div className="menu" role="menu">
                    <div className="menu-h mono">{t("header.signedIn")}</div>
                    <button type="button" role="menuitem" className="menu-item" disabled={refreshing}
                      onClick={() => { setMenuOpen(false); onRefresh(); }}>
                      {t("header.refreshLabel")}
                    </button>
                    <button type="button" role="menuitem" className="menu-item danger"
                      onClick={() => { setMenuOpen(false); onLogout(); }}>
                      {t("header.signOut")}
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </>
        ) : sessionKnown ? (
          <button type="button" className="btn btn-accent mono" onClick={onOpenLogin}>{t("header.signIn")}</button>
        ) : null}
      </div>
    </header>
  );
}
