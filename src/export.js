// The story as a script to read, print or hand on (proofreading, translation, voice recording): story scenes in story
// order, their conversations in the order they're reached, lines as "Speaker: text", choices and conditions indented.
// As a printable page (Print → Save as PDF) or Markdown.
import { h, modal } from "./dom.js";
import { describeCondition } from "./markup.js";
import { storyScenesOf, signalsIn, conversationArgs } from "./storyflow.js";

// Markup as a reader sees it: colors and pauses dropped, pictures and sounds as notes.
function plain(text) {
  return (text ?? "")
    .replace(/\[c\d?\]/g, "")
    .replace(/\[\$wait:[^\]]*\]/g, "")
    .replace(/\[\$play:([^\]]*)\]/g, "(♪ $1)")
    .replace(/\[\$show\w*:([^\],]*)[^\]]*\]/g, "(picture: $1)")
    .replace(/\[\$[^\]]*\]/g, "")
    .trim();
}

// Conversations in reading order: by the first story scene they play in, then in the order they're reached there.
function readingOrder(data) {
  const p = data.project;
  const scenesOf = storyScenesOf(data);
  const sceneIndex = new Map(p.storyScenes.map((s, i) => [s.id, i]));
  const firstScene = (name) => Math.min(...[...(scenesOf.get(name) ?? [])].map((s) => sceneIndex.get(s) ?? 1e9), 1e9);
  // within a scene: preface, opening, then what they chain to, then the rest by file order
  const rank = new Map();
  let k = 0;
  const visit = (name, seen) => {
    if (!name || seen.has(name) || !data.byName.has(name)) return;
    seen.add(name);
    if (!rank.has(name)) rank.set(name, k++);
    for (const s of signalsIn(data.byName.get(name).data.body, data.signals)) for (const n of conversationArgs(s, data)) visit(n, seen);
  };
  for (const s of p.storyScenes) { const seen = new Set(); visit(s.preface, seen); visit(s.opening, seen); }
  const fileOrder = new Map(data.conversations.map((c, i) => [c.data.name, i]));
  const groups = new Map();
  for (const c of data.conversations) {
    const scene = firstScene(c.data.name);
    if (!groups.has(scene)) groups.set(scene, []);
    groups.get(scene).push(c);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([scene, list]) => ({
    scene: p.storyScenes[scene] ?? null,
    conversations: list.sort((a, b) => (rank.get(a.data.name) ?? 1e6 + fileOrder.get(a.data.name)) - (rank.get(b.data.name) ?? 1e6 + fileOrder.get(b.data.name))),
  }));
}

