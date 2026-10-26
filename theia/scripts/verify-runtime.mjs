// Read-only integration check through Theia's real WebSocket RPC transport.
import "reflect-metadata";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
require("@theia/core/lib/common/message-rpc");
const { io } = require("socket.io-client");
const {
  WebSocketChannel,
} = require("@theia/core/lib/common/messaging/web-socket-channel");
const {
  ChannelMultiplexer,
} = require("@theia/core/lib/common/message-rpc/channel");
const {
  RpcProxyFactory,
} = require("@theia/core/lib/common/messaging/proxy-factory");
const base = process.env.MONX_TEST_URL || "http://127.0.0.1:3000";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base))
  throw new Error("Yalnız loopback test adresi kullanılabilir.");
const deadline = setTimeout(() => {
  console.error("Theia RPC doğrulaması zaman aşımına uğradı.");
  process.exit(1);
}, 60000);
async function connect() {
  const socket = io(`${base}/services`, {
    transports: ["websocket"],
    reconnection: false,
    extraHeaders: { Origin: base, Cookie: cookie },
  });
  const channel = new WebSocketChannel(socket),
    mux = new ChannelMultiplexer(channel);
  await new Promise((resolve, reject) => {
    socket.once("connect_error", reject);
    socket.once("connect", () =>
      socket.emit("initialConnection", randomUUID()),
    );
    socket.once("initialConnection", resolve);
  });
  return {
    socket,
    mux,
    async proxy(path, target = {}) {
      const factory = new RpcProxyFactory(target);
      factory.listen(await mux.open(path));
      return factory.createProxy();
    },
    close() {
      mux.dispose();
      socket.disconnect();
    },
  };
}
const clients = [];
let cookie = "";
try {
  const response = await fetch(`${base}/api/monx/runtime`);
  cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";", 1)[0])
    .join("; ");
  const runtime = await response.json();
  assert.equal(runtime.framework, "Eclipse Theia");
  assert.equal(runtime.version, "1.76.0");
  assert.equal(runtime.sapWrites, false);
  const first = await connect(),
    second = await connect();
  clients.push(first, second);
  const contextA = await (
    await first.proxy("/services/monx/session")
  ).getContext();
  const contextB = await (
    await second.proxy("/services/monx/session")
  ).getContext();
  assert.notEqual(contextA.connectionId, contextB.connectionId);
  const workspaceService = await first.proxy("/services/workspace");
  for (const uri of ["", "monx://workspace", "monx://workspace/"])
    await workspaceService.setMostRecentlyUsedWorkspace(uri);
  await assert.rejects(() =>
    workspaceService.setMostRecentlyUsedWorkspace("file:///C:/private"),
  );
  const fileClient = {
    notifyDidChangeFile() {},
    notifyFileWatchError() {},
    notifyDidChangeCapabilities() {},
    notifyDidChangeReadOnlyMessage() {},
    onFileStreamData() {},
    onFileStreamEnd() {},
  };
  const filesA = await first.proxy("/services/remote-filesystem", fileClient),
    filesB = await second.proxy("/services/remote-filesystem", fileClient);
  await assert.rejects(() => filesA.readFile("file:///C:/private/.env.local"));
  const sapA = await first.proxy("/services/monx/sap"),
    sapB = await second.proxy("/services/monx/sap");
  const search = await sapA.search("Z*", "PROG/P");
  assert(search.objects.length > 0);
  const object = search.objects.find((item) => item.sourceAvailable);
  assert(object);
  await assert.rejects(() => sapB.open(object.uri));
  const workspace = await sapA.open(object.uri);
  assert(
    workspace.files.some(
      (file) => file.language === "abap" && file.content.length,
    ),
  );
  const source = workspace.files.find((file) => file.language === "abap");
  const uri = `monx://workspace/${encodeURIComponent(workspace.id)}/${source.path}`;
  await filesA.readFile(uri);
  await assert.rejects(() => filesB.readFile(uri));
  const ai = await (await first.proxy("/services/monx/ai")).configure();
  assert(ai.configured);
  const registry = await first.proxy(
    "/services/languageModelRegistryDelegatePath",
  );
  const descriptions = await registry.getLanguageModelDescriptions();
  assert(
    descriptions.some(
      (model) => model.id === "monx-coder" && model.status.status === "ready",
    ),
  );
  const model = await first.proxy("/services/languageModelDelegatePath", {
    send() {},
    error() {},
    toolCall() {
      throw new Error("Bu bağlantı testi araç çalıştırmaz.");
    },
  });
  const answer = await model.request(
    "monx-coder",
    {
      sessionId: randomUUID(),
      requestId: randomUUID(),
      messages: [{ actor: "user", type: "text", text: "Yalnız MONX yaz." }],
      settings: {
        stream: false,
        max_tokens: 128,
        temperature: 0,
        chat_template_kwargs: { enable_thinking: false },
      },
    },
    randomUUID(),
  );
  assert.equal(typeof answer.text, "string");
  assert(answer.text.trim().length > 0);
  console.log(
    JSON.stringify({
      framework: runtime.framework,
      version: runtime.version,
      extensions: runtime.extensions.length,
      distinctConnectionContexts: true,
      virtualWorkspaceStartup: true,
      diskUriRejected: true,
      sapSearchCount: search.objects.length,
      sapSourceOpened: true,
      otherConnectionSourceRejected: true,
      modelConfigured: true,
      modelAnswered: true,
      sapWrites: false,
      uiVerified: false,
    }),
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  clients.forEach((client) => client.close());
  clearTimeout(deadline);
}
