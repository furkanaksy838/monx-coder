import { useEffect, useState } from "react";
import { Bar } from "@ui5/webcomponents-react/Bar";
import { BusyIndicator } from "@ui5/webcomponents-react/BusyIndicator";
import { Button } from "@ui5/webcomponents-react/Button";
import { Dialog } from "@ui5/webcomponents-react/Dialog";
import { Input } from "@ui5/webcomponents-react/Input";
import { Label } from "@ui5/webcomponents-react/Label";
import { MessageStrip } from "@ui5/webcomponents-react/MessageStrip";
import { Tag } from "@ui5/webcomponents-react/Tag";
import { Text } from "@ui5/webcomponents-react/Text";
import { TextArea } from "@ui5/webcomponents-react/TextArea";
import { Title } from "@ui5/webcomponents-react/Title";
import type { DeveloperServices, NameCheck, NamingRule } from "./contracts";
import { PackagePicker, rememberPackage, recentPackages } from "./PackagePicker";

const value = (e: unknown) => ((e as { target: { value?: string } }).target.value || "");
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * "Yeni geliştirme" (hand-over "Paket sorusu (modelden önce)"): the package is asked before the model is called;
 * the request then goes to the chat with it, and the model starts with the object plan.
 */
export function NewDevelopmentDialog({
  services,
  onStart,
  onClose,
}: {
  services: DeveloperServices;
  onStart: (pkg: string, request: string) => void;
  onClose: () => void;
}) {
  const [pkg, setPkg] = useState(recentPackages()[0] || "");
  const [text, setText] = useState("");
  const ready = /^\$?[A-Z0-9_/]{1,30}$/.test(pkg) && text.trim().length >= 5;
  return (
    <Dialog
      open
      className="transport-dialog"
      accessibleName="Yeni geliştirme"
      onClose={onClose}
      header={
        <div className="transport-dialog-head">
          <Title level="H4">Yeni geliştirme</Title>
          <Text className="transport-dialog-hint">Önce paket, sonra istek; ardından nesne planı gelir.</Text>
        </div>
      }
      footer={
        <Bar
          design="Footer"
          endContent={
            <>
              <Button
                design="Emphasized"
                disabled={!ready}
                onClick={() => {
                  rememberPackage(pkg);
                  onStart(pkg, text.trim());
                }}
              >
                Planla
              </Button>
              <Button design="Transparent" onClick={onClose}>
                İptal
              </Button>
            </>
          }
        />
      }
    >
      <div className="transport-dialog-body">
        <div className="transport-dialog-form">
          <Label for="newdev-package" required showColon>
            Hangi pakette geliştirilsin
          </Label>
          <PackagePicker id="newdev-package" value={pkg} onChange={setPkg} services={services} />
        </div>
        <div className="transport-dialog-form">
          <Label for="newdev-text" required showColon>
            Ne geliştirilsin
          </Label>
          <TextArea
            id="newdev-text"
            value={text}
            rows={4}
            maxlength={2000}
            placeholder="ör. Açık satış siparişlerini müşteri ve tarih aralığına göre listeleyen, ALV'li bir rapor"
            onInput={(e) => setText(value(e))}
          />
        </div>
        <MessageStrip design="Information" hideCloseButton>
          Model önce yapıyı ve nesne adlarını planlar; plan onaylanmadan kod yazılmaz, Uygula&apos;ya kadar SAP&apos;de
          hiçbir şey yaratılmaz.
        </MessageStrip>
      </div>
    </Dialog>
  );
}

/** A name in ABAP source as an identifier (not part of a longer name), in any case. */
export function renameInSource(source: string, from: string, to: string): { text: string; count: number } {
  const escaped = from.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  let count = 0;
  const text = source.replace(new RegExp(`(?<![A-Za-z0-9_/])${escaped}(?![A-Za-z0-9_/])`, "gi"), (hit) => {
    count++;
    return hit === hit.toLowerCase() ? to.toLowerCase() : to.toUpperCase();
  });
  return { text, count };
}

/**
 * Renaming an object of the working copy (hand-over "Ad değişikliği"): no code is written again; the name changes
 * in every file where it stands as an identifier (INCLUDE, CALL FUNCTION, class references, REPORT …), and SAP
 * checks the new name first.
 */
