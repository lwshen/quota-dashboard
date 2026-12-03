import { localizeFieldLabel } from "@/shared/format";
import { localizeSource, translator, type Lang, type MessageKey } from "@/shared/i18n";

/** Translate app-generated diagnostics at display time, preserving upstream detail and HTTP status. */
export function localizeError(text: string, lang: Lang): string {
  if (lang === "zh") return text;
  const status = / (\(\d{3}\))$/.exec(text);
  const detail = status ? text.slice(0, status.index) : text;
  const t = translator(lang);

  function translateDetail(message: string): string {
    const exact = localizeSource(message, lang);
    if (exact !== message) return exact;
    const fieldType = /^(\w+) 必须是(字符串|一个凭据对象)$/.exec(message);
    if (fieldType) return t(fieldType[2] === "字符串" ? "error.fieldString" : "error.fieldObject", { field: fieldType[1]! });
    if (message.startsWith("请填写 ")) return t("cred.fieldRequired", { label: localizeFieldLabel(message.slice(4), lang) });
    for (const [prefix, key] of [
      ["Base URL 不被接受: ", "error.baseUrl"],
      ["无法解析主机: ", "error.hostLookup"],
      ["主机解析到私有地址: ", "error.privateAddress"],
      ["agy 返回错误：", "error.agy"],
    ] as const) {
      if (message.startsWith(prefix)) {
        const rest = message.slice(prefix.length);
        return t(key, { detail: key === "error.baseUrl" ? translateDetail(rest) : rest });
      }
    }
    return message;
  }

  return translateDetail(detail) + (status ? status[0] : "");
}

// Keep message keys and raw diagnostics in component state. A language switch can
// then re-render existing feedback, including requests that completed after the switch.
export type FeedbackText = string | { key: MessageKey; vars?: Record<string, FeedbackText> };

export function renderFeedback(message: FeedbackText, lang: Lang): string {
  if (typeof message === "string") return localizeError(message, lang);
  const vars = Object.fromEntries(Object.entries(message.vars ?? {}).map(([key, value]) => [key, renderFeedback(value, lang)]));
  return translator(lang)(message.key, vars);
}

export function errorFeedback(error: unknown, fallback: MessageKey): FeedbackText {
  return error instanceof Error && error.message ? error.message : { key: fallback };
}
