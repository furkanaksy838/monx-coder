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
import { Title } from "@ui5/webcomponents-react/Title";
import type { ApplyObject, ApplyResult, DeveloperServices, TransportOptions } from "./contracts";
import { orderRequests, rememberRequest, requestLabel } from "./requests";

const NEW = "__new__";
const value = (e: unknown) => ((e as { target: { value?: string } }).target.value || "");

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** The approval hash of an apply: the brain (MinraTools.apply_hash) and YCL_MONX_APPLY compute the same. */
export async function applyHash(request: string, objects: ApplyObject[], inactive = false): Promise<string> {
  let text = `${inactive ? "monx-apply-v1-inactive" : "monx-apply-v1"}\n${request}\n`;
  for (const o of objects) text += `${o.type}\t${o.name}\t${o.package}\t${o.title}\t${o.kind}\t${await sha256(o.source)}\n`;
  return sha256(text);
}
export const rollbackHash = (applyId: string) => sha256(`monx-rollback-v1\n${applyId}`);

/**
 * "Uygula" (hand-over "Uygula kartı"): the objects of the working copy, the request SAP allows for them, and the
 * write. SAP checks everything first and writes nothing on a single error; the answer is shown per object. A
 * partial write can be taken back ("Uygulamayı geri al") or fixed and applied again.
 */
