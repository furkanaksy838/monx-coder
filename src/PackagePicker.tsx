import { useEffect, useState } from "react";
import { Input } from "@ui5/webcomponents-react/Input";
import { List } from "@ui5/webcomponents-react/List";
import { ListItemStandard } from "@ui5/webcomponents-react/ListItemStandard";
import type { DeveloperServices } from "./contracts";
import { scopedKey } from "./user-scope";

const value = (e: unknown) => ((e as { target: { value?: string } }).target.value || "");
const RECENT_KEY = () => scopedKey("monx.recentPackages");

/** The packages used last in this browser (per SAP user), newest first. */
export function recentPackages(): string[] {
  try {
    const rows = JSON.parse(localStorage.getItem(RECENT_KEY()) || "[]");
    return Array.isArray(rows) ? rows.filter((r) => typeof r === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}
export function rememberPackage(pkg: string) {
  try {
    const rows = [pkg, ...recentPackages().filter((r) => r !== pkg)].slice(0, 5);
    localStorage.setItem(RECENT_KEY(), JSON.stringify(rows));
  } catch {
    /* storage off: nothing to remember */
  }
}

/**
 * "Hangi pakette geliştirilsin?" (hand-over "Paket sorusu"): a search over SAP's packages (SE80's package search,
 * the user's authorizations decide what he can develop in), the packages used last first, and the local object
 * ($TMP) as the user's own choice.
 */
export function PackagePicker({
  value: selected,
  onChange,
  services,
  id,
}: {
  value: string;
  onChange: (pkg: string) => void;
  services: DeveloperServices;
  id?: string;
}) {
  const [query, setQuery] = useState(selected);
  const [found, setFound] = useState<{ name: string; description: string }[]>([]);
  const [error, setError] = useState("");
  useEffect(() => setQuery(selected), [selected]);
  useEffect(() => {
    const q = query.trim().toUpperCase();
    setError("");
    if (q.length < 2 || q.startsWith("$") || q === selected || !services.searchSapObjects) return setFound([]);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      services
        .searchSapObjects!(q.includes("*") ? q : `${q}*`, "DEVC", controller.signal)
        .then((answer) => setFound(answer.objects.slice(0, 12).map((o) => ({ name: o.name, description: o.description || "" }))))
        .catch((e) => !controller.signal.aborted && setError(e instanceof Error ? e.message : String(e)));
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  const recent = recentPackages().filter((p) => p !== selected);
  const choose = (pkg: string) => {
    onChange(pkg);
    setQuery(pkg);
    setFound([]);
  };
  return (
    <div className="package-picker">
      <Input
        id={id}
        value={query}
        maxlength={30}
        showClearIcon
        placeholder="Paket ara (ör. ZSD) ya da $TMP"
        valueState={error ? "Negative" : "None"}
        valueStateMessage={<div>{error}</div>}
        onInput={(e) => {
          const v = value(e).toUpperCase();
          setQuery(v);
          if (/^\$?[A-Z0-9_/]{1,30}$/.test(v) && (v === "$TMP" || v === selected)) onChange(v);
        }}
        onChange={(e) => {
          const v = value(e).toUpperCase().trim();
          if (/^\$?[A-Z0-9_/]{1,30}$/.test(v)) onChange(v);
        }}
      />
      {(found.length > 0 || (!query && recent.length > 0) || !selected) && (
        <List className="package-picker-list" separators="Inner" accessibleName="Paketler">
          {found.map((p) => (
            <ListItemStandard key={p.name} icon="product" text={p.name} description={p.description} onClick={() => choose(p.name)} />
          ))}
          {!found.length &&
            recent.map((p) => (
              <ListItemStandard key={p} icon="history" text={p} description="Son kullanılan" onClick={() => choose(p)} />
            ))}
          {!found.length && (
            <ListItemStandard
              icon="laptop"
              text="$TMP"
              description="Yerel nesne: request gerekmez, başka sisteme taşınmaz"
              onClick={() => choose("$TMP")}
            />
          )}
        </List>
      )}
    </div>
  );
}