// → [{ type: "h1" | "h2" | "line" | "dir" | "branch", depth, speaker?, text, source?, id? }]
function blocks(data, opts) {
  const { locale, source, directions, ids, withSource } = opts;
  const name = (speaker) => data.text(speaker, locale) ?? speaker;
  const text = (t) => plain(t?.[locale]) || (t?.[source] ? `[${plain(t[source])}]` : "");
  const out = [];
  const line = (holder, depth) => {
    if (holder.variable != null) return out.push({ type: "line", depth, speaker: holder.speaker ? name(holder.speaker) : null, text: `⟨${holder.variable}⟩`, id: holder.lineId });
    const t = text(holder.text);
    if (!t) return;
    out.push({ type: "line", depth, speaker: holder.speaker ? name(holder.speaker) : null, text: t, id: holder.lineId,
      source: withSource && locale !== source ? plain(holder.text?.[source]) : null });
  };
  const directionsOf = (holder, depth) => {
    if (!directions) return;
    const bits = [holder.signal && `signal ${holder.signal.split("%").join(", ")}`, holder.flag && `sets ${holder.flag}`, holder.sfx && `♪ ${holder.sfx}`].filter(Boolean);
    if (bits.length) out.push({ type: "dir", depth, text: bits.join(" · ") });
  };
  const nodes = (list, depth) => {
    for (const n of list ?? []) {
      switch (n.kind) {
        case "line": line(n, depth); directionsOf(n, depth); break;
        case "action": directionsOf(n, depth); break;
        case "choice":
        case "condition":
          if (n.header?.text) line(n.header, depth);
          directionsOf(n.header ?? {}, depth);
          n.options.forEach((o, i) => {
            const label = n.kind === "choice" ? `Choice ${i + 1}: “${text(o.text)}”` : `If ${describeCondition(o.when)}`;
            out.push({ type: "branch", depth, text: label, id: o.lineId });
            if (n.kind === "choice" && o.speaker) directionsOf(o, depth + 1);
            nodes(o.body, depth + 1);
          });
          break;
        case "branchOn":
          for (const c of n.cases ?? []) {
            out.push({ type: "branch", depth, text: `On branch ${c.value}` });
            nodes(c.body, depth + 1);
          }
          break;
      }
    }
  };
  for (const part of readingOrder(data)) {
    const title = part.scene ? `${part.scene.id}${part.scene.nameKey?.key && data.text(part.scene.nameKey.key, locale) ? " · " + data.text(part.scene.nameKey.key, locale) : ""}` : "Other conversations";
    out.push({ type: "h1", depth: 0, text: title });
    for (const c of part.conversations) {
      out.push({ type: "h2", depth: 0, text: c.data.name });
      nodes(c.data.body, 0);
    }
  }
  if (!ids) for (const b of out) delete b.id;
  return out;
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function toHtml(data, list, opts) {
  const p = data.project;
  const lang = p.locales.find((l) => l.code === opts.locale)?.name ?? opts.locale;
  const body = list.map((b) => {
    const pad = `style="margin-left:${b.depth * 1.6}em"`;
    const id = b.id != null ? `<span class="id">${b.id}</span>` : "";
    switch (b.type) {
      case "h1": return `<h1>${esc(b.text)}</h1>`;
      case "h2": return `<h2>${esc(b.text)}</h2>`;
      case "branch": return `<p class="branch" ${pad}>${id}${esc(b.text)}</p>`;
      case "dir": return `<p class="dir" ${pad}>(${esc(b.text)})</p>`;
      default: return `<p class="${b.speaker ? "line" : "line narr"}" ${pad}>${id}${b.speaker ? `<b>${esc(b.speaker)}</b> ` : ""}${esc(b.text)}` +
        `${b.source ? `<span class="src">${esc(b.source)}</span>` : ""}</p>`;
    }
  }).join("\n");
  return `<!DOCTYPE html><html lang="${esc(opts.locale)}"><head><meta charset="utf-8"><title>${esc(p.game)} · script (${esc(lang)})</title>
<style>
body{font:15px/1.6 system-ui,"Noto Sans CJK SC","Microsoft YaHei",sans-serif;max-width:760px;margin:40px auto;padding:0 24px;color:#1c1917}
header{border-bottom:1px solid #ccc;margin-bottom:24px}header p{color:#666;margin:4px 0 16px}
h1{font-size:22px;margin:40px 0 8px;page-break-before:always}h1:first-of-type{page-break-before:avoid}
h2{font-size:15px;text-transform:uppercase;letter-spacing:.05em;color:#57534e;margin:24px 0 6px;border-bottom:1px solid #eee}
p{margin:4px 0}.narr{font-style:italic;color:#44403c}.branch{font-weight:600;color:#1d4ed8;margin-top:10px}.dir{color:#78716c;font-size:13px}
.src{display:block;color:#78716c;font-size:13px}.id{display:inline-block;min-width:3.2em;color:#a8a29e;font-size:11px;font-variant-numeric:tabular-nums}
.bar{position:sticky;top:0;background:#fff;padding:8px 0;text-align:right}@media print{.bar{display:none}body{margin:0}}
</style></head><body><div class="bar"><button onclick="print()">Print or save as PDF</button></div>
<header><h1 style="page-break-before:avoid;margin-top:0">${esc(p.game)}</h1><p>Script · ${esc(lang)} · ${new Date().toLocaleDateString()}</p></header>
${body}</body></html>`;
}

function toMarkdown(data, list, opts) {
  const lines = [`# ${data.project.game}`, "", `Script · ${data.project.locales.find((l) => l.code === opts.locale)?.name ?? opts.locale}`, ""];
  for (const b of list) {
    const pad = "  ".repeat(b.depth);
    const id = b.id != null ? `\`${b.id}\` ` : "";
    switch (b.type) {
      case "h1": lines.push("", `## ${b.text}`, ""); break;
      case "h2": lines.push("", `### ${b.text}`, ""); break;
      case "branch": lines.push(`${pad}- ${id}**${b.text}**`); break;
      case "dir": lines.push(`${pad}  *(${b.text})*`); break;
      default:
        lines.push(`${pad}${b.depth ? "  " : ""}${id}${b.speaker ? `**${b.speaker}:** ${b.text}` : `*${b.text}*`}  `);
        if (b.source) lines.push(`${pad}${b.depth ? "  " : ""}> ${b.source}  `);
    }
  }
  return lines.join("\n") + "\n";
}

export async function exportScript(ctx) {
  const p = ctx.data.project;
  const locale = h("select.input", p.locales.map((l) => h("option", { value: l.code, selected: l.code === ctx.locale }, l.name)));
  const box = (label, checked = false) => { const b = h("input", { type: "checkbox", checked }); return [b, h("label.check", b, " ", label)]; };
  const [dir, dirEl] = box("Stage directions (signals, flags, sounds)");
  const [ids, idsEl] = box("Line ids (to point at a line)");
  const [src, srcEl] = box("The source text under each translated line", true);
  const how = await modal({
    title: "Export the script",
    body: h("div.form-grid", h("label", "Language"), locale, h("label", "Include"), h("div.checks.column", dirEl, idsEl, srcEl),
      h("span"), h("p.hint.small", "Story scenes in story order, each conversation in the order it's reached. Lines not translated yet show the source text in [brackets].")),
    actions: [{ label: "Cancel", value: null }, { label: "Download Markdown", value: "md" }, { label: "Open printable page", kind: "primary", value: "html" }],
  });
  if (!how) return;
  const opts = { locale: locale.value, source: p.sourceLocale, directions: dir.checked, ids: ids.checked, withSource: src.checked };
  const list = blocks(ctx.data, opts);
  const file = `${p.game} script (${opts.locale})`;
  if (how === "html") {
    const url = URL.createObjectURL(new Blob([toHtml(ctx.data, list, opts)], { type: "text/html" }));
    window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } else {
    const a = h("a", { href: URL.createObjectURL(new Blob([toMarkdown(ctx.data, list, opts)], { type: "text/markdown" })), download: `${file}.md` });
    document.body.append(a);
    a.click();
    a.remove();
  }
}
