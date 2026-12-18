// Translation drafts from Claude, called straight from the browser with the user's own API key.
// The key stays in this browser's localStorage; it is never written to Drive or the project.

const KEY = "gpsw.anthropicKey";
const MODEL = "claude-opus-5-5";
const URL = "https://api.anthropic.com/v1/messages";

export const aiKey = () => localStorage.getItem(KEY) || "";
export const setAiKey = (key) => (key ? localStorage.setItem(KEY, key) : localStorage.removeItem(KEY));

const SCHEMA = {
  type: "object",
  properties: {
    translations: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "string" }, text: { type: "string" } },
        required: ["id", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["translations"],
  additionalProperties: false,
};

// items: [{ id, kind: "line" | "ui", where, speaker, source, before: [{ speaker, source }], old }]
// Resolves with { id: text }. Throws with a readable message.
export async function draftTranslations({ game, sourceName, targetName, items, glossary, notes, signal }) {
  const system = [
    `You translate the text of "${game}", a 2D visual novel, from ${sourceName} into ${targetName}.`,
    "Write what a professional game localizer would ship: natural, in each character's voice, the same tone and register as the source, not word for word.",
    "Text in square brackets is markup the game runs, like [$wait:0.5], [$showi:book] or colour tags [c1]…[c]. Keep every bracketed token exactly as written and in the same place relative to the words around it; translate only the words.",
    "Lines are spoken by the named speaker (no speaker: narration). Choice options are what the player picks. UI text is short interface text: keep it as short as the source.",
    "\"before\" holds the lines just before a line, for context only: do not translate them.",
    "\"old\" is an earlier translation of a source that has since changed: keep its wording where the meaning did not change.",
    glossary.length ? `Always translate these terms this way:\n${glossary.map((g) => `${g.term} → ${g.text}${g.note ? ` (${g.note})` : ""}`).join("\n")}` : "",
    notes ? `Style notes for ${targetName}:\n${notes}` : "",
    "Return one translation for every id you are given.",
  ].filter(Boolean).join("\n\n");

  const res = await fetch(URL, {
    method: "POST",
    signal,
    headers: {
      "content-type": "application/json",
      "x-api-key": aiKey(),
      "anthropic-version": "2026-10-21",
      "anthropic-beta": "server-side-fallback-2026-07-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 16000,
      fallbacks: "default",
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
      system,
      messages: [{ role: "user", content: JSON.stringify(items) }],
    }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message = body?.error?.message ?? res.statusText;
    if (res.status === 401) throw new Error(`Claude didn't accept the API key: ${message}`);
    if (res.status === 429) throw Object.assign(new Error(`Claude is busy (rate limit): ${message}`), { retryAfter: Number(res.headers.get("retry-after")) || 20 });
    throw new Error(`Claude: ${message}`);
  }
  if (body.stop_reason === "refusal") throw new Error("Claude declined to translate this batch.");
  if (body.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off: try fewer rows at once.");
  const text = body.content?.filter((b) => b.type === "text").map((b) => b.text).join("") ?? "";
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error("Claude's answer wasn't valid JSON."); }
  const wanted = new Set(items.map((i) => i.id));
  const out = {};
  for (const t of parsed.translations ?? []) if (wanted.has(t.id) && typeof t.text === "string" && t.text.trim()) out[t.id] = t.text.trim();
  return out;
}
