import { useMemo, useState } from "react";
import { Bar } from "@ui5/webcomponents-react/Bar";
import { BusyIndicator } from "@ui5/webcomponents-react/BusyIndicator";
import { Button } from "@ui5/webcomponents-react/Button";
import { Dialog } from "@ui5/webcomponents-react/Dialog";
import { IllustratedMessage } from "@ui5/webcomponents-react/IllustratedMessage";
import { Input } from "@ui5/webcomponents-react/Input";
import { Label } from "@ui5/webcomponents-react/Label";
import { List } from "@ui5/webcomponents-react/List";
import { ListItemStandard } from "@ui5/webcomponents-react/ListItemStandard";
import { MessageStrip } from "@ui5/webcomponents-react/MessageStrip";
import { Search } from "@ui5/webcomponents-react/Search";
import { Tag } from "@ui5/webcomponents-react/Tag";
import { Text } from "@ui5/webcomponents-react/Text";
import { Title } from "@ui5/webcomponents-react/Title";
import "@ui5/webcomponents-fiori/dist/illustrations/NoEntries.js";
import "@ui5/webcomponents-fiori/dist/illustrations/NoSearchResults.js";
import { orderRequests } from "./requests";

export type NewTarget = "" | "local" | "transport";
export type PackageInfo = {
  pkg: string;
  local?: boolean;
  requests?: { request: string; text: string; owner: string }[];
  newAllowed?: boolean;
  error?: string;
} | null;

const value = (e: unknown) => ((e as { target: { value?: string } }).target.value || "");

/**
 * "SAP'ye yaz" for a NEW program, as a Fiori dialog: first where it goes (SE38's Local Object or a transportable
 * package, nothing preselected), then for a package the user's requests SAP lists for it (search, select) or a
 * new one. The primary action stays disabled until the choice is complete. State lives in MonxDeveloper.
 */
