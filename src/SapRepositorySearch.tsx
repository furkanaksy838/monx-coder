import { useEffect, useRef, useState } from "react";
import { Button } from "@ui5/webcomponents-react/Button";
import type { DeveloperServices, SapObject, Workspace } from "./contracts";
import { parseWorkspace } from "./domain";

export function SapRepositorySearch({
  services,
  onOpen,
  compact = false,
  fixedType,
}: {
  services: DeveloperServices;
  onOpen: (workspace: Workspace) => void;
  compact?: boolean;
  /** Restricts the search to one SE80 category and hides the type picker. */
  fixedType?: string;
}) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState(fixedType ?? "");
  const [objects, setObjects] = useState<SapObject[]>([]);
  const [searched, setSearched] = useState(false);
  const [limit, setLimit] = useState(40);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  async function action<T>(
    label: string,
    work: (signal: AbortSignal) => Promise<T>,
    complete: (value: T) => void,
  ) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const timer = setTimeout(() => controller.abort(), 60000);
    setBusy(label);
    setError("");
    try {
      const result = await work(controller.signal);
      if (!controller.signal.aborted && active.current === controller)
        complete(result);
    } catch (e) {
      if (active.current === controller) {
        // A failed search must not leave the previous search's hits on screen.
        setObjects([]);
        setSearched(false);
      }
      if (active.current === controller)
        setError(
          controller.signal.aborted
            ? "İstek durduruldu veya zaman aşımına uğradı. Aramayı daraltıp tekrar deneyin."
            : e instanceof Error
              ? e.message
              : "SAP işlemi tamamlanamadı.",
        );
    } finally {
      clearTimeout(timer);
      if (active.current === controller) setBusy("");
    }
  }
  function search(nextQuery = query, nextType = type) {
    if (!services.searchSapObjects) return;
    setQuery(nextQuery);
    setType(nextType);
    void action(
      "SAP'de aranıyor…",
      (signal) => services.searchSapObjects!(nextQuery, nextType, signal),
      (result) => {
        setObjects(result.objects);
        setLimit(result.limit);
        setSearched(true);
      },
    );
  }
  /** A package has no source; like SE80 it lists what it contains. */
  function listPackage(name: string) {
    if (!services.searchSapObjects) return;
    setQuery("*");
    void action(
      `${name} paketi listeleniyor…`,
      (signal) => services.searchSapObjects!("*", `DEVC:${name}`, signal),
      (result) => {
        setObjects(result.objects.filter((object) => object.name !== name));
        setLimit(result.limit);
        setSearched(true);
      },
    );
  }
  function open(object: SapObject) {
    if (!services.openSapObject) return;
    void action(
      `${object.name} okunuyor…`,
      (signal) => services.openSapObject!(object.uri, signal),
      (workspace) => onOpen(parseWorkspace(workspace)),
    );
  }
  return (
    <section
      className={`sap-repository-search ${compact ? "compact" : ""}`}
      aria-label="Canlı SAP nesne araması"
    >
      {!compact && <strong>SAP nesneleri</strong>}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          search();
        }}
      >
        <input
          aria-label="SAP nesne veya program adı"
          placeholder={fixedType === "WAPA" ? "BSP uygulaması ara" : "Program / nesne adı"}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {!fixedType && (
        <select
          aria-label="SAP nesne türü"
          value={type}
          onChange={(event) => setType(event.target.value)}
        >
          <option value="">All Objects</option>
          <optgroup label="Repository">
            <option value="APPL">Application Hierarchy</option>
            <option value="DEVC">Package</option>
            <option value="PROG/P">Program</option>
            <option value="PROG/I">Include</option>
            <option value="FUGR">Function Group</option>
            <option value="FUGR/FF">Function Module</option>
            <option value="CLAS/OC">Class</option>
            <option value="INTF/OI">Interface</option>
            <option value="TRAN/T">Transaction</option>
            <option value="MSAG/N">Message Class</option>
            <option value="XSLT/VT">Transformation</option>
          </optgroup>
          <optgroup label="ABAP Dictionary">
            <option value="TABL/DT">Database Table</option>
            <option value="TABL/DS">Structure</option>
            <option value="DTEL/DE">Data Element</option>
            <option value="DOMA/DD">Domain</option>
            <option value="TTYP/DA">Table Type</option>
            <option value="TYPE/DG">Type Group</option>
            <option value="VIEW/DV">View</option>
            <option value="DDLS/DF">CDS View (DDL Source)</option>
            <option value="SHLP/DH">Search Help</option>
            <option value="ENQU/DL">Lock Object</option>
          </optgroup>
          <optgroup label="Enhancements">
            <option value="ENHO/XHH">Enhancement Implementation</option>
            <option value="SXCI">BAdI Implementation</option>
          </optgroup>
          <optgroup label="Web">
            <option value="IASP">Internet Service</option>
            <option value="WDYN">Web Dynpro Components/Interfaces</option>
            <option value="WAPA">BSP Application</option>
            <option value="WTAG">BSP Extension</option>
          </optgroup>
          <optgroup label="Worklist">
            <option value="INACTIVE">Inactive Objects</option>
            <option value="LOCAL">Local Objects</option>
          </optgroup>
        </select>
        )}
        <Button
          icon="search"
          type="Submit"
          design="Emphasized"
          disabled={
            !services.searchSapObjects ||
            query.trim().length <
              (type === "INACTIVE" || type === "LOCAL" ? 1 : 2) ||
            !!busy
          }
        >
          Ara
        </Button>
      </form>
      {!fixedType && (
        <button
          className="text-action"
          disabled={!services.searchSapObjects || !!busy}
          onClick={() => search("Z*", "PROG/P")}
        >
          Z programlarını listele
        </button>
      )}
      {busy && (
        <div className="sap-search-busy" role="status">
          <span className="spinner" />
          {busy}
          <Button
            design="Transparent"
            icon="stop"
            accessibleName="SAP aramasını durdur"
            onClick={() => active.current?.abort()}
          />
        </div>
      )}
      {error && (
        <p className="sap-search-error" role="alert">
          {error}
        </p>
      )}
      {searched && (
        <span className="meta-label">
          {objects.length} sonuç
          {objects.length >= limit ? ` · İlk ${limit}, aramayı daraltın` : ""}
        </span>
      )}
      <div className="sap-search-results">
        {compact &&
          objects.map((object) => {
            const folder = object.type.startsWith("DEVC");
            const enabled = folder ? !!services.searchSapObjects : object.sourceAvailable && !!services.openSapObject;
            return (
              <button
                key={object.uri}
                className="sap-object-row"
                disabled={!enabled || !!busy}
                onClick={() => (folder ? listPackage(object.name) : open(object))}
                title={
                  enabled
                    ? `${object.name} · ${object.description || object.type} · Paket: ${object.packageName || "—"}`
                    : "Bu nesne türü için kaynak açma bağlı değil."
                }
              >
                <span className="sap-type-badge">{object.type.split("/")[0].slice(0, 4)}</span>
                <strong>{object.name}</strong>
                {object.description && <small>{object.description}</small>}
              </button>
            );
          })}
        {!compact && objects.map((object) => (
          <article key={object.uri} className="sap-object-result">
            <div>
              <strong>{object.name}</strong>
              <span className="sap-object-type">{object.type}</span>
            </div>
            {object.description && <p>{object.description}</p>}
            <small>Paket: {object.packageName || "—"}</small>
            {object.sourceAvailable ? (
              <Button
                design="Transparent"
                icon="source-code"
                disabled={!services.openSapObject || !!busy}
                onClick={() => open(object)}
                accessibleName={`${object.name} ${object.type} kodunu aç`}
              >
                Kodu aç
              </Button>
            ) : object.type.startsWith("DEVC") ? (
              <Button
                design="Transparent"
                icon="open-folder"
                disabled={!services.searchSapObjects || !!busy}
                onClick={() => listPackage(object.name)}
                accessibleName={`${object.name} paketinin içeriğini listele`}
              >
                İçeriği listele
              </Button>
            ) : (
              <small>Bu nesne türü için kaynak açma bağlı değil.</small>
            )}
          </article>
        ))}
        {searched && !objects.length && !busy && (
          <p className="muted">Eşleşen nesne bulunamadı.</p>
        )}
      </div>
      {!compact && (
        <small className="sap-read-hint">
          Kaynak kodu SAP'den okunur. Düzenleme ve Kaydet, yerel çalışma kopyasına
          uygulanır.
        </small>
      )}
    </section>
  );
}
