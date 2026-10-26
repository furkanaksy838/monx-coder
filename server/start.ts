import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { createApi } from "./api.ts";

const root = process.cwd(),
  dist = resolve(root, "dist"),
  api = createApi(process.env, root),
  port = Number(process.env.PORT || 5174);
const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".map": "application/json",
};
createServer(async (req, res) => {
  const url = new URL(
    req.url || "/",
    `http://${req.headers.host || "127.0.0.1"}`,
  );
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    res.writeHead(403).end();
    return;
  }
  if (url.pathname.startsWith("/api/monx")) {
    await api(req, res);
    return;
  }
  if (!["GET", "HEAD"].includes(req.method || "GET")) {
    res.writeHead(405).end();
    return;
  }
  try {
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.split("/").some((segment) => segment.startsWith("."))) {
      res.writeHead(404).end();
      return;
    }
    const file = resolve(dist, "." + pathname);
    if (file !== dist && !file.startsWith(dist + sep)) {
      res.writeHead(403).end();
      return;
    }
    let content: Buffer, type: string;
    try {
      content = await readFile(
        file === dist ? resolve(dist, "index.html") : file,
      );
      type =
        file === dist
          ? mime[".html"]
          : mime[extname(file)] || "application/octet-stream";
    } catch {
      if (extname(pathname)) {
        res.writeHead(404).end();
        return;
      }
      content = await readFile(resolve(dist, "index.html"));
      type = mime[".html"];
    }
    res.setHeader("Content-Type", type);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    );
    res.end(req.method === "HEAD" ? undefined : content);
  } catch {
    res
      .writeHead(500)
      .end("Uygulama açılamadı. Önce npm run build çalıştırın.");
  }
}).listen(port, "127.0.0.1", () =>
  console.log(`monX Developer: http://127.0.0.1:${port}/`),
);
