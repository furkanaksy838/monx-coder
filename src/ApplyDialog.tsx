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
import type { ApplyObject, ApplyResult, DeveloperServices } from "./contracts";
import { requestLabel } from "./requests";
import { NEW_REQUEST as NEW, useApply } from "./apply-flow";
export { applyHash, rollbackHash } from "./apply-flow";

const value = (e: unknown) => ((e as { target: { value?: string } }).target.value || "");

/**
 * "Uygula" (hand-over "Uygula kartı"): the objects of the working copy, the request SAP allows for them, and the
 * write. SAP checks everything first and writes nothing on a single error; the answer is shown per object. A
 * partial write can be taken back ("Uygulamayı geri al") or fixed and applied again. The logic is useApply's,
 * shared with the chat's change card (26 Nov 2026).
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
  const a = useApply({ objects, services, summary, onApplied, onIssues });
  const { busy, error, result, rolledBack, activate, setActivate, hasFunction, local, ready } = a;
  const { options, request, setRequest, newText, setNewText, blocked, needsRequest } = a.choice;
  const apply = () => a.apply();
  const rollback = () => a.rollback();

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
              ? "etkin olmayan version olarak yazıldı (Aktive et ile ya da SE80'deki etkin olmayan nesneler listesinden aktive edin)."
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
                    : " (nesneler etkin olmayan version olarak yazılır; çalışan version değişmez)"}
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
