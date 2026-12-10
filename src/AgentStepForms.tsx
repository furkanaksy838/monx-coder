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
import { cronTime, dailyCron, type AgentBlock } from "./agent-mode";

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
