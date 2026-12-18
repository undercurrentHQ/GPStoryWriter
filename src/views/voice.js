// One character's lines: everything they say, in story order (conversations by the first story scene that reaches them,
// then the rest by group), each linked to its line. For reading a voice through, start to end.
import { h } from "../dom.js";
import { walk } from "../lint.js";
import { renderText } from "../markup.js";
import { storyScenesOf } from "../storyflow.js";
import { wordCount } from "./content.js";

const state = { context: false, filter: "" };

function collect(ctx, id) {
  const { data } = ctx;
  const p = data.project;
  const scenesOf = storyScenesOf(data);
  const order = new Map(p.storyScenes.map((s, i) => [s.id, i]));
  const firstScene = (name) => [...(scenesOf.get(name) ?? [])].sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9))[0] ?? null;
  const out = [];
  for (const entry of data.conversations) {
    const lines = [];
    let before = null;
    walk(entry.data.body, (n) => {
      for (const holder of [n.header, n]) {
        if (!holder || (holder.text == null && holder.speaker == null)) continue;
        if (holder.speaker === id) lines.push({ holder, lineId: n.lineId, before });
        if (holder.text) before = holder;
      }
    });
    if (lines.length) {
      const scene = firstScene(entry.data.name);
      out.push({ entry, lines, scene, sort: [scene != null ? order.get(scene) : 1e9, entry.data.scene ?? 0, entry.data.id ?? 0] });
    }
  }
  out.sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1] - b.sort[1] || a.sort[2] - b.sort[2]);
  return out;
}

export function characterLines(root, ctx, id) {
  const { data } = ctx;
  const loc = ctx.locale;
  const src = data.project.sourceLocale;
  const name = (s) => (s ? data.text(s, loc) ?? s : "Narration");
  const known = data.project.characters.some((c) => c.id === id);
  const convs = collect(ctx, id);
  const total = convs.reduce((t, c) => t + c.lines.length, 0);
  const words = convs.reduce((t, c) => t + c.lines.reduce((s, l) => s + wordCount(l.holder.text?.[src], src), 0), 0);

  const list = h("div.voice-list");
  const draw = () => {
    const q = state.filter.trim().toLowerCase();
    list.replaceChildren();
    let shown = 0;
    let lastScene;
    for (const c of convs) {
      const lines = q ? c.lines.filter((l) => Object.values(l.holder.text ?? {}).some((t) => t.toLowerCase().includes(q))) : c.lines;
      if (!lines.length) continue;
      shown += lines.length;
      if (c.scene !== lastScene) {
        lastScene = c.scene;
        list.append(h("h3.voice-scene", c.scene ?? "Not placed in a story scene"));
      }
      const file = encodeURIComponent(c.entry.file.name);
      list.append(h("section.voice-conv",
        h("a.voice-conv-name", { href: `${ctx.base}/conversations/${file}` }, c.entry.data.name, h("span.dim", ` ${lines.length}`)),
        lines.map((l) => {
          const text = l.holder.text?.[loc];
          return h("div.voice-line",
            state.context && l.before && l.before.speaker !== id ? h("div.voice-before", h("b", name(l.before.speaker) + "  "), renderText(l.before.text?.[loc] || l.before.text?.[src] || "")) : null,
            h("a.voice-text", { href: `${ctx.base}/conversations/${file}/${l.lineId}`, title: "Open the line" },
              text ? renderText(text) : h("span.dim", l.holder.text?.[src] ? ["not translated: ", renderText(l.holder.text[src])] : "(empty)")),
            loc !== src && text ? h("div.voice-source.dim", renderText(l.holder.text?.[src] ?? "")) : null);
        })));
    }
    if (!shown) list.append(h("p.muted", q ? "No line matches." : `${name(id)} has no lines yet.`));
  };

  const filter = h("input.input.search", { type: "search", placeholder: "Find in these lines…", value: state.filter, oninput: () => { state.filter = filter.value; draw(); } });
  root.append(
    h("p", h("a", { href: `${ctx.base}/characters` }, "← Characters")),
    h("div.voice-head",
      h("h2", name(id), name(id) !== id ? h("span.dim", ` ${id}`) : null, known ? null : h("span.warn", " not a character")),
      h("span.dim", `${total} line(s) in ${convs.length} conversation(s) · ${words.toLocaleString()} ${/^(zh|ja|ko)/.test(src) ? "characters" : "words"}`)),
    h("div.tr-filters", filter,
      h("label.toggle", h("input", { type: "checkbox", checked: state.context, onchange: (e) => { state.context = e.target.checked; draw(); } }), " Show the line before")),
    list);
  draw();
}
