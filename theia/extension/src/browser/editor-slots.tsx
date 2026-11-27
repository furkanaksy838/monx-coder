import React, { useEffect, useRef, useState } from "react";
import URI from "@theia/core/lib/common/uri";
import { DiffUris } from "@theia/core/lib/browser/diff-uris";
import { InMemoryResources } from "@theia/core/lib/common/resource";
import { MonacoEditorProvider } from "@theia/monaco/lib/browser/monaco-editor-provider";
import { MonacoDiffEditor } from "@theia/monaco/lib/browser/monaco-diff-editor";
import type { MonacoEditor } from "@theia/monaco/lib/browser/monaco-editor";
import * as monaco from "@theia/monaco-editor-core";
import type { EditorSlotProps, DiffSlotProps } from "../../../../src/contracts";

type Host = { provider: MonacoEditorProvider; resources: InMemoryResources };
let sequence = 0;
/** The open SAP sources by model: Ctrl+Space and F2 ask SAP through the editor that shows the model. */
const sapEditors = new Map<string, { complete?: EditorSlotProps["complete"]; elementInfo?: EditorSlotProps["elementInfo"] }>();
/** F2 asked for the element info at this model's cursor; the hover shows it once, not on every mouse move. */
let infoRequested = "";
let providersReady = false;
function registerSapProviders() {
  if (providersReady) return;
  providersReady = true;
  monaco.languages.registerCompletionItemProvider("abap", {
    async provideCompletionItems(text, position) {
      const owner = sapEditors.get(text.uri.toString());
      if (!owner?.complete) return { suggestions: [] };
      const proposals = await owner.complete(text.getValue(), position.lineNumber, position.column).catch(() => []);
      return {
        suggestions: proposals.map((p, i) => ({
          label: p.text.toLowerCase(),
          insertText: p.text.toLowerCase(),
          kind: p.kind === 1 ? monaco.languages.CompletionItemKind.Variable : monaco.languages.CompletionItemKind.Keyword,
          sortText: String(i).padStart(4, "0"),
          range: new monaco.Range(position.lineNumber, Math.max(position.column - p.prefixLength, 1), position.lineNumber, position.column),
        })),
      };
    },
  });
  /** F2's window in the user's words: what kind of thing the name is and its dictionary facts, not ADT's field names. */
  const KINDS: Record<string, string> = {
    "TABL/DS": "Yapı", "TABL/DT": "Tablo", "DTEL/DE": "Veri öğesi", "DOMA/DD": "Domain", "TTYP/DA": "Tablo tipi",
    "PROG/P": "Program", "PROG/I": "Include", "CLAS/OC": "Sınıf", "INTF/OI": "Arayüz", "FUGR/FF": "Fonksiyon modülü",
    "FUGR/F": "Fonksiyon grubu", "VIEW/DV": "View", "CLAS/OM": "Metot", "CLAS/OA": "Öznitelik", "INTF/IO": "Arayüz metodu",
  };
  const LABELS: Record<string, string> = {
    ddicDataElement: "Veri öğesi", ddicDataType: "Tip", ddicLength: "Uzunluk", ddicDecimals: "Ondalık",
    ddicIsKey: "Anahtar", ddicDomain: "Domain", ddicRefTable: "Referans tablo", ddicRefField: "Referans alan",
    parentName: "Üst nesne", description: "Tanım", shortText: "Tanım",
  };
  const elementInfoText = (info: { name: string; type: string; properties: { key: string; value: string }[] }) => {
    const value = (p: { key: string; value: string }) =>
      p.value === "true" ? "evet" : p.value === "false" ? "hayır"
        : /^0+\d/.test(p.value) ? String(Number(p.value)) : /ddicDataType|ddicDataElement/.test(p.key) ? p.value.toUpperCase() : p.value;
    const rows = info.properties
      .filter((p) => p.value !== "" && !(p.key === "ddicIsKey" && p.value === "false"))
      .map((p) => `| ${LABELS[p.key] || p.key.replace(/^ddic/, "").replace(/([a-z])([A-Z])/g, "$1 $2")} | \`${value(p)}\` |`);
    return [
      { value: `**${info.name.toUpperCase()}**${info.type ? ` · ${KINDS[info.type] || info.type}` : ""}` },
      ...(rows.length ? [{ value: ["| | |", "|---|---|", ...rows].join("\n") }] : []),
    ];
  };
  monaco.languages.registerHoverProvider("abap", {
    async provideHover(text, position) {
      const key = text.uri.toString();
      const owner = sapEditors.get(key);
      if (infoRequested !== key || !owner?.elementInfo) return null;
      infoRequested = "";
      const info = await owner.elementInfo(text.getValue(), position.lineNumber, position.column).catch(() => null);
      if (!info?.name) return { contents: [{ value: "SAP bu konumda bir öğe bilgisi vermedi." }] };
      const word = text.getWordAtPosition(position);
      return {
        range: word ? new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn) : undefined,
        contents: elementInfoText(info),
      };
    },
  });
}
export function TheiaCodeSlot(props: EditorSlotProps & Host) {
  const host = useRef<HTMLDivElement>(null);
  const current = useRef(props);
  current.current = props;
  const model = useRef<monaco.editor.ITextModel | undefined>(undefined);
  const control = useRef<monaco.editor.IStandaloneCodeEditor | undefined>(undefined);
  const syncing = useRef(false);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(0);
  const controlRef = (editor: monaco.editor.IStandaloneCodeEditor) => {
    control.current = editor;
    setReady((n) => n + 1);
  };
  useEffect(() => {
    let disposed = false,
      editor: MonacoEditor | undefined;
    const uri = new URI(`monx://buffers/edit-${++sequence}/${props.path}`);
    const resource = props.resources.add(uri, props.value);
    const cleanup: Array<() => void> = [];
    void props.provider
      .get(uri)
      .then((created) => {
        if (disposed) {
          created.dispose();
          return;
        }
        editor = created;
        created.document.suppressOpenEditorWhenDirty = true;
        const control = created.getControl();
        host.current!.appendChild(created.node);
        created.node.style.cssText = "width:100%;height:100%";
        created.handleVisibilityChanged(true);
        control.updateOptions({
          automaticLayout: true,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          fontSize: 13,
          wordWrap: "on",
          // fold markers always visible, as in Eclipse (VexHub screens)
          folding: true,
          showFoldingControls: "always",
        });
        const text = control.getModel()!;
        model.current = text;
        registerSapProviders();
        const modelKey = text.uri.toString();
        sapEditors.set(modelKey, {
          complete: (...a) => current.current.complete?.(...a) ?? Promise.resolve([]),
          elementInfo: (...a) => current.current.elementInfo?.(...a) ?? Promise.resolve(null),
        });
        // F2: what the name at the cursor is (Eclipse's element info), shown as a hover
        control.addAction({
          id: "monx.elementInfo",
          label: "MONX: Öğe bilgisi (F2)",
          keybindings: [monaco.KeyCode.F2],
          run: (ed) => {
            if (!current.current.elementInfo) return;
            infoRequested = modelKey;
            void ed.getAction("editor.action.showHover")?.run();
          },
        });
        controlRef(control);
        monaco.editor.setModelLanguage(text, current.current.language);
        if (text.getValue() !== current.current.value) {
          syncing.current = true;
          text.setValue(current.current.value);
          syncing.current = false;
        }
        const change = control.onDidChangeModelContent(() => {
          if (!syncing.current) current.current.onChange(text.getValue());
        });
        const cursor = control.onDidChangeCursorPosition((e) =>
          current.current.onCursor?.(e.position.lineNumber, e.position.column),
        );
        // Double-click or Ctrl+click on a name opens that object, as in SE80 and Eclipse.
        const open = (position: monaco.IPosition | null | undefined) => {
          if (!position || !current.current.onNavigate) return;
          const word = text.getWordAtPosition(position);
          if (word)
            current.current.onNavigate(word.word, text.getLineContent(position.lineNumber), {
              line: position.lineNumber,
              start: word.startColumn,
              end: word.endColumn,
            });
        };
        // Monaco listens to pointer events, which carry no click count and suppress the DOM
        // dblclick; a second press on the same spot within 500 ms is the double-click.
        let last = { at: 0, line: 0, column: 0 };
        const click = control.onMouseDown((e) => {
          const position = e.target.position;
          if (!position) return;
          if (e.event.ctrlKey || e.event.metaKey) return open(position);
          const now = Date.now();
          if (now - last.at < 500 && last.line === position.lineNumber && Math.abs(last.column - position.column) <= 2) {
            last = { at: 0, line: 0, column: 0 };
            open(position);
          } else last = { at: now, line: position.lineNumber, column: position.column };
        });
        // F2 (element info) and F3 (open the name at the cursor), sent by the shell's keybindings to the focused editor
        const onKey = (e: Event) => {
          if (!control.hasTextFocus()) return;
          const name = (e as CustomEvent<string>).detail;
          if (name === "elementInfo" && current.current.elementInfo) {
            infoRequested = modelKey;
            void control.getAction("editor.action.showHover")?.run();
          } else if (name === "navigate") open(control.getPosition());
          else if (name === "rename") void renameAtCursor();
        };
        /**
         * Eclipse's rename (Alt+Shift+R) within this source: SAP lists the places of the name in the saved source; each is
         * checked against the editor's text (unsaved edits may have moved them) and all are replaced as one undo step.
         */
        const renameAtCursor = async () => {
          const position = control.getPosition();
          const word = position && text.getWordAtPosition(position);
          const rename = current.current.rename;
          if (!word || !rename) return;
          const notify = (message: string) => control.getContribution<any>("editor.contrib.messageController")?.showMessage?.(message, position);
          let found;
          try {
            found = await rename(position!.lineNumber, word.startColumn, word.endColumn);
          } catch (e) {
            return notify(e instanceof Error ? e.message : String(e));
          }
          const oldName = found.oldName || word.word;
          if (found.objects.length > 1)
            return notify(`${oldName} birden çok nesnede kullanılıyor (${found.objects.map((o) => o.name).join(", ")}); şimdilik yalnız tek nesne içindeki ad değiştirilir.`);
          const places = found.objects[0]?.places || [];
          if (!places.length) return notify("SAP bu ad için yeniden adlandırılacak yer bulmadı.");
          const stale = places.some((p) => p.line > text.getLineCount() ||
            text.getValueInRange(new monaco.Range(p.line, p.start, p.line, p.end)).toLowerCase() !== oldName.toLowerCase());
          if (stale) return notify("Kod SAP'deki kayıtlı halinden farklı; önce kaydedin, sonra yeniden adlandırın.");
          const next = window.prompt(`${oldName} için yeni ad (${places.length} yerde değişir):`, oldName);
          if (!next || next === oldName) return;
          if (!/^[A-Za-z_][A-Za-z0-9_]{0,29}$/.test(next)) return notify("Geçersiz ad: harf ya da _ ile başlar, en fazla 30 karakter.");
          control.pushUndoStop();
          control.executeEdits("monx.rename", places.map((p) => ({
            range: new monaco.Range(p.line, p.start, p.line, p.end),
            text: oldName === oldName.toUpperCase() ? next.toUpperCase() : oldName === oldName.toLowerCase() ? next.toLowerCase() : next,
          })));
          control.pushUndoStop();
          notify(`${oldName} → ${next}: ${places.length} yer değişti (kaydedilmedi).`);
        };
        window.addEventListener("monx-sap-key", onKey);
        cleanup.push(() => window.removeEventListener("monx-sap-key", onKey));
        const resize = new ResizeObserver(() => control.layout());
        resize.observe(host.current!);
        control.layout();
        cleanup.push(
          () => change.dispose(),
          () => cursor.dispose(),
          () => click.dispose(),
          () => resize.disconnect(),
          () => sapEditors.delete(modelKey),
        );
      })
      .catch((e) => {
        if (!disposed) setError(e.message);
      });
    return () => {
      disposed = true;
      cleanup.forEach((fn) => fn());
      model.current = undefined;
      control.current = undefined;
      // Theia does not detach the node on dispose; a stale blank editor would
      // stay above the next one and push the code down.
      editor?.node.remove();
      editor?.dispose();
      resource.dispose();
    };
  }, [props.path, props.provider, props.resources]);
  // Problems of this file as squiggles, the way SE38 marks the line of a syntax error.
  useEffect(() => {
    const text = model.current;
    if (!text) return;
    monaco.editor.setModelMarkers(
      text,
      "monx-sap",
      (props.markers ?? []).map((m) => {
        const line = Math.min(Math.max(m.line, 1), text.getLineCount());
        const start = Math.max(m.column ?? text.getLineFirstNonWhitespaceColumn(line), 1);
        const word = text.getWordAtPosition({ lineNumber: line, column: start });
        return {
          severity:
            m.severity === "error"
              ? monaco.MarkerSeverity.Error
              : m.severity === "warning"
                ? monaco.MarkerSeverity.Warning
                : monaco.MarkerSeverity.Info,
          message: m.message,
          startLineNumber: line,
          startColumn: word?.startColumn ?? start,
          endLineNumber: line,
          endColumn: word?.endColumn ?? text.getLineMaxColumn(line),
        };
      }),
    );
  }, [props.markers, ready]);
  // A click in the Problems panel moves the cursor to that line.
  useEffect(() => {
    const editor = control.current;
    if (!editor || !props.reveal) return;
    const position = { lineNumber: props.reveal.line, column: props.reveal.column ?? 1 };
    editor.revealLineInCenter(position.lineNumber);
    editor.setPosition(position);
    editor.focus();
  }, [props.reveal?.at, ready]);
  useEffect(() => {
    if (model.current && model.current.getValue() !== props.value) {
      syncing.current = true;
      model.current.setValue(props.value);
      syncing.current = false;
    }
  }, [props.value]);
  return (
    <div
      className="monx-native-editor"
      ref={host}
      onKeyDownCapture={(event) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "s"
        ) {
          event.preventDefault();
          event.stopPropagation();
          current.current.onSave();
        }
        // Ctrl+F3 activates, as in SE38 (Monaco would otherwise take it as "find next selection")
        if ((event.ctrlKey || event.metaKey) && event.key === "F3" && current.current.onActivate) {
          event.preventDefault();
          event.stopPropagation();
          current.current.onActivate();
        }
      }}
    >
      {error && <p role="alert">Theia editörü açılamadı: {error}</p>}
    </div>
  );
}

