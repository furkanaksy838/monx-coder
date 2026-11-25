import { IllustratedMessage } from "@ui5/webcomponents-react/IllustratedMessage";
import "@ui5/webcomponents-fiori/dist/illustrations/NoSearchResults.js";
import "@ui5/webcomponents-fiori/dist/illustrations/NoEntries.js";
import "@ui5/webcomponents-fiori/dist/illustrations/NoData.js";

/**
 * An empty list or view as Fiori shows it (Illustrated Message): an illustration, a short title and one line
 * of what to do. A search with no hits gets the "no search results" illustration.
 * size: "Spot" in the narrow side panels, "Dialog" in the editor area.
 */
export function EmptyState({
  title,
  text,
  search = false,
  kind = "NoEntries",
  size = "Spot",
}: {
  title: string;
  text?: string;
  search?: boolean;
  kind?: "NoEntries" | "NoData";
  size?: "Dot" | "Spot" | "Dialog" | "Scene";
}) {
  return (
    <IllustratedMessage
      className="mx-empty"
      name={search ? "NoSearchResults" : kind}
      design={size}
      titleText={title}
      subtitleText={text}
    />
  );
}
