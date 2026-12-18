// Marks: every line marked to check later (🔖, Alt+M in the editor), and every writer's note, in one list with a link
// to the line in its conversation.
import { h, toast } from "../dom.js";
import { walk } from "../lint.js";
import { renderText } from "../markup.js";

const state = { show: "marks" };

function collect(ctx) {
  const marks = [];
  const notes = [];
  for (const entry of ctx.data.conversations) {
    walk(entry.data.body, (n) => {
      if (n.bookmark) marks.push({ entry, node: n });
      if (n.note) notes.push({ entry, node: n });
    });
    if (entry.data.noteAfter) notes.push({ entry, node: null, text: entry.data.noteAfter });
  }
  marks.sort((a, b) => (b.node.bookmark.at ?? "").localeCompare(a.node.bookmark.at ?? ""));
  return { marks, notes };
}

export function marksView(root, ctx) {
  const { marks, notes } = collect(ctx);
  const tab = (id, label, n) => h(`button.chip${state.show === id ? ".on" : ""}`, { type: "button", onclick: () => { state.show = id; ctx.redraw(); } }, `${label} (${n})`);
  root.append(h("div.chips.tr-tabs", tab("marks", "Marked to check", marks.length), tab("notes", "Notes", notes.length)));

  const list = state.show === "marks" ? marks : notes;
  if (!list.length) {
    root.append(h("p.muted", state.show === "marks"
      ? "Nothing marked. In a conversation, press Alt+M in a line (or ⋯ → Mark to check later) to come back to it here."
      : "No notes. In a conversation, ⋯ → Add a note… on any line."));
    return;
  }

  const loc = ctx.locale;
  const src = ctx.data.project.sourceLocale;
  const rows = h("div.marks-list");
  for (const r of list) {
    const n = r.node;
    const href = `${ctx.base}/conversations/${encodeURIComponent(r.entry.file.name)}${n?.lineId != null ? "/" + n.lineId : ""}`;
    const text = n?.text?.[loc] || n?.text?.[src] || n?.header?.text?.[loc] || n?.header?.text?.[src] || "";
    const speaker = n?.speaker ?? n?.header?.speaker;
    const what = n == null ? "end of the conversation" : n.kind === "line" ? null : n.kind ?? "option";
    const comment = state.show === "marks" ? n.bookmark.note : (r.text ?? n.note);
    const done = () => {
      if (state.show === "marks") delete n.bookmark;
      else if (n) delete n.note;
      else delete r.entry.data.noteAfter;
      ctx.session.changed(r.entry);
      toast(state.show === "marks" ? "Mark removed" : "Note removed");
      ctx.redraw();
    };
    rows.append(h("div.marks-row",
      h("div.marks-where",
        h("a", { href: `${ctx.base}/conversations/${encodeURIComponent(r.entry.file.name)}` }, r.entry.data.name),
        state.show === "marks" && n.bookmark.at ? h("span.dim.small", n.bookmark.at) : null),
      h("a.marks-line", { href, title: "Open the line" },
        comment ? h("div.marks-comment", comment) : null,
        h("div.marks-text",
          speaker ? h("b", (ctx.data.text(speaker, loc) ?? speaker) + "  ") : null,
          what ? h("span.dim", `${what} `) : null,
          text ? renderText(text) : n?.signal ? h("span.dim", n.signal) : null)),
      h("button.mini", { type: "button", title: state.show === "marks" ? "Checked: remove the mark" : "Done: remove the note", onclick: done }, "✓")));
  }
  root.append(rows);
}
