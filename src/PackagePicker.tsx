import { useEffect, useState } from "react";
import { Input } from "@ui5/webcomponents-react/Input";
import { List } from "@ui5/webcomponents-react/List";
import { ListItemGroup } from "@ui5/webcomponents-react/ListItemGroup";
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
  module = "",
}: {
  value: string;
  onChange: (pkg: string) => void;
  services: DeveloperServices;
  id?: string;
  /** The SAP module of the development (MM, SD...): its packages (Z<module>*, Y<module>*) are offered. */
  module?: string;
}) {
  const [query, setQuery] = useState(selected);
  const [found, setFound] = useState<{ name: string; description: string }[]>([]);
  const [error, setError] = useState("");
  const [focused, setFocused] = useState(false);
  const [modulePackages, setModulePackages] = useState<{ name: string; description: string }[]>([]);
  useEffect(() => setQuery(selected), [selected]);
  // the module's packages (26 Nov 2026), as SE80's package search finds them for this user
  useEffect(() => {
    const m = module.trim().toUpperCase();
    if (!/^[A-Z]{2,4}$/.test(m) || !services.searchSapObjects) return setModulePackages([]);
    const controller = new AbortController();
    Promise.all(
      [`Z${m}*`, `Y${m}*`].map((q) =>
        services.searchSapObjects!(q, "DEVC", controller.signal).then((a) => a.objects).catch(() => []),
      ),
    ).then((lists) => {
      if (controller.signal.aborted) return;
      const seen = new Set<string>();
      setModulePackages(
        lists
          .flat()
          .filter((o) => !seen.has(o.name) && seen.add(o.name))
          .slice(0, 15)
          .map((o) => ({ name: o.name, description: o.description || "" })),
      );
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module]);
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
  const typing = !!query && query !== selected;
  const ofModule = typing ? [] : modulePackages.filter((p) => p.name !== selected);
  const choose = (pkg: string) => {
    onChange(pkg);
    setQuery(pkg);
    setFound([]);
    setFocused(false);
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
        onFocus={() => setFocused(true)}
        // a click on the list comes before the list closes
        onBlur={() => window.setTimeout(() => setFocused(false), 200)}
      />
      {(found.length > 0 || (!query && recent.length > 0) || !selected || (focused && !typing)) && (
        <List className="package-picker-list" separators="Inner" accessibleName="Paketler">
          {found.map((p) => (
            <ListItemStandard key={p.name} icon="product" text={p.name} description={p.description} onClick={() => choose(p.name)} />
          ))}
          {!found.length && ofModule.length > 0 && (
            <ListItemGroup headerText={`${module.toUpperCase()} modülü paketleri`}>
              {ofModule.map((p) => (
                <ListItemStandard key={p.name} icon="product" text={p.name} description={p.description} onClick={() => choose(p.name)} />
              ))}
            </ListItemGroup>
          )}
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