export function RenameDialog({
  objects,
  pkg,
  services,
  files,
  onRename,
  onClose,
}: {
  objects: { type: string; name: string; existing: boolean }[];
  pkg: string;
  services: DeveloperServices;
  files: { path: string; content: string }[];
  onRename: (from: string, to: string) => void;
  onClose: () => void;
}) {
  const candidates = objects.filter((o) => !o.existing);
  const [from, setFrom] = useState(candidates[0]?.name || "");
  const [to, setTo] = useState("");
  const [check, setCheck] = useState<NameCheck | null>(null);
  const [error, setError] = useState("");
  const type = candidates.find((o) => o.name === from)?.type || "PROG";
  useEffect(() => {
    setCheck(null);
    const name = to.trim().toUpperCase();
    if (!/^[A-Z0-9_/]{1,40}$/.test(name) || !services.validateNames) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      services
        .validateNames!({ package: pkg, objects: [{ type: type === "INCL" ? "PROG" : type, name, new: true }] }, controller.signal)
        .then((answer) => setCheck(answer.rows[0] || null))
        .catch((e) => !controller.signal.aborted && setError(errText(e)));
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [to, from, pkg, type, services]);
  const uses = from ? files.reduce((n, f) => n + renameInSource(f.content, from, "X").count, 0) : 0;
  const ready = !!from && !!check && check.name === to.trim().toUpperCase() && check.ok && !objects.some((o) => o.name === check.name);
  return (
    <Dialog
      open
      className="transport-dialog"
      accessibleName="Nesnenin adını değiştir"
      onClose={onClose}
      header={
        <div className="transport-dialog-head">
          <Title level="H4">Adı değiştir</Title>
          <Text className="transport-dialog-hint">Kod yeniden yazılmaz; ad her yerde değişir.</Text>
        </div>
      }
      footer={
        <Bar
          design="Footer"
          endContent={
            <>
              <Button design="Emphasized" disabled={!ready} onClick={() => onRename(from, to.trim().toUpperCase())}>
                Değiştir
              </Button>
              <Button design="Transparent" onClick={onClose}>
                İptal
              </Button>
            </>
          }
        />
      }
    >
      <div className="transport-dialog-body">
        {!candidates.length ? (
          <MessageStrip design="Information" hideCloseButton>
            Bu çalışma kopyasında yeni nesne yok; mevcut nesnelerin adı değiştirilmez.
          </MessageStrip>
        ) : (
          <>
            <div className="transport-dialog-form">
              <Label for="rename-from" showColon>
                Nesne
              </Label>
              <select id="rename-from" className="apply-select" value={from} onChange={(e) => setFrom(e.target.value)}>
                {candidates.map((o) => (
                  <option key={o.name} value={o.name}>{`${o.type} ${o.name}`}</option>
                ))}
              </select>
              <Text className="transport-dialog-hint">Çalışma kopyasında {uses} yerde geçiyor.</Text>
            </div>
            <div className="transport-dialog-form">
              <Label for="rename-to" required showColon>
                Yeni ad
              </Label>
              <Input
                id="rename-to"
                value={to}
                maxlength={40}
                valueState={check && check.name === to.trim().toUpperCase() && !check.ok ? "Negative" : "None"}
                valueStateMessage={
                  <div>
                    {check?.code === "naming_rule" ? `Kurala uymuyor. Kural: ${check.rule_text} Örnek: ${check.example}` : check?.message}
                  </div>
                }
                onInput={(e) => setTo(value(e).toUpperCase())}
              />
              {check && check.name === to.trim().toUpperCase() && check.ok && (
                <Tag design={check.code ? "Critical" : "Positive"}>{check.code ? check.message : "SAP kontrolü: uygun"}</Tag>
              )}
            </div>
          </>
        )}
        {error && (
          <MessageStrip design="Negative" hideCloseButton>
            {error}
          </MessageStrip>
        )}
      </div>
    </Dialog>
  );
}

const TEMPLATE =
  "Paket;Tür;Kalıp;Karakterler;Basamak;Kural metni;Örnek;Şiddet\n" +
  "ZSD*;PROG;ZSD_R_<NUM>;;3;SD raporları ZSD_R_ ve üç basamaklı numara;ZSD_R_001;Engel\n" +
  "ZSD*;CLAS;ZCL_SD_<DESC>;ABCDEFGHIJKLMNOPQRSTUVWXYZ_;;SD sınıfları ZCL_SD_ ile başlar;ZCL_SD_ORDER_READER;Engel\n";

/**
 * The customer's naming rules (hand-over "Kural dosyası"): what SAP holds (YMONX_NAMING) and, for a YMONX ADMIN
 * user, the upload of the file (CSV, one rule per row; the whole file replaces the old one, all or nothing).
 */
export function NamingRulesDialog({ services, onClose }: { services: DeveloperServices; onClose: () => void }) {
  const [rules, setRules] = useState<NamingRule[] | null>(null);
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [rowErrors, setRowErrors] = useState<{ row: number; message: string }[]>([]);
  const [done, setDone] = useState("");
  const load = () => {
    if (!services.namingRules) return;
    setBusy("Kurallar SAP'den okunuyor");
    services
      .namingRules("", AbortSignal.timeout(60000))
      .then((answer) => setRules(answer.rules))
      .catch((e) => setError(errText(e)))
      .finally(() => setBusy(""));
  };
  useEffect(load, []);
  async function upload() {
    setBusy("Kural dosyası SAP'ye yükleniyor");
    setError("");
    setRowErrors([]);
    setDone("");
    try {
      const answer = await services.uploadNamingRules!(content, AbortSignal.timeout(120000));
      if (answer.ok === false) setRowErrors(answer.errors || []);
      else {
        setDone(`${answer.loaded} kural yüklendi; eski dosyanın yerini aldı.`);
        setContent("");
        load();
      }
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <Dialog
      open
      className="transport-dialog plan-dialog"
      accessibleName="Adlandırma kuralları"
      onClose={onClose}
      header={
        <div className="transport-dialog-head">
          <Title level="H4">Adlandırma kuralları</Title>
          <Text className="transport-dialog-hint">Müşterinin kural dosyası (YMONX_NAMING); kod hiçbir kural taşımaz.</Text>
        </div>
      }
      footer={
        <Bar
          design="Footer"
          endContent={
            <>
              {services.uploadNamingRules && (
                <Button design="Emphasized" disabled={!content.trim() || !!busy} onClick={() => void upload()}>
                  Dosyayı yükle
                </Button>
              )}
              <Button design="Transparent" onClick={onClose}>
                Kapat
              </Button>
            </>
          }
        />
      }
    >
      <div className="transport-dialog-body">
        {busy && (
          <div className="transport-dialog-busy" role="status">
            <BusyIndicator active size="S" />
            <Text>{busy}…</Text>
          </div>
        )}
        {error && <MessageStrip design="Negative" hideCloseButton>{error}</MessageStrip>}
        {done && <MessageStrip design="Positive" hideCloseButton>{done}</MessageStrip>}
        {rowErrors.length > 0 && (
          <MessageStrip design="Negative" hideCloseButton>
            Dosya yüklenmedi (hepsi ya da hiçbiri):{" "}
            {rowErrors.map((r) => `satır ${r.row}: ${r.message}`).join(" · ")}
          </MessageStrip>
        )}
        {rules && !rules.length && (
          <MessageStrip design="Critical" hideCloseButton>
            Kural yok: adlarda yalnız SAP ad alanı kontrol ediliyor ve uyarı gösteriliyor.
          </MessageStrip>
        )}
        {rules && rules.length > 0 && (
          <table className="plan-table">
            <thead>
              <tr>
                <th>Paket</th>
                <th>Tür</th>
                <th>Kalıp</th>
                <th>Kural metni</th>
                <th>Örnek</th>
                <th>Şiddet</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r, i) => (
                <tr key={i}>
                  <td><code>{r.package}</code></td>
                  <td>{r.type}</td>
                  <td><code>{r.pattern}</code></td>
                  <td>{r.text}</td>
                  <td><code>{r.example}</code></td>
                  <td>{r.severity === "W" ? <Tag design="Critical">Uyarı</Tag> : <Tag design="Negative">Engel</Tag>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {services.uploadNamingRules && (
          <div className="transport-dialog-form">
            <Label for="rules-file" showColon>
              Yeni kural dosyası (CSV, ; ya da , ile; ilk satır başlık)
            </Label>
            <input
              id="rules-file"
              type="file"
              accept=".csv,.txt,.tsv"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) setContent(await file.text());
              }}
            />
            <TextArea value={content} rows={6} placeholder={TEMPLATE} onInput={(e) => setContent(value(e))} />
            <Button
              design="Transparent"
              icon="download"
              onClick={() => {
                const url = URL.createObjectURL(new Blob(["﻿" + TEMPLATE], { type: "text/csv;charset=utf-8" }));
                const a = Object.assign(document.createElement("a"), { href: url, download: "monx-adlandirma-kurallari.csv" });
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              Şablonu indir
            </Button>
            <Text className="transport-dialog-hint">
              Kalıpta tek değişken kısım: &lt;DESC&gt; (açıklama) ya da &lt;NUM&gt; (numara). Yükleme yalnız YMONX ADMIN
              yetkisiyle yapılır; SAP satırları ve örnekleri kontrol eder.
            </Text>
          </div>
        )}
      </div>
    </Dialog>
  );
}
