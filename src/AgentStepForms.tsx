import { useState } from "react";
import { Button } from "@ui5/webcomponents-react/Button";
import { CheckBox } from "@ui5/webcomponents-react/CheckBox";
import { Form } from "@ui5/webcomponents-react/Form";
import { FormItem } from "@ui5/webcomponents-react/FormItem";
import { Icon } from "@ui5/webcomponents-react/Icon";
import { Input } from "@ui5/webcomponents-react/Input";
import { Label } from "@ui5/webcomponents-react/Label";
import { Option } from "@ui5/webcomponents-react/Option";
import { SegmentedButton } from "@ui5/webcomponents-react/SegmentedButton";
import { SegmentedButtonItem } from "@ui5/webcomponents-react/SegmentedButtonItem";
import { Select } from "@ui5/webcomponents-react/Select";
import { TextArea } from "@ui5/webcomponents-react/TextArea";
import { TimePicker } from "@ui5/webcomponents-react/TimePicker";
import "@ui5/webcomponents-icons/dist/attachment.js";
import "@ui5/webcomponents-icons/dist/decline.js";
import "@ui5/webcomponents-icons/dist/accept.js";
import "@ui5/webcomponents-icons/dist/less.js";
import { cronTime, dailyCron, type AgentBlock, type AgentTask } from "./agent-mode";

/**
 * Ajan modu's step forms (10 Dec 2026), in Fiori's form layout (UI5 Form: labels in one column, fields in the other).
 * The mail step is the mail itself, as its recipient gets it: one tab for when the step before it brought data, one
 * for when it brought nothing (the attachment or the AI result shows inside the mail, the "no data" sentence under
 * the text). What is saved is the same notify config (to, subject, body, content, emptyText).
 */

const FORM = { layout: "S1 M1 L1 XL1", labelSpan: "S12 M3 L3 XL3" } as const;
const value = (e: { target: unknown }) => String((e.target as { value?: string }).value ?? "");

/** One line of what the business user asked for, ticked when the settings answer it (null: no check for it). */
export function requirementMet(line: string, kind: string, cfg: any): boolean | null {
  if (kind !== "notify" || !cfg) return null;
  const t = line.toLocaleLowerCase("tr");
  if (/kime|alıcı|@/.test(t)) return cfg.to?.kind === "email" ? (cfg.to.emails || []).some((e: string) => e.trim()) : !!cfg.to?.kind;
  if (/yoksa|boşsa|bulunamaz/.test(t) && cfg.content?.source) return !!String(cfg.emptyText || "").trim();
  if (/excel|dosya|\bek\b|ek:/.test(t)) return cfg.content?.as === "attachment";
  if (/konu/.test(t)) return !!String(cfg.subject || "").trim();
  return null;
}

