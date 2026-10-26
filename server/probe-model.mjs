const workspace = {
  schemaVersion: 1,
  id: crypto.randomUUID(),
  name: "Bağlantı doğrulaması",
  mode: "agent",
  files: [
    {
      path: "agent.py",
      content: "def main():\n    return 0\n",
      language: "python",
    },
  ],
};
const response = await fetch("http://127.0.0.1:5174/api/monx/generate", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    workspace,
    prompt:
      "Sadece agent.py dosyasındaki main fonksiyonu 1 döndürsün. Başka dosya oluşturma.",
    contextPaths: ["agent.py"],
  }),
  signal: AbortSignal.timeout(180000),
});
const result = await response.json();
console.log(
  JSON.stringify({
    status: response.status,
    summary: result.summary,
    changes: result.changes?.map(({ path, after }) => ({ path, after })),
    error: result.error,
  }),
);
if (!response.ok) process.exitCode = 1;
