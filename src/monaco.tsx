import * as monaco from "monaco-editor/esm/vs/editor/editor.api";
import "monaco-editor/esm/vs/basic-languages/python/python.contribution";
import "monaco-editor/esm/vs/basic-languages/yaml/yaml.contribution";
import "monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution";
import "monaco-editor/esm/vs/basic-languages/xml/xml.contribution";
import "monaco-editor/esm/vs/basic-languages/abap/abap.contribution";
import "monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution";
import "monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution";
import "monaco-editor/esm/vs/language/json/monaco.contribution";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import { loader } from "@monaco-editor/react";

self.MonacoEnvironment = {
  getWorker: (_moduleId: string, label: string) =>
    label === "json" ? new JsonWorker() : new EditorWorker(),
};
monaco.editor.defineTheme("monx-fiori", {
  base: "vs",
  inherit: true,
  rules: [],
  colors: {
    "editor.background": "#ffffff",
    "editor.foreground": "#1d2d3e",
    "editor.lineHighlightBackground": "#f5f6f7",
    "editorLineNumber.foreground": "#7b91a8",
    "editor.selectionBackground": "#d3efff",
    "editorCursor.foreground": "#0070f2",
    "editorIndentGuide.background1": "#eaecee",
  },
});
loader.config({ monaco });
export { monaco };
