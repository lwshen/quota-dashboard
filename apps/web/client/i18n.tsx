"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { htmlLang, LANG_STORAGE_KEY, langFromTag, resolveLang, translator, type Lang, type LangPref, type Translate } from "@/shared/i18n";

interface I18nValue {
  /** Language currently rendered. */
  lang: Lang;
  /** User preference; "auto" follows the browser / OS language. */
  pref: LangPref;
  setPref: (pref: LangPref) => void;
  t: Translate;
}

// Components rendered without a provider (server tests, isolated renders) keep the
// dashboard's historical Chinese UI.
const I18nContext = createContext<I18nValue>({ lang: "zh", pref: "auto", setPref: () => {}, t: translator("zh") });

function browserLang(): Lang | null {
  if (typeof navigator === "undefined") return null;
  return langFromTag(navigator.languages?.[0] ?? navigator.language);
}

function persist(pref: LangPref) {
  // The cookie lets the server render the chosen language on first paint (no flash);
  // localStorage mirrors it for client-only reads. "auto" clears both overrides.
  const maxAge = pref === "auto" ? 0 : 60 * 60 * 24 * 365;
  document.cookie = `${LANG_STORAGE_KEY}=${pref === "auto" ? "" : pref}; path=/; max-age=${maxAge}; samesite=lax`;
  try {
    if (pref === "auto") localStorage.removeItem(LANG_STORAGE_KEY);
    else localStorage.setItem(LANG_STORAGE_KEY, pref);
  } catch {
    // storage can be unavailable (private mode); the cookie still applies
  }
}

export function I18nProvider({ initialPref, initialLang, children }: {
  initialPref: LangPref; initialLang: Lang; children: ReactNode;
}) {
  // First client render must match the server-resolved language to avoid a hydration mismatch.
  const [pref, setPrefState] = useState<LangPref>(initialPref);
  const [lang, setLang] = useState<Lang>(initialLang);

  // In AUTO mode the server only saw Accept-Language; reconcile with navigator.language after mount.
  useEffect(() => {
    if (pref === "auto") setLang(resolveLang("auto", browserLang()));
  }, [pref]);

  useEffect(() => {
    document.documentElement.lang = htmlLang(lang);
  }, [lang]);

  const setPref = useCallback((next: LangPref) => {
    persist(next);
    setPrefState(next);
    setLang(resolveLang(next, browserLang()));
  }, []);

  const value = useMemo(() => ({ lang, pref, setPref, t: translator(lang) }), [lang, pref, setPref]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}
