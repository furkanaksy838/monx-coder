import { useState } from "react";
import "./plan-card.css";

export type AskField = {
  key: string;
  label: string;
  kind: "text" | "select" | "multiselect";
  required: boolean;
  placeholder: string;
  options: string[];
};
export type AskState = "open" | "answered" | "cancelled";

/** The message an answered card sends: the title, then one "- label: value" line per field. */
export function askAnswerText(title: string, fields: AskField[], values: Record<string, string[]>): string {
  return `${title}:\n` + fields
    .map((f) => `- ${f.label}: ${(values[f.key] || []).filter(Boolean).join(", ") || "(boş)"}`)
    .join("\n");
}

/**
 * The question card (27 Nov 2026, the user: "always as boxes, not all at once"): what monX needs from the user comes
 * as a small form, one step per card. Examples stay placeholders; the user's answer goes back to the chat.
 */
export function AskCard({ title, intro, fields, state, result, onSend, onCancel }: {
  title: string;
  intro: string;
  fields: AskField[];
  state: AskState;
  result?: string;
  onSend: (values: Record<string, string[]>) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<Record<string, string[]>>({});
  const [filter, setFilter] = useState<Record<string, string>>({});
  if (state !== "open")
    return (
      <div className={`mxc mxc-closed ${state === "answered" ? "approved" : "rejected"}`}>
        <div className="mxc-head">
          <div className="mxc-title">
            <span className="codicon codicon-question mxc-title-icon new" />
            <span className="mxc-title-name">{title}</span>
          </div>
          <span className={`mxc-badge ${state === "answered" ? "ok" : "off"}`}>
            <span className={`codicon ${state === "answered" ? "codicon-check" : "codicon-close"}`} />
            {state === "answered" ? "Cevaplandı" : "Vazgeçildi"}
          </span>
        </div>
        {state === "answered" && result && <div className="mxc-summary">{result}</div>}
      </div>
    );
  const set = (key: string, next: string[]) => setValues((v) => ({ ...v, [key]: next }));
  const missing = fields.filter((f) => f.required && !(values[f.key] || []).some((x) => x.trim()));
  const send = () => {
    if (missing.length) return;
    onSend(Object.fromEntries(fields.map((f) => [f.key, (values[f.key] || []).map((x) => x.trim()).filter(Boolean)])));
  };
  return (
    <div className="mxc" role="group" aria-label={title}>
      <div className="mxc-head">
        <div className="mxc-title">
          <span className="codicon codicon-question mxc-title-icon new" />
          <span className="mxc-title-name">{title}</span>
        </div>
      </div>
      {intro && <div className="mxc-summary">{intro}</div>}
      {fields.map((f, i) => (
        <div key={f.key} className="mxc-field">
          <span className="mxc-label">{f.label}{f.required ? "" : " (isteğe bağlı)"}</span>
          {f.kind === "text" && (
            <input className="mxc-input" autoFocus={i === 0} value={(values[f.key] || [""])[0]} placeholder={f.placeholder}
              aria-label={f.label} onChange={(e) => set(f.key, [e.target.value])}
              onKeyDown={(e) => e.key === "Enter" && send()} />
          )}
          {f.kind === "select" && (
            <div className="mxc-choices" role="radiogroup" aria-label={f.label}>
              {f.options.map((o) => (
                <button key={o} type="button" role="radio" aria-checked={(values[f.key] || [])[0] === o}
                  className={`mxc-choice ${(values[f.key] || [])[0] === o ? "on" : ""}`} onClick={() => set(f.key, [o])}>
                  {o}
                </button>
              ))}
            </div>
          )}
          {f.kind === "multiselect" && (
            <div className="mxc-multi">
              {f.options.length > 8 && (
                <input className="mxc-input" placeholder="Süz…" value={filter[f.key] || ""} aria-label={`${f.label} süz`}
                  onChange={(e) => setFilter((x) => ({ ...x, [f.key]: e.target.value }))} />
              )}
              <div className="mxc-multi-list">
                {f.options
                  .filter((o) => !filter[f.key] || o.toUpperCase().includes(filter[f.key].toUpperCase()))
                  .map((o) => {
                    const on = (values[f.key] || []).includes(o);
                    return (
                      <label key={o} className={`mxc-check mxc-multi-row ${on ? "on" : ""}`}>
                        <input type="checkbox" checked={on}
                          onChange={() => set(f.key, on ? (values[f.key] || []).filter((x) => x !== o) : [...(values[f.key] || []), o])} />
                        {o}
                      </label>
                    );
                  })}
              </div>
              <span className="mxc-muted">{(values[f.key] || []).length} seçili</span>
            </div>
          )}
        </div>
      ))}
      <div className="mxc-actions">
        <button className="mxc-btn approve" disabled={missing.length > 0} onClick={send}
          title={missing.length ? `Boş: ${missing.map((f) => f.label).join(", ")}` : "Cevabı gönder"}>
          <span className="codicon codicon-send" /> Gönder
        </button>
        <button className="mxc-ghost" onClick={onCancel}><span className="codicon codicon-close" /> Vazgeç</button>
      </div>
    </div>
  );
}
