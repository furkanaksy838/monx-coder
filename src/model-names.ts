/**
 * A model's name as people say it ("Claude Sonnet 4.5", "GPT-4o mini", "Gemini 2.5 Pro") instead of its raw id
 * ("us.anthropic.claude-sonnet-4-5-20250929-v1:0"). Unknown ids come back as they are.
 */
export function friendlyModel(raw: string | null | undefined): string {
  const id = String(raw || "").trim();
  if (!id) return "";
  // already a display name
  if (/\s/.test(id) && /[A-Z]/.test(id)) return id;
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  const bare = id
    .toLowerCase()
    .replace(/\[[^\]]*\]$/, "") // "[1m]"
    .replace(/^.*\//, "") // "azure/…", "models/…"
    .replace(/^(?:[a-z]{2}\.)?(?:anthropic|openai|google|meta|mistral)\./, "") // Bedrock prefixes
    .replace(/(?:-v\d+(?::\d+)?)$/, "") // "-v1:0"
    .replace(/[@-]20\d{6}$/, "") // a date
    .replace(/-latest$/, "")
    .replace(/-preview(?:-\d{2}-\d{2,4})?$/, "");
  let m = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?$/.exec(bare);
  if (m) return `Claude ${cap(m[1])} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
  m = /^claude-(\d+)(?:-(\d{1,2}))?-(opus|sonnet|haiku)$/.exec(bare);
  if (m) return `Claude ${cap(m[3])} ${m[1]}${m[2] ? `.${m[2]}` : ""}`;
  m = /^gpt-(\d+(?:\.\d+)?)(o)?(?:-(mini|nano|turbo|pro))?$/.exec(bare);
  if (m) return `GPT-${m[1]}${m[2] || ""}${m[3] ? ` ${m[3]}` : ""}`;
  m = /^o(\d+)(?:-(mini|pro))?$/.exec(bare);
  if (m) return `o${m[1]}${m[2] ? ` ${m[2]}` : ""}`;
  m = /^gemini-(\d+(?:\.\d+)?)-(pro|flash)(?:-(lite))?/.exec(bare);
  if (m) return `Gemini ${m[1]} ${cap(m[2])}${m[3] ? " Lite" : ""}`;
  // open models behind a vendor path: nvidia/nemotron-3-ultra-253b-v1, meta-llama/llama-3.3-70b-instruct
  if (/^(nemotron|llama|qwen|deepseek|mistral|mixtral|gemma|phi|kimi|glm)/.test(bare)) {
    const words = bare.replace(/-(instruct|chat|it|fp8|awq)$/g, "").split(/[-_]/).filter(Boolean)
      .map((w) => (/^\d+(\.\d+)?[bm]$/.test(w) ? w.toUpperCase() : /^\d/.test(w) ? w : cap(w)));
    return words.join(" ");
  }
  return id;
}
