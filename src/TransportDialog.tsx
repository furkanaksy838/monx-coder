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
import { SegmentedButton } from "@ui5/webcomponents-react/SegmentedButton";
import { SegmentedButtonItem } from "@ui5/webcomponents-react/SegmentedButtonItem";
import { Tag } from "@ui5/webcomponents-react/Tag";
import { Text } from "@ui5/webcomponents-react/Text";
import { Title } from "@ui5/webcomponents-react/Title";
import "@ui5/webcomponents-fiori/dist/illustrations/NoEntries.js";
import "@ui5/webcomponents-fiori/dist/illustrations/NoSearchResults.js";
import type { TransportInfo } from "./contracts";

/**
 * Transport request choice, as SAP Fiori's Select Dialog: one open request of the user, found by search,
 * or a new Workbench request. Shown only when the object is not locked in a request yet; from then on the
 * object stays in the chosen request (SE38 / Eclipse ADT).
 */
export function TransportDialog({
  info,
  allowNew = true,
  objectName,
  action,
  busy,
  error,
  onCancel,
  onPick,
  onCreate,
}: {
  info: TransportInfo;
  /** False in ChaRM mode: requests come from ChaRM only (hand-over case G). */
  allowNew?: boolean;
  objectName: string;
  /** Primary action label: "Kaydet" or "Kaydet ve aktive et". */
  action: string;
  /** The running operation (e.g. "Request oluşturma"), or null. */
  busy: string | null;
  error: string;
  onCancel: () => void;
  onPick: (request: string) => void;
  onCreate: (text: string) => void;
}) {
  const [mode, setMode] = useState<"existing" | "new">(info.requests.length || !allowNew ? "existing" : "new");
  const [picked, setPicked] = useState(info.requests[0]?.request || "");
  const [query, setQuery] = useState("");
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("tr-TR");
    return info.requests.filter(
      (r) =>
        !needle ||
        r.request.toLowerCase().includes(needle) ||
        r.text.toLocaleLowerCase("tr-TR").includes(needle) ||
        r.owner.toLowerCase().includes(needle),
    );
  }, [info.requests, query]);
  const textMissing = mode === "new" && !text.trim();
  const canSubmit = !busy && (mode === "existing" ? !!picked : !textMissing);
  const submit = () => {
    setTouched(true);
    if (!canSubmit) return;
    if (mode === "existing") onPick(picked);
    else onCreate(text.trim());
  };

  return (
    <Dialog
      open
      className="transport-dialog"
      accessibleName="Transport request seçin"
      onBeforeClose={(e) => busy && e.preventDefault()}
      onClose={onCancel}
      header={
        <div className="transport-dialog-head">
          <Title level="H4">Transport request seçin</Title>
          <div className="transport-dialog-object">
            <span className="transport-dialog-label">Nesne</span>
            <code>{objectName}</code>
            <span className="transport-dialog-label">Paket</span>
            <Tag design="Information" hideStateIcon>
              {info.package || "—"}
            </Tag>
          </div>
        </div>
      }
      footer={
        <Bar
          design="Footer"
          endContent={
            <>
              <Button design="Emphasized" onClick={submit} disabled={!canSubmit}>
                {mode === "new" ? `Oluştur ve ${action.toLocaleLowerCase("tr-TR")}` : action}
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
        <MessageStrip design="Information" hideCloseButton>
          Nesne henüz bir request&apos;te değil. Değişiklik seçtiğiniz request&apos;e kaydedilir ve nesne o request&apos;te
          kilitlenir; request serbest bırakılana kadar yeniden sorulmaz.
        </MessageStrip>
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
        <SegmentedButton
          accessibleName="Request türü"
          onSelectionChange={(e) => {
            const item = e.detail.selectedItems?.[0] as HTMLElement | undefined;
            setMode(item?.dataset.mode === "new" ? "new" : "existing");
          }}
        >
          <SegmentedButtonItem data-mode="existing" selected={mode === "existing"} icon="list">
            Mevcut request ({info.requests.length})
          </SegmentedButtonItem>
          {allowNew && (
            <SegmentedButtonItem data-mode="new" selected={mode === "new"} icon="add">
              Yeni request
            </SegmentedButtonItem>
          )}
        </SegmentedButton>

        {mode === "existing" &&
          (info.requests.length ? (
            <>
              <Search
                placeholder="Numara, açıklama ya da sahip ile ara"
                value={query}
                onInput={(e) => setQuery((e.target as unknown as { value: string }).value || "")}
                onClose={() => setQuery("")}
              />
              {shown.length ? (
                <List
                  className="transport-dialog-list"
                  selectionMode="Single"
                  separators="Inner"
                  accessibleName="Açık request'leriniz"
                  onSelectionChange={(e) => {
                    const item = e.detail.selectedItems?.[0] as HTMLElement | undefined;
                    if (item?.dataset.request) setPicked(item.dataset.request);
                  }}
                  onItemClick={(e) => {
                    const item = e.detail.item as HTMLElement | undefined;
                    if (item?.dataset.request) setPicked(item.dataset.request);
                  }}
                >
                  {shown.map((r) => (
                    <ListItemStandard
                      key={r.request}
                      data-request={r.request}
                      selected={picked === r.request}
                      icon="shipping-status"
                      text={r.request}
                      description={r.text || "Açıklama yok"}
                      additionalText={r.owner}
                    />
                  ))}
                </List>
              ) : (
                <IllustratedMessage
                  name="NoSearchResults"
                  design="Dot"
                  titleText="Aramaya uyan request yok"
                  subtitleText="Başka bir ifade deneyin ya da yeni request oluşturun."
                />
              )}
            </>
          ) : (
            <IllustratedMessage
              name="NoEntries"
              design="Spot"
              titleText="Açık request'iniz yok"
              subtitleText={`Paket ${info.package} için yeni bir Workbench request'i oluşturun.`}
            >
              {allowNew && (
                <Button design="Emphasized" icon="add" onClick={() => setMode("new")}>
                  Yeni request
                </Button>
              )}
            </IllustratedMessage>
          ))}

        {mode === "new" && (
          <div className="transport-dialog-form">
            <Label for="transport-new-text" required showColon>
              Açıklama
            </Label>
            <Input
              id="transport-new-text"
              value={text}
              maxlength={60}
              required
              showClearIcon
              placeholder="ör. ZSD rapor düzeltmesi"
              valueState={touched && textMissing ? "Negative" : "None"}
              valueStateMessage={<div>Yeni request için kısa bir açıklama yazın.</div>}
              onInput={(e) => setText((e.target as unknown as { value: string }).value || "")}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
            <Text className="transport-dialog-hint">
              Paket {info.package} için Workbench request&apos;i açılır; sahibi siz olursunuz. En fazla 60 karakter.
            </Text>
          </div>
        )}
      </div>
    </Dialog>
  );
}
