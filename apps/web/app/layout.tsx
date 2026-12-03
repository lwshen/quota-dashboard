import "./globals.css";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cookies, headers } from "next/headers";
import localFont from "next/font/local";
import { I18nProvider } from "@/client/i18n";
import { htmlLang, isLang, LANG_STORAGE_KEY, langFromAcceptLanguage, resolveLang, translator, type LangPref } from "@/shared/i18n";

// Latin glyphs come from these self-hosted fonts; CJK falls back to the system stack in globals.css
// (bundling a CJK web font would add megabytes for no legibility gain).
const ibmPlexSans = localFont({
  src: "./fonts/ibm-plex-sans-latin.woff2",
  weight: "400 700",
  variable: "--font-plex-sans",
  display: "swap",
});

const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-latin.woff2",
  weight: "400 700",
  variable: "--font-jetbrains-mono",
  display: "swap",
});

// Applies the persisted theme before first paint to avoid a flash of the default theme.
const THEME_INIT = `(function(){try{var t=localStorage.getItem('qd-theme');if(t!=='light'&&t!=='dark')t='dark';document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme='dark';}})();`;

async function requestLanguage() {
  // Resolve the language on the server so the first paint is already in the right language:
  // an explicit choice (cookie) wins, otherwise the browser's Accept-Language decides.
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const stored = cookieStore.get(LANG_STORAGE_KEY)?.value;
  const pref: LangPref = isLang(stored) ? stored : "auto";
  const lang = resolveLang(pref, langFromAcceptLanguage(headerStore.get("accept-language")));

  return { pref, lang };
}

export async function generateMetadata(): Promise<Metadata> {
  const { lang } = await requestLanguage();
  return {
    title: "Quota Dashboard",
    description: translator(lang)("header.subtitle"),
    icons: { icon: "/brand/quota-mark.png", apple: "/brand/quota-mark.png" },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { pref, lang } = await requestLanguage();
  return (
    <html lang={htmlLang(lang)} data-theme="dark" className={`${ibmPlexSans.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      <body>
        <I18nProvider initialPref={pref} initialLang={lang}>{children}</I18nProvider>
      </body>
    </html>
  );
}