export function NewProgramDialog({
  name,
  title,
  target,
  onTarget,
  pkg,
  onPackage,
  info,
  request,
  onRequest,
  newText,
  onNewText,
  newRequestValue,
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  name: string;
  title: string;
  target: NewTarget;
  onTarget: (target: NewTarget) => void;
  pkg: string;
  onPackage: (pkg: string) => void;
  info: PackageInfo;
  request: string;
  onRequest: (request: string) => void;
  newText: string;
  onNewText: (text: string) => void;
  /** The value of the "new request" choice. */
  newRequestValue: string;
  busy: string | null;
  error: string;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const [query, setQuery] = useState("");
  const pkgValid = /^[A-Z0-9_/]{1,30}$/.test(pkg.trim()) && !pkg.trim().startsWith("$");
  const checking = target === "transport" && pkgValid && !info;
  const requests = orderRequests(info?.requests || []);
  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("tr-TR");
    return requests.filter(
      (r) =>
        !needle ||
        r.request.toLowerCase().includes(needle) ||
        r.text.toLocaleLowerCase("tr-TR").includes(needle) ||
        r.owner.toLowerCase().includes(needle),
    );
  }, [requests, query]);
  const creating = request === newRequestValue;
  const ready =
    !busy &&
    (target === "local" ||
      (target === "transport" &&
        pkgValid &&
        !!info &&
        !info.error &&
        (info.local || (creating ? !!newText.trim() : requests.some((r) => r.request === request)))));
  const shownPackage = target === "local" ? "$TMP" : target === "transport" ? pkg.trim() || "—" : "Seçilmedi";
  const submit = () => ready && onSubmit();

  return (
    <Dialog
      open
      className="transport-dialog new-program-dialog"
      accessibleName="Yeni programı SAP'de oluştur"
      onBeforeClose={(e) => busy && e.preventDefault()}
      onClose={onCancel}
      header={
        <div className="transport-dialog-head">
          <Title level="H4">Yeni programı SAP&apos;de oluştur</Title>
          <div className="transport-dialog-object">
            <span className="transport-dialog-label">Program</span>
            <code>{name}</code>
            <span className="transport-dialog-label">Paket</span>
            <Tag design={target ? "Information" : "Neutral"} hideStateIcon>
              {shownPackage}
            </Tag>
          </div>
          {title && <Text className="transport-dialog-hint">{title}</Text>}
        </div>
      }
      footer={
        <Bar
          design="Footer"
          endContent={
            <>
              <Button design="Emphasized" onClick={submit} disabled={!ready}>
                {creating && target === "transport" ? "Request aç, oluştur ve aktive et" : "Oluştur ve aktive et"}
              </Button>
              <Button design="Transparent" onClick={onCancel} disabled={!!busy}>
                İptal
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
            <Text>{busy} sürüyor…</Text>
          </div>
        )}
        {error && (
          <MessageStrip design="Negative" hideCloseButton>
            {error}
          </MessageStrip>
        )}

        <Label showColon required>
          Program nereye yazılsın
        </Label>
        <List
          className="new-program-choice"
          selectionMode="Single"
          separators="Inner"
          accessibleName="Program nereye yazılsın"
          onSelectionChange={(e) => {
            const item = e.detail.selectedItems?.[0] as HTMLElement | undefined;
            onTarget(item?.dataset.target === "transport" ? "transport" : "local");
          }}
        >
          <ListItemStandard
            data-target="local"
            selected={target === "local"}
            icon="laptop"
            text="Yerel nesne ($TMP)"
            description="Request gerekmez; başka sisteme taşınmaz. Deneme ve geçici programlar için."
          />
          <ListItemStandard
            data-target="transport"
            selected={target === "transport"}
            icon="shipping-status"
            text="Taşınabilir paket"
            description="Paket ve request gerekir; request ile test ve canlı sisteme taşınır."
          />
        </List>

        {target === "transport" && (
          <>
            <div className="transport-dialog-form">
              <Label for="new-program-package" required showColon>
                Paket
              </Label>
              <Input
                id="new-program-package"
                value={pkg}
                maxlength={30}
                required
                showClearIcon
                placeholder="ör. ZBC"
                valueState={pkg && !pkgValid ? "Negative" : info?.error ? "Negative" : "None"}
                valueStateMessage={
                  <div>{info?.error || "Paket adı: harf, rakam, _ ve /; yerel paket için Yerel nesne'yi seçin."}</div>
                }
                onInput={(e) => onPackage(value(e).toUpperCase())}
              />
            </div>
            {checking && (
              <div className="transport-dialog-busy" role="status">
                <BusyIndicator active size="S" />
                <Text>Paket SAP&apos;de kontrol ediliyor…</Text>
              </div>
            )}
            {info && !info.error && info.local && (
              <MessageStrip design="Information" hideCloseButton>
                {info.pkg} değişiklik kaydetmeyen bir paket; request gerekmez.
              </MessageStrip>
            )}
            {info && !info.error && !info.local && (
              <>
                <Label showColon required>
                  Request
                </Label>
                {requests.length > 4 && (
                  <Search
                    placeholder="Numara, açıklama ya da sahip ile ara"
                    value={query}
                    onInput={(e) => setQuery(value(e))}
                    onClose={() => setQuery("")}
                  />
                )}
                {requests.length && !shown.length ? (
                  <IllustratedMessage
                    name="NoSearchResults"
                    design="Dot"
                    titleText="Aramaya uyan request yok"
                    subtitleText="Başka bir ifade deneyin ya da yeni request açın."
                  />
                ) : null}
                {!requests.length && (
                  <IllustratedMessage
                    name="NoEntries"
                    design="Dot"
                    titleText="Açık request'iniz yok"
                    subtitleText={`Paket ${info.pkg} için yeni bir Workbench request'i açın.`}
                  />
                )}
                <List
                  className="transport-dialog-list"
                  selectionMode="Single"
                  separators="Inner"
                  accessibleName="Request"
                  onSelectionChange={(e) => {
                    const item = e.detail.selectedItems?.[0] as HTMLElement | undefined;
                    if (item?.dataset.request) onRequest(item.dataset.request);
                  }}
                >
                  {shown.map((r) => (
                    <ListItemStandard
                      key={r.request}
                      data-request={r.request}
                      selected={request === r.request}
                      icon="request"
                      text={r.request}
                      description={r.text || "Açıklama yok"}
                      additionalText={r.owner}
                    />
                  ))}
                  {info.newAllowed !== false && (
                    <ListItemStandard
                      data-request={newRequestValue}
                      selected={creating}
                      icon="add"
                      text="Yeni request aç"
                      description={`Paket ${info.pkg} için Workbench request'i ve göreviniz; sahibi siz olursunuz.`}
                    />
                  )}
                </List>
                {creating && (
                  <div className="transport-dialog-form">
                    <Label for="new-program-request-text" required showColon>
                      Request açıklaması
                    </Label>
                    <Input
                      id="new-program-request-text"
                      value={newText}
                      maxlength={60}
                      required
                      showClearIcon
                      placeholder="ör. Onay penceresi denemesi"
                      onInput={(e) => onNewText(value(e))}
                      onKeyDown={(e) => e.key === "Enter" && submit()}
                    />
                  </div>
                )}
              </>
            )}
          </>
        )}

        <Text className="transport-dialog-hint">
          Program ekrandaki haliyle oluşturulup aktive edilir; bu sekme o program olur, sonraki Kaydet ve Aktive et
          doğrudan SAP&apos;ye yazar. SAP&apos;de YMONX_DEV yetkisi gerekir.
        </Text>
      </div>
    </Dialog>
  );
}
