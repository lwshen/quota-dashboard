"use client";

import { useRef, useState } from "react";
import { useI18n } from "@/client/i18n";
import { errorFeedback, renderFeedback, type FeedbackText } from "@/shared/feedback";
import { MAX_CREDENTIAL_IMPORT_BYTES, parseCredentialJson, type JsonCredentialProvider } from "@/shared/credential-import";

export function CredentialJsonImport({ provider, busy, onBusyChange, onImported }: {
  provider: JsonCredentialProvider;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onImported: (fields: Record<string, string>) => void;
}) {
  const { lang, t } = useI18n();
  const [method, setMethod] = useState<"file" | "text">("file");
  const [source, setSource] = useState("");
  const [error, setError] = useState<FeedbackText | null>(null);
  const reading = useRef(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const path = provider === "claude"
    ? "~/.claude/.credentials.json"
    : "~/.codex/auth.json";
  const placeholder = provider === "claude"
    ? '{"claudeAiOauth":{"accessToken":"…","refreshToken":"…"}}'
    : '{"tokens":{"access_token":"…","refresh_token":"…","account_id":"…"}}';
  const id = `${provider}-json-import`;

  function apply(source: string) {
    const fields = parseCredentialJson(provider, source);
    onImported(fields);
    setSource("");
    setError(null);
  }

  return <section className="import-box" aria-labelledby={`${id}-title`}>
    <div className="import-head">
      <div className="import-copy">
        <h3 id={`${id}-title`} className="mono">{t("json.title")} :: {path}</h3>
        <p id={`${id}-help`}>{t("json.help", { path })}</p>
      </div>
      <div className="chip-row" role="group" aria-label={t("json.methods")}>
        {([{ key: "file", label: t("json.file") }, { key: "text", label: t("json.paste") }] as const).map((item) =>
          <button type="button" key={item.key} className="chip mono" aria-pressed={method === item.key} disabled={busy}
            onClick={() => { setMethod(item.key); setError(null); }}>{item.label}</button>)}
      </div>
    </div>
    {method === "file" ? <div className="field-block">
      <label className="field-label mono" htmlFor={`${id}-file`}>{t("json.fileLabel")}</label>
      <input id={`${id}-file`} className="input input-file" type="file" accept=".json,application/json" disabled={busy}
        aria-invalid={!!error} aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
        onChange={async (event) => {
          const input = event.currentTarget, file = input.files?.[0];
          if (!file || busy || reading.current) return;
          reading.current = true;
          setError(null);
          onBusyChange(true);
          try {
            if (file.size > MAX_CREDENTIAL_IMPORT_BYTES) { setError({ key: "json.tooLarge" }); return; }
            apply(await file.text());
          } catch (e) { setError(errorFeedback(e, "json.readFailed")); }
          finally { input.value = ""; reading.current = false; onBusyChange(false); }
        }} />
    </div> : <div className="field-block">
      <label className="field-label mono" htmlFor={`${id}-text`}>{t("json.textLabel")}</label>
      <textarea ref={textarea} id={`${id}-text`} className="input textarea mono" rows={4} value={source}
        disabled={busy} autoComplete="off" spellCheck={false} autoCapitalize="off"
        placeholder={placeholder}
        aria-invalid={!!error} aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
        onChange={(event) => { setSource(event.target.value); setError(null); }} />
      <div className="row-end">
        <button type="button" className="btn mono" disabled={busy || !source.trim()} onClick={() => {
          if (busy || reading.current) return;
          try { apply(source); }
          catch (e) { setError(errorFeedback(e, "json.parseFailed")); textarea.current?.focus(); }
        }}>{t("json.apply")}</button>
      </div>
    </div>}
    {error && <p className="field-error" id={`${id}-error`} role="alert">{renderFeedback(error, lang)}</p>}
  </section>;
}