export function Requirements({ text, kind, cfg }: { text: string; kind: string; cfg: any }) {
  const lines = text.split(/\n+/).map((x) => x.trim()).filter(Boolean);
  if (!lines.length) return <p className="ad-meta">—</p>;
  return (
    <ul className="agent-step-reqs">
      {lines.map((l, i) => {
        const met = requirementMet(l, kind, cfg);
        return (
          <li key={i} className={met === true ? "met" : met === false ? "open" : ""}>
            <Icon name={met === true ? "accept" : met === false ? "decline" : "less"} />
            <span>{l}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function TriggerForm({ cfg, setCfg }: { cfg: any; setCfg: (c: any) => void }) {
  const trig = cfg.trigger || {};
  const at = cronTime(trig.schedule?.cron);
  const schedule = (time: string, weekdays: boolean) =>
    setCfg({ ...cfg, trigger: { schedule: { cron: dailyCron(time, weekdays), timezone: "Europe/Istanbul" } } });
  const mode = trig.mail ? "mail" : trig.schedule ? "schedule" : "manual";
  return (
    <Form {...FORM} accessibleName="Başlangıç">
      <FormItem labelContent={<Label>Başlar</Label>}>
        <SegmentedButton accessibleName="Ne zaman başlar" onSelectionChange={(e) => {
          const item = e.detail.selectedItems?.[0] as HTMLElement | undefined;
          if (item?.dataset.mode === "manual") setCfg({ ...cfg, trigger: { manual: true } });
          else if (item?.dataset.mode === "mail") setCfg({ ...cfg, trigger: { mail: { address: trig.mail?.address || "" } } });
          else schedule(at?.time || "17:00", !!at?.weekdays);
        }}>
          <SegmentedButtonItem data-mode="manual" selected={mode === "manual"}>Elle</SegmentedButtonItem>
          <SegmentedButtonItem data-mode="schedule" selected={mode === "schedule"}>Zamanlı</SegmentedButtonItem>
          <SegmentedButtonItem data-mode="mail" selected={mode === "mail"}>E-posta gelince</SegmentedButtonItem>
        </SegmentedButton>
      </FormItem>
      {trig.mail && (
        <FormItem labelContent={<Label required>Gelen adres</Label>}>
          <Input value={trig.mail.address || ""} placeholder="+siparis ya da siparis@firma.com"
            onInput={(e) => setCfg({ ...cfg, trigger: { mail: { ...trig.mail, address: value(e).trim() } } })} />
        </FormItem>
      )}
      {trig.schedule && at && (
        <FormItem labelContent={<Label>Saat (Türkiye)</Label>}>
          <TimePicker value={at.time} formatPattern="HH:mm" onChange={(e) => schedule(String(e.detail.value || at.time), at.weekdays)} />
        </FormItem>
      )}
      {trig.schedule && at && (
        <FormItem labelContent={<Label>Günler</Label>}>
          <CheckBox text="Yalnız hafta içi" checked={at.weekdays} onChange={(e) => schedule(at.time, (e.target as any).checked)} />
        </FormItem>
      )}
      {trig.schedule && !at && (
        <FormItem labelContent={<Label>Takvim</Label>}><span>{trig.schedule.cron} (Gelişmiş'te değiştirin)</span></FormItem>
      )}
    </Form>
  );
}

export function AiForm({ cfg, setCfg, inputs }: { cfg: any; setCfg: (c: any) => void; inputs: AgentBlock[] }) {
  return (
    <Form {...FORM} accessibleName="Yapay zekâ adımı">
      <FormItem labelContent={<Label required>Gelen veri</Label>}>
        <Select onChange={(e) => setCfg({ ...cfg, input: (e.detail.selectedOption as any)?.value || "" })}>
          <Option value="" selected={!cfg.input}>— seçin —</Option>
          {inputs.map((b) => (
            <Option key={b.id} value={b.id} selected={cfg.input === b.id}>
              {b.type === "start" ? "Gelen e-posta" : `SAP okuma: ${b.business.name || b.id}`}</Option>
          ))}
        </Select>
      </FormItem>
      <FormItem labelContent={<Label required>Ne yapacak</Label>}>
        <TextArea rows={4} value={cfg.instruction || ""} placeholder="ör. Dumpları açıklama ve kritiklik sütunlarıyla bir tablo yap."
          onInput={(e) => setCfg({ ...cfg, instruction: value(e) })} />
      </FormItem>
      <FormItem labelContent={<Label>Gönderilecek alanlar</Label>}>
        <Input value={(cfg.fields || []).join(", ")} placeholder="Boş: gelen verinin bütün alanları"
          onInput={(e) => setCfg({ ...cfg, fields: value(e).split(/[,;\s]+/).filter(Boolean) })} />
      </FormItem>
    </Form>
  );
}

export function ClassMethodForm({ cfg, setCfg }: { cfg: any; setCfg: (c: any) => void }) {
  return (
    <Form {...FORM} accessibleName="İş sınıfı metodu">
      <FormItem labelContent={<Label required>Sınıf</Label>}>
        <Input value={cfg.class || ""} onInput={(e) => setCfg({ ...cfg, class: value(e).toUpperCase() })} />
      </FormItem>
      <FormItem labelContent={<Label required>Metot (işlem)</Label>}>
        <Input value={cfg.method || ""} onInput={(e) => setCfg({ ...cfg, method: value(e) })} />
      </FormItem>
    </Form>
  );
}

/**
 * The mail as its recipient gets it. sources: the data before it (AI results go under the text, SAP reads as an
 * Excel file); other channels and recipients (SAP users, the owner, Teams) stay under Gelişmiş.
 */
export function MailCompose({ cfg, setCfg, sources }: { cfg: any; setCfg: (c: any) => void; sources: AgentBlock[] }) {
  const [tab, setTab] = useState<"data" | "empty">("data");
  const src = sources.find((b) => b.id === cfg.content?.source);
  const attach = (b: AgentBlock | undefined) => setCfg({ ...cfg, content: !b ? undefined : b.type === "ai"
    ? { source: b.id, as: "text" } : { source: b.id, as: "attachment", title: b.business.name || b.id } });
  const email = (cfg.channel || "email") === "email";
  const empty = tab === "empty" && !!src;
  const what = src?.business.name || "";
  return (
    <div className="agent-mail">
      {src && (
        <SegmentedButton accessibleName="Hangi mail" onSelectionChange={(e) => {
          const item = e.detail.selectedItems?.[0] as HTMLElement | undefined;
          setTab(item?.dataset.tab === "empty" ? "empty" : "data");
        }}>
          <SegmentedButtonItem data-tab="data" selected={tab === "data"}>Kayıt varsa giden mail</SegmentedButtonItem>
          <SegmentedButtonItem data-tab="empty" selected={tab === "empty"}>Kayıt yoksa giden mail</SegmentedButtonItem>
        </SegmentedButton>
      )}
      <div className="agent-mail-sheet">
        <Form {...FORM} accessibleName="Mail">
          <FormItem labelContent={<Label required>Kime</Label>}>
            {email && !["sender", "data"].includes(cfg.to?.kind) ? (
              <Input value={(cfg.to?.kind === "email" ? cfg.to.emails || [] : []).join(", ")} placeholder="ad@firma.com, ..." readonly={empty}
                onInput={(e) => setCfg({ ...cfg, to: { kind: "email", emails: value(e).split(/[,;]/).map((x) => x.trim()) } })} />
            ) : (
              <span>{cfg.to?.kind === "sender" ? "Maili gönderen" : cfg.to?.kind === "owner" ? "Ajan sahibi"
                : cfg.to?.kind === "users" ? (cfg.to.users || []).join(", ") : "—"} (Gelişmiş)</span>
            )}
          </FormItem>
          <FormItem labelContent={<Label required>Konu</Label>}>
            <Input value={cfg.subject || ""} readonly={empty} onInput={(e) => setCfg({ ...cfg, subject: value(e) })} />
          </FormItem>
        </Form>
        <TextArea className="agent-mail-body" rows={5} value={cfg.body || ""} readonly={empty} accessibleName="Metin"
          placeholder="Merhaba, bugün alınan dumplar ektedir." onInput={(e) => setCfg({ ...cfg, body: value(e) })} />
        {!empty && src?.type === "ai" && (
          <div className="agent-mail-part">
            <span>"{what}" sonucu burada, metnin altında gider.</span>
            <Button design="Transparent" icon="decline" tooltip="Sonucu çıkar" onClick={() => attach(undefined)} />
          </div>
        )}
        {!empty && src && src.type !== "ai" && (
          <div className="agent-mail-file">
            <Icon name="attachment" />
            <span>{(cfg.content?.title || what) + ".xlsx"}</span>
            <span className="ad-meta">"{what}" kayıtları</span>
            <Button design="Transparent" icon="decline" tooltip="Eki çıkar" onClick={() => attach(undefined)} />
          </div>
        )}
        {empty && (
          <TextArea className="agent-mail-empty" rows={2} value={cfg.emptyText || ""} accessibleName="Kayıt yoksa yazılacak"
            placeholder="Bugün kayıt bulunamadı." onInput={(e) => setCfg({ ...cfg, emptyText: value(e) })} />
        )}
        {!src && sources.length > 0 && (
          <div className="agent-mail-add">
            {sources.map((b) => (
              <Button key={b.id} design="Transparent" icon="attachment" onClick={() => attach(b)}>
                {b.type === "ai" ? `"${b.business.name || b.id}" sonucunu ekle` : `"${b.business.name || b.id}" kayıtlarını Excel ekle`}</Button>
            ))}
          </div>
        )}
      </div>
      {empty && <p className="ad-meta">Kayıt yoksa ek gitmez; metnin altına bu cümle yazılır.</p>}
    </div>
  );
}


// ---- Ajan modu, read only (11 Dec 2026, Furkan: "asıl kontroller çizim ekranında; geliştirici yalnız okusun, yazılacak
// metodun adını değiştirebilsin"): every step as the build made it from the drawing ---------------------------------
const OPS: Record<string, string> = { ">": "büyükse", ">=": "büyük ya da eşitse", "<": "küçükse", "<=": "küçük ya da eşitse",
  "=": "eşitse", "!=": "eşit değilse", contains: "içeriyorsa", is_empty: "boşsa", not_empty: "doluysa",
  is_true: "doğruysa", is_false: "yanlışsa", in: "şunlardan biriyse" };

function blockName(task: AgentTask, id: string): string {
  return task.document?.blocks.find((b) => b.id === id)?.business.name || id;
}

/** "{{steps.extract.tutar}}" / "steps.extract.tutar" -> "Sipariş bilgisini çıkar › tutar" */
export function refLabel(task: AgentTask, ref: string): string {
  const one = (id: string, f: string) => `${id === "start" || task.document?.blocks.find((b) => b.id === id)?.type === "start"
    ? "Gelen e-posta" : blockName(task, id)} › ${f}`;
  return String(ref || "").replace(/\{\{\s*steps\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_]+)\s*\}\}/g, (_m, id, f) => `[${one(id, f)}]`)
    .replace(/^steps\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_]+)$/, (_m, id, f) => one(id, f));
}

function Rows({ rows, name }: { rows: [string, string | undefined | null][]; name: string }) {
  return (
    <Form {...FORM} accessibleName={name}>
      {rows.filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => (
        <FormItem key={k} labelContent={<Label>{k}</Label>}><span className="agent-step-value">{v}</span></FormItem>
      ))}
    </Form>
  );
}

function recipients(to: any): string {
  if (!to) return "";
  if (to.kind === "sender") return "Maili gönderen";
  if (to.kind === "owner") return "Ajan sahibi";
  if (to.kind === "data") return `Veriden (${to.field || ""})`;
  if (to.kind === "users") return (to.users || []).join(", ");
  return (to.emails || []).join(", ");
}

export function StepView({ kind, cfg, task }: { kind: string; cfg: any; task: AgentTask }) {
  if (!cfg) return null;
  if (kind === "trigger") {
    const t = cfg.trigger || {};
    const at = cronTime(t.schedule?.cron);
    const when = t.mail ? `E-posta gelince (${t.mail.address || "adres yok"})`
      : t.schedule ? (at ? `Her ${at.weekdays ? "iş günü" : "gün"} ${at.time}` : t.schedule.cron) : "Elle";
    return <Rows name="Başlangıç" rows={[["Başlar", when]]} />;
  }
  if (kind === "ai_task") {
    const task_ = cfg.task === "fill"
      ? "Bilgileri al: " + (cfg.form || []).map((f: any) => `${f.label || f.name} (${f.name})`).join(", ")
      : cfg.task === "summarize" ? "Özetle" : cfg.task;
    const input = blockName(task, cfg.input || "");
    return <Rows name="Yapay zekâ" rows={[["Gelen veri", cfg.input ? (task.document?.blocks.find((b) => b.id === cfg.input)?.type === "start"
      ? "Gelen e-posta" : input) : "—"], ["Görev", task_], ["Talimat", cfg.instruction]]} />;
  }
  if (kind === "condition") {
    const c = cfg.condition || {};
    return <Rows name="Karar" rows={[["Koşul", `${refLabel(task, c.left)} ${c.right ?? ""} ${OPS[c.op] || c.op || ""}`.replace(/\s+/g, " ")],
      ["Evet", "koşul sağlanırsa"], ["Hayır", "sağlanmazsa"]]} />;
  }
  if (kind === "approval" || kind === "request") {
    return <Rows name="Onay" rows={[["Onaylayan", (cfg.approvers || []).join(", ") || cfg.role || "—"],
      ["Süre", cfg.timeoutHours ? `${cfg.timeoutHours} saat` : ""], ["Konu", cfg.message]]} />;
  }
  if (kind === "notify") {
    const c = cfg.content;
    const sent = !c ? "" : c.as === "attachment" ? `${c.title || blockName(task, c.source)}.xlsx (${blockName(task, c.source)})`
      : c.as === "text" ? `"${blockName(task, c.source)}" sonucu, metnin altında` : "";
    return <Rows name="Mail" rows={[["Kime", recipients(cfg.to)], ["Konu", refLabel(task, cfg.subject || "")], ["Metin", cfg.body],
      ["Gönderilen", sent], ["Kayıt yoksa", cfg.emptyText]]} />;
  }
  return <pre className="agent-step-value">{JSON.stringify(cfg, null, 2)}</pre>;
}

/** An SAP read or write: the business class's method. Only its name is the developer's to change. */
export function MethodView({ cfg, setCfg, task }: { cfg: any; setCfg: (c: any) => void; task: AgentTask }) {
  const input = Object.entries(cfg.input || {}) as [string, string][];
  return (
    <Form {...FORM} accessibleName="İş sınıfı metodu">
      <FormItem labelContent={<Label>Sınıf</Label>}><span className="agent-step-value">{cfg.class}</span></FormItem>
      <FormItem labelContent={<Label required>Metot</Label>}>
        <Input value={cfg.method || ""} onInput={(e) => setCfg({ ...cfg, method: value(e).replace(/[^A-Za-z0-9_]/g, "").slice(0, 30) })} />
      </FormItem>
      <FormItem labelContent={<Label>Girdi</Label>}>
        <span className="agent-step-value">{input.length ? input.map(([k, v]) => `${k} ← ${refLabel(task, v).replace(/^\[|\]$/g, "")}`).join("\n") : "—"}</span>
      </FormItem>
    </Form>
  );
}