export function ApplyDialog({
  objects,
  summary = "",
  services,
  onApplied,
  onIssues,
  onClose,
}: {
  objects: ApplyObject[];
  /** The task's title: the default text of a new request (hand-over "Yeni request"). */
  summary?: string;
  services: DeveloperServices;
  /** After a write (also a partial one): which objects SAP created or changed. */
  onApplied: (result: ApplyResult) => void;
  /** Every answer of SAP (26 Nov 2026): its pre-check and write errors go to Sorunlar too; none clears them. */
  onIssues?: (result: ApplyResult) => void;
  onClose: () => void;
}) {
  const [options, setOptions] = useState<TransportOptions | null>(null);
  const [request, setRequest] = useState("");
  const [newText, setNewText] = useState(summary.slice(0, 60));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [rolledBack, setRolledBack] = useState<string>("");
  // "Aktive et" (hand-over: default on). Off: the objects are written as their inactive version, as SE38's Save;
  // function modules are always activated (their source goes straight into the group)
  const [activate, setActivate] = useState(true);
  const hasFunction = objects.some((o) => o.type === "FUNC");
  const local = objects.every((o) => o.package.startsWith("$"));

  useEffect(() => {
    if (local || !services.transportOptions) return;
    const controller = new AbortController();
    setBusy("SAP request ve kilitleri kontrol ediyor");
    services
      .transportOptions(
        {
          objects: objects.map((o) => ({ type: o.type, name: o.name, new: o.kind === "N" })),
          package: objects.find((o) => o.kind === "N")?.package || objects[0].package,
        },
        controller.signal,
      )
      .then((answer) => {
        const ordered = { ...answer, requests: orderRequests(answer.requests) };
        setOptions(ordered);
        if (ordered.requests.length) setRequest(ordered.requests[0].request);
      })
      .catch((e) => !controller.signal.aborted && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => !controller.signal.aborted && setBusy(""));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const blocked = (options?.objects || []).filter((o) => o.state === "C" || o.state === "F");
  const lockedOnly = !!options && options.objects.every((o) => o.state === "B" || o.state === "H");
  const needsRequest = !local && !lockedOnly;
  const ready =
    !busy && !result?.applied && !blocked.length &&
    (!needsRequest || (request === NEW ? !!newText.trim() : !!options?.requests.some((r) => r.request === request)));

  async function apply() {
    setError("");
    setBusy("SAP önce her nesneyi kontrol ediyor, sonra yazıyor");
    try {
      const chosen = !needsRequest ? "" : request === NEW ? `NEW:${newText.trim()}` : request;
      const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
      const answer = await services.applyWorkcopy!(
        { apply_id: id, request: chosen, objects, sha256: await applyHash(chosen, objects, !activate), activate },
        AbortSignal.timeout(180000),
      );
      setResult(answer);
      onIssues?.(answer);
      if (answer.applied && answer.request) rememberRequest(answer.request);
      if (answer.applied) onApplied(answer);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }
  async function rollback() {
    if (!result?.apply_id || !window.confirm("Bu uygulamada yaratılan nesneler SAP'den silinsin, değişenler eski haline dönsün mü?"))
      return;
    setBusy("Uygulama geri alınıyor");
    setError("");
    try {
      const answer = await services.rollbackApply!(
        { apply_id: result.apply_id, sha256: await rollbackHash(result.apply_id) },
        AbortSignal.timeout(180000),
      );
      const failed = answer.objects.filter((o) => !o.ok);
      setRolledBack(
        failed.length
          ? `Geri alınamayanlar: ${failed.map((o) => `${o.name} (${o.message})`).join(", ")}`
          : `Geri alındı: ${answer.objects.map((o) => `${o.name} ${o.action === "CREATED" ? "silindi" : "eski haline döndü"}`).join(", ")}.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  const done = result?.applied && result.status === "DONE";
  const partial = result?.applied && result.status === "PARTIAL";
  return (
    <Dialog
      open
      className="transport-dialog apply-dialog"
      accessibleName="Çalışma kopyasını uygula"
      onBeforeClose={(e) => busy && e.preventDefault()}
      onClose={onClose}
      header={
        <div className="transport-dialog-head">
          <Title level="H4">{done ? "Uygulandı" : "Çalışma kopyasını uygula"}</Title>
          <Text className="transport-dialog-hint">
            {objects.length} nesne{local ? " · yerel ($TMP), request yok" : ""}
          </Text>
        </div>
      }
      footer={
        <Bar
          design="Footer"
          endContent={
            <>
              {!result?.applied && (
                <Button design="Emphasized" disabled={!ready} onClick={() => void apply()}>
                  Uygula
                </Button>
              )}
              {partial && !rolledBack && (
                <Button design="Negative" disabled={!!busy} onClick={() => void rollback()}>
                  Uygulamayı geri al
                </Button>
              )}
              <Button design="Transparent" disabled={!!busy} onClick={onClose}>
                {result?.applied ? (partial && !rolledBack ? "Düzelt ve tekrar uygula" : "Kapat") : "İptal"}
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
        {error && (
          <MessageStrip design="Negative" hideCloseButton>
            {error}
          </MessageStrip>
        )}
        {done && (
          <MessageStrip design="Positive" hideCloseButton>
            {result!.objects?.length} nesne {result!.request ? `${result!.request} / ${result!.objects?.[0]?.task || "görev"} altına alındı ve ` : ""}
            {result!.activated === false
              ? "etkin olmayan sürüm olarak yazıldı (Aktive et ile ya da SE80'deki etkin olmayan nesneler listesinden aktive edin)."
              : "aktive edildi."}{" "}
            Denetim kimliği: {result!.correlationId || result!.apply_id}
          </MessageStrip>
        )}
        {partial && (
          <MessageStrip design="Critical" hideCloseButton>
            Yazma yarıda kaldı: yazılanlar request&apos;te duruyor. Hatayı düzeltip tekrar uygulayın ya da uygulamayı
            geri alın (bu uygulamada yaratılanlar silinir, değişenler eski haline döner).
          </MessageStrip>
        )}
        {rolledBack && (
          <MessageStrip design="Information" hideCloseButton>
            {rolledBack}
          </MessageStrip>
        )}
        {result && !result.applied && (
          <MessageStrip design="Negative" hideCloseButton>
            Ön kontrolde hata var; SAP&apos;ye hiçbir şey yazılmadı. Kırmızı satırları düzeltip yeniden uygulayın.
          </MessageStrip>
        )}
        {blocked.map((o) => (
          <MessageStrip key={o.name} design="Negative" hideCloseButton>
            {o.state === "C"
              ? `${o.name}, ${o.lock.owner} kullanıcısının ${o.lock.request} request'inde kilitli. Bu request'te görevin yok.`
              : `${o.name} şu an ${o.edited_by} tarafından düzenleniyor.`}
          </MessageStrip>
        ))}
        <table className="plan-table">
          <thead>
            <tr>
              <th>Nesne</th>
              <th>İşlem</th>
              <th>Request</th>
              <th>Durum</th>
            </tr>
          </thead>
          <tbody>
            {objects.map((o) => {
              const opt = options?.objects.find((x) => x.name === o.name && x.type === o.type);
              const pre = result?.precheck?.find((x) => x.name === o.name);
              const out = result?.objects?.find((x) => x.name === o.name);
              const errors = (out?.errors?.length ? out.errors : pre?.errors) || [];
              return (
                <tr key={`${o.type}:${o.name}`}>
                  <td>
                    <code>{o.name}</code>
                    <br />
                    <small className="muted">{o.type} · {o.title || "—"}</small>
                  </td>
                  <td>{o.kind === "N" ? "yaratılacak" : "değişecek"}</td>
                  <td>
                    {out?.request ||
                      (opt?.state === "B" ? `Kilitli: ${opt.lock.request}` : local || opt?.state === "H" ? "yerel" : "seçilen")}
                  </td>
                  <td>
                    {out ? (
                      out.ok ? <Tag design="Positive">{out.action === "CREATED" ? "Yaratıldı" : "Değişti"}</Tag> : <Tag design="Negative">Hata</Tag>
                    ) : pre ? (
                      pre.ok ? <Tag design="Positive">Kontrol tamam</Tag> : <Tag design="Negative">Hata</Tag>
                    ) : (
                      <Tag design="Neutral" hideStateIcon>Bekliyor</Tag>
                    )}
                    {errors.map((e, i) => (
                      <small key={i} className="plan-error">
                        {e.line ? `Satır ${e.line}: ` : ""}
                        {e.message}
                      </small>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {needsRequest && !result?.applied && options && (
          <div className="transport-dialog-form">
            <Label for="apply-request" required showColon>
              Hangi request
            </Label>
            <select id="apply-request" className="apply-select" value={request} onChange={(e) => setRequest(e.target.value)}>
              <option value="">Seçin…</option>
              {options.requests.map((r) => (
                <option key={r.request} value={r.request}>
                  {requestLabel(r)}
                </option>
              ))}
              {options.new_request_allowed && <option value={NEW}>Yeni request…</option>}
            </select>
            {request === NEW && (
              <Input
                value={newText}
                maxlength={60}
                placeholder="Yeni request açıklaması"
                onInput={(e) => setNewText(value(e))}
              />
            )}
            <label className="apply-activate">
              <input
                type="checkbox"
                checked={activate || hasFunction}
                disabled={hasFunction}
                onChange={(e) => setActivate(e.target.checked)}
              />{" "}
              Aktive et
              <small className="muted">
                {hasFunction
                  ? " (fonksiyon modülleri her zaman aktive edilir)"
                  : activate
                    ? " (nesneler yazılır ve aktive edilir)"
                    : " (nesneler etkin olmayan sürüm olarak yazılır; çalışan sürüm değişmez)"}
              </small>
            </label>
            <Text className="transport-dialog-hint">
              Kilitli nesneler kendi request&apos;lerinde kalır; diğerleri seçtiğiniz request&apos;teki görevinize alınır.
              Yeni request yalnız kontroller geçince açılır.
            </Text>
          </div>
        )}
      </div>
    </Dialog>
  );
}
