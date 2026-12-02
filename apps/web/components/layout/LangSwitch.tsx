"use client";

import { useI18n } from "@/client/i18n";
import type { LangPref } from "@/shared/i18n";

const OPTIONS: { pref: LangPref; label: string; mono: boolean }[] = [
  { pref: "auto", label: "AUTO", mono: true },
  { pref: "zh", label: "中文", mono: false },
  { pref: "en", label: "EN", mono: true },
];

/** AUTO | 中文 | EN segmented switch. Reused in the header and every dialog header,
 *  because a modal <dialog> makes the page header inert. */
export function LangSwitch({ size = "md" }: { size?: "sm" | "md" }) {
  const { lang, pref, setPref, t } = useI18n();
  return (
    <div className={`langswitch langswitch-${size}`} role="group" aria-label={t("lang.group")}>
      {OPTIONS.map((option) => {
        // In AUTO mode the resolved language gets a quieter highlight so users see what AUTO picked.
        const resolved = pref === "auto" && option.pref === lang;
        return (
          <button key={option.pref} type="button" className={option.mono ? "mono" : undefined}
            aria-pressed={pref === option.pref} data-resolved={resolved || undefined}
            title={option.pref === "auto" ? t("lang.auto") : undefined}
            onClick={() => setPref(option.pref)}>
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
