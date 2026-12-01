"use client";

import { useState } from "react";
import { formatClock } from "@/shared/format";
import { useOnEscape } from "@/client/hooks";
import { useI18n } from "@/client/i18n";
import { BrandMark } from "@/components/layout/BrandMark";
import { LangSwitch } from "@/components/layout/LangSwitch";

export function Header({
  now,
  authed,
  refreshing,
  onOpenLogin,
  onRefresh,
  onManageProviders,
  onLogout,
}: {
  now: number;
  authed: boolean;
  refreshing: boolean;
  onOpenLogin: () => void;
  onRefresh: () => void;
  onManageProviders: () => void;
  onLogout: () => void;
}) {
  const { pref, t } = useI18n();
  // Initialize from the attribute the no-flash script already applied to <html>, so the
  // toggle label is correct on first client render (server renders the "dark" default;
  // suppressHydrationWarning on the button covers the intentional client/server difference).
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    typeof document !== "undefined" && document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );
  const [menuOpen, setMenuOpen] = useState(false);

  useOnEscape(() => setMenuOpen(false));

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
        ) : (
          <span className="hdr-guest mono">{t("guest.tag")}</span>
        )}
        <span className="hdr-meta mono">{t(pref === "auto" ? "lang.metaAuto" : "lang.metaPinned")}</span>
      </div>

      <div className="hdr-ctl">
        <LangSwitch />
        <button type="button" className="btn mono" onClick={toggleTheme} aria-label={t("header.themeLabel")} suppressHydrationWarning>
          {theme === "dark" ? t("header.themeToLight") : t("header.themeToDark")}
        </button>
        {authed ? (
          <>
            <button type="button" className="btn mono" disabled={refreshing} onClick={onRefresh} aria-label={t("header.refreshLabel")}>
              {refreshing ? t("header.refreshing") : t("header.refresh")}
            </button>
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
        ) : (
          <button type="button" className="btn btn-accent mono" onClick={onOpenLogin}>{t("header.signIn")}</button>
        )}
      </div>
    </header>
  );
}
