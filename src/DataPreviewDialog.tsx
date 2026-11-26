import { useEffect, useState } from "react";
import { Bar } from "@ui5/webcomponents-react/Bar";
import { Button } from "@ui5/webcomponents-react/Button";
import { Dialog } from "@ui5/webcomponents-react/Dialog";
import { Title } from "@ui5/webcomponents-react/Title";
import type { DataPreview, DeveloperServices } from "./contracts";

/**
 * Eclipse's Data Preview (F8) of a table, view or CDS entity (27 Nov 2026): SAP reads the first rows with the user's
 * own authorization; the column header shows SAP's label with the field name under it. Read-only.
 */
export function DataPreviewDialog({
  name,
  services,
  onClose,
}: {
  name: string;
  services: Pick<DeveloperServices, "dataPreview">;
  onClose: () => void;
}) {
  const [rows, setRows] = useState(100);
  const [data, setData] = useState<DataPreview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!services.dataPreview) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    services
      .dataPreview(name, rows, controller.signal)
      .then((d) => setData(d))
      .catch((e) => !controller.signal.aborted && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [name, rows, services]);
  return (
    <Dialog
      open
      className="data-preview-dialog"
      accessibleName={`${name} veri önizlemesi`}
      onClose={onClose}
      header={
        <div className="data-preview-head">
          <Title level="H4">Veri önizleme · {name}</Title>
          <span className="data-preview-meta">
            {loading
              ? "SAP okuyor…"
              : data
                ? `${data.rows.length} satır${data.rows.length >= rows ? ` (ilk ${rows})` : ""} · ${data.columns.length} sütun · ${data.seconds.toFixed(2)} sn`
                : ""}
          </span>
        </div>
      }
      footer={
        <Bar
          design="Footer"
          startContent={
            <label className="data-preview-rows">
              Satır{" "}
              <select value={rows} onChange={(e) => setRows(Number(e.target.value))} disabled={loading}>
                {[100, 200, 500, 1000].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
          }
          endContent={<Button design="Transparent" onClick={onClose}>Kapat</Button>}
        />
      }
    >
      {error ? (
        <p className="data-preview-error" role="alert">{error}</p>
      ) : data && !data.rows.length && !loading ? (
        <p className="data-preview-empty">Tabloda satır yok.</p>
      ) : (
        <div className="data-preview-scroll">
          <table className="data-preview-table">
            <thead>
              <tr>
                {data?.columns.map((c) => (
                  <th key={c.name} className={c.key ? "key" : undefined} title={`${c.name} · ${c.type}(${c.length})${c.key ? " · anahtar alan" : ""}`}>
                    <span>{c.description || c.name}</span>
                    <small>{c.name}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data?.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((v, j) => (
                    <td key={j} className={data.columns[j]?.type === "P" || data.columns[j]?.type === "I" ? "num" : undefined}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}
