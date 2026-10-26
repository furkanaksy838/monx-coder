import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createApi } from "./server/api";
import { serverEnvironment } from "./server/environment";

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    {
      name: "monx-local-api",
      configureServer(server) {
        if (mode !== "reference") return;
        server.middlewares.use(
          createApi(serverEnvironment(process.cwd(), mode), process.cwd()),
        );
      },
    },
  ],
  base: "./",
  build: { sourcemap: true },
  server: {
    port: mode === "reference" ? 5175 : 5174,
    strictPort: true,
    proxy:
      mode === "reference"
        ? undefined
        : {
            "^/": {
              target: "http://127.0.0.1:3000",
              ws: true,
              changeOrigin: false,
            },
          },
    fs: { deny: [".env", ".env.*", "**/.git/**", "**/server/**"] },
  },
}));