export function TheiaDiffSlot(props: DiffSlotProps & Host) {
  const host = useRef<HTMLDivElement>(null);
  const current = useRef(props);
  current.current = props;
  const models = useRef<
    | { original: monaco.editor.ITextModel; modified: monaco.editor.ITextModel }
    | undefined
  >(undefined);
  const syncing = useRef(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let disposed = false,
      editor: MonacoEditor | undefined;
    const id = ++sequence;
    const original = new URI(`monx://buffers/before-${id}/${props.path}`),
      modified = new URI(`monx://buffers/after-${id}/${props.path}`);
    const resources = [
      props.resources.add(original, props.original),
      props.resources.add(modified, props.modified),
    ];
    const cleanup: Array<() => void> = [];
    void props.provider
      .get(DiffUris.encode(original, modified))
      .then((created) => {
        if (disposed) {
          created.dispose();
          return;
        }
        if (!(created instanceof MonacoDiffEditor)) {
          created.dispose();
          throw new Error("Theia diff editörü oluşturulamadı.");
        }
        editor = created;
        host.current!.appendChild(created.node);
        created.node.style.cssText = "width:100%;height:100%";
        created.handleVisibilityChanged(true);
        created.originalModel.suppressOpenEditorWhenDirty = true;
        created.modifiedModel.suppressOpenEditorWhenDirty = true;
        const control = created.diffEditor;
        control.updateOptions({
          originalEditable: false,
          readOnly: false,
          automaticLayout: true,
          renderSideBySide: true,
          scrollBeyondLastLine: false,
        });
        const pair = control.getModel()!;
        models.current = pair;
        monaco.editor.setModelLanguage(pair.original, current.current.language);
        monaco.editor.setModelLanguage(pair.modified, current.current.language);
        const change = pair.modified.onDidChangeContent(() => {
          if (!syncing.current)
            current.current.onChange(pair.modified.getValue());
        });
        // The diff widget does not size itself from its parent; pass the
        // slot's box explicitly or it collapses to a few pixels.
        const layout = () => {
          const box = host.current?.getBoundingClientRect();
          if (box) control.layout({ width: box.width, height: box.height });
        };
        const resize = new ResizeObserver(layout);
        resize.observe(host.current!);
        layout();
        cleanup.push(
          () => change.dispose(),
          () => resize.disconnect(),
        );
      })
      .catch((e) => {
        if (!disposed) setError(e.message);
      });
    return () => {
      disposed = true;
      cleanup.forEach((fn) => fn());
      models.current = undefined;
      editor?.node.remove();
      editor?.dispose();
      resources.forEach((resource) => resource.dispose());
    };
  }, [props.path, props.provider, props.resources]);
  useEffect(() => {
    if (!models.current) return;
    syncing.current = true;
    if (models.current.original.getValue() !== props.original)
      models.current.original.setValue(props.original);
    if (models.current.modified.getValue() !== props.modified)
      models.current.modified.setValue(props.modified);
    syncing.current = false;
  }, [props.original, props.modified]);
  return (
    <div className="monx-native-editor" ref={host}>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
