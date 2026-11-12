import React from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@ui5/webcomponents-react/ThemeProvider";
import { setTheme } from "@ui5/webcomponents-base/dist/config/Theme.js";
import "@ui5/webcomponents/dist/Assets.js";
import "@ui5/webcomponents-fiori/dist/Assets.js";
import "@ui5/webcomponents-icons/dist/AllIcons.js";
import "./monaco";
import { MonxDeveloper } from "./MonxDeveloper";
import "./theme-tokens.css";
import "./styles.css";
import { createHttpServices } from "./http-services";
import type { DeveloperServices } from "./contracts";

void setTheme("sap_horizon");
function ConnectedApp() {
  const [connection, setConnection] = React.useState<{
    services: DeveloperServices;
    modelName: string;
  } | null>(null);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/monx/status", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok)
          throw new Error(
            "Yerel MONX servisi başlatılamadı. npm run dev komutuyla açın.",
          );
        return response.json();
      })
      .then((status) => {
        const all = createHttpServices("/api/monx");
        setConnection({
          modelName: status.modelName,
          services: {
            ...all,
            generate: status.capabilities.generate ? all.generate : undefined,
            test: undefined,
            publish: status.capabilities.publish ? all.publish : undefined,
          },
        });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, []);
  if (error)
    return (
      <div className="startup-message" role="alert">
        {error}
      </div>
    );
  if (!connection)
    return (
      <div className="startup-message">MONX çalışma alanı hazırlanıyor…</div>
    );
  return (
    <MonxDeveloper
      services={connection.services}
      localDrafts={false}
      backendKind="local"
      modelName={connection.modelName}
    />
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider>
      <ConnectedApp />
    </ThemeProvider>
  </React.StrictMode>,
);
