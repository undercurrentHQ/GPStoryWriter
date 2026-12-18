// Search (and replace) across the whole story: line and option text in the language picked above, UI text, speakers,
// flags, signals, sounds and writer's notes. Replacing works on text only and never touches markup ([c1], [$wait:…]).
import { h, fail, toast } from "../dom.js";
import { confirm } from "../pickers.js";
import { walk } from "../lint.js";

const LIMIT = 300;
// The last replace, to undo in one click (this session only): { data, query, by, at, lines: [{ entry, target, loc, before, after }], ui: [{ key, loc, before, after }] }
let lastReplace = null;
const state = { query: "", replace: "", field: "text", matchCase: false, wholeWord: false, ui: true };

const FIELDS = [
  ["text", "Text"], ["speaker", "Speaker"], ["flag", "Flag"], ["signal", "Signal"], ["sfx", "Sound"], ["note", "Note"],
];

// Markup ([c1], [$wait:0.5], [c]) stays as it is: only the text between it is searched and replaced.
const MARKUP = /(\[[^\]]*\])/;

function matcher() {
  const q = state.query;
  if (!q) return null;
  let src = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (state.wholeWord) src = `(?<![\\p{L}\\p{N}_])${src}(?![\\p{L}\\p{N}_])`;
  return new RegExp(src, state.matchCase ? "gu" : "giu");
}

const plainParts = (text) => (text ?? "").split(MARKUP);

function hits(text, re) {
  let n = 0;
  plainParts(text).forEach((part, i) => {
    if (i % 2) return;
    re.lastIndex = 0;
    n += [...part.matchAll(re)].length;
  });
  return n;
}

function replaced(text, re, by) {
  return plainParts(text).map((part, i) => (i % 2 ? part : part.replace(re, () => by))).join("");
}

// The text with the matches marked, markup left out (as the reader sees it).
function highlighted(text, re) {
  const plain = plainParts(text).filter((_, i) => i % 2 === 0).join("");
  const out = [];
  let at = 0;
  re.lastIndex = 0;
  for (const m of plain.matchAll(re)) {
    out.push(plain.slice(at, m.index), h("mark", m[0]));
    at = m.index + m[0].length;
  }
  out.push(plain.slice(at));
  return out;
}

const signalNames = (value) => (value ?? "").split("%").filter(Boolean);

// Every place that matches: { entry, node, lineId, what, text?, value? }.
function find(ctx, re) {
  const found = [];
  const loc = ctx.locale;
  const test = (s) => { re.lastIndex = 0; return re.test(s ?? ""); };
  for (const entry of ctx.data.conversations) {
    const visit = (node, label) => {
      if (!node) return;
      const lineId = node.lineId ?? null;
      switch (state.field) {
        case "text":
          if (node.text?.[loc] && hits(node.text[loc], re)) found.push({ entry, node, lineId, what: label, text: node.text[loc] });
          break;
        case "speaker":
          if (node.speaker && test(node.speaker)) found.push({ entry, node, lineId, what: label, value: node.speaker });
          break;
        case "flag":
          for (const v of [node.flag, node.when].filter(Boolean)) if (test(v)) found.push({ entry, node, lineId, what: label, value: v });
          break;
        case "signal":
          for (const v of signalNames(node.signal)) if (test(v)) found.push({ entry, node, lineId, what: label, value: v });
          break;
        case "sfx":
          if (node.sfx && test(node.sfx)) found.push({ entry, node, lineId, what: label, value: node.sfx });
          for (const m of (node.text?.[loc] ?? "").matchAll(/\[\$play:([^\]]+)\]/g)) if (test(m[1])) found.push({ entry, node, lineId, what: label, value: m[1] });
          break;
        case "note":
          if (node.note && test(node.note)) found.push({ entry, node, lineId, what: label, value: node.note });
          break;
      }
    };
    walk(entry.data.body, (n, parent) => {
      const isOption = parent && (parent.kind === "choice" || parent.kind === "condition") && parent.options?.includes(n);
      if (n.kind === "branchOn" || (!n.kind && !isOption)) return;
      visit(n, isOption ? (parent.kind === "choice" ? "option" : "condition") : n.kind === "action" ? "action" : n.kind === "line" ? "line" : n.kind);
      if (n.header) visit({ ...n.header, lineId: n.lineId, _of: n }, `${n.kind} header`);
    });
    if (state.field === "note" && entry.data.noteAfter && test(entry.data.noteAfter)) found.push({ entry, node: entry.data, lineId: null, what: "note at the end", value: entry.data.noteAfter });
  }
  return found;
}

function findUiText(ctx, re) {
  if (state.field !== "text" || !state.ui) return [];
  const out = [];
  for (const [key, texts] of Object.entries(ctx.data.uiText.strings)) {
    const t = texts?.[ctx.locale];
    if (t && hits(t, re)) out.push({ key, text: t });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

export function searchView(root, ctx) {
  if (lastReplace && lastReplace.data === ctx.data) {
    const n = lastReplace.lines.length + lastReplace.ui.length;
    root.append(h("div.undo-bar",
      h("span", `Replaced “${lastReplace.query}” with “${lastReplace.by}” in ${n} place(s) at ${lastReplace.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`),
      h("button.btn", { type: "button", onclick: () => undoReplace(ctx).catch(fail) }, "↶ Undo this replace"),
      h("button.mini.faint", { type: "button", title: "Hide (it can't be undone from here after)", onclick: () => { lastReplace = null; ctx.redraw(); } }, "✕")));
  }
  const query = h("input.input.search-query", { type: "search", placeholder: "Search the story…", value: state.query, autofocus: true });
  const replaceBox = h("input.input", { type: "text", placeholder: "Replace with…", value: state.replace });
  const field = h("select.input", { onchange: () => { state.field = field.value; ctx.redraw(); } },
    FIELDS.map(([v, label]) => h("option", { value: v, selected: v === state.field }, label)));
  const opt = (key, label) => {
    const box = h("input", { type: "checkbox", checked: state[key], onchange: () => { state[key] = box.checked; ctx.redraw(); } });
    return h("label.check", box, " ", label);
  };
  const go = () => { state.query = query.value; state.replace = replaceBox.value; ctx.redraw(); };
  query.addEventListener("keydown", (e) => e.key === "Enter" && go());
  replaceBox.addEventListener("input", () => (state.replace = replaceBox.value));

  const isText = state.field === "text";
  root.append(h("div.search-bar",
    query, field, h("button.btn.primary", { type: "button", onclick: go }, "Search"),
    h("div.search-opts", opt("matchCase", "Match case"), opt("wholeWord", "Whole word"), isText ? opt("ui", "Include UI text") : null),
    isText ? h("p.hint.small", `Text in ${ctx.data.project.locales.find((l) => l.code === ctx.locale)?.name ?? ctx.locale} (change it at the top right). Markup such as [c1] is never matched or changed.`)
      : h("p.hint.small", "To rename a flag, signal, character or sound everywhere, rename it on its own page.")));
  setTimeout(() => query.focus(), 0);

  const re = matcher();
  if (!re) return;
  const found = find(ctx, re);
  const ui = findUiText(ctx, re);
  if (!found.length && !ui.length) return root.append(h("p.muted", "Nothing found."));

  const picked = new Set(found.map((_, i) => i));
  const pickedUi = new Set(ui.map((_, i) => i));
  const count = h("span.dim");
  const updateCount = () => (count.textContent = `${picked.size + pickedUi.size} of ${found.length + ui.length} picked`);

  if (isText) {
    root.append(h("div.search-bar.replace-bar", replaceBox,
      h("button.btn", { type: "button", onclick: () => replaceAll(ctx, re, found, picked, ui, pickedUi).catch(fail) }, "Replace in the picked"), count));
    updateCount();
  }

  const rows = h("div.search-results");
  let shown = 0;
  let group = null;
  found.forEach((r, i) => {
    if (shown++ >= LIMIT) return;
    if (group?.entry !== r.entry) {
      group = { entry: r.entry, el: h("div.search-group", h("a.search-conv", { href: `${ctx.base}/conversations/${encodeURIComponent(r.entry.file.name)}` }, r.entry.data.name)) };
      rows.append(group.el);
    }
    const href = `${ctx.base}/conversations/${encodeURIComponent(r.entry.file.name)}${r.lineId != null ? "/" + r.lineId : ""}`;
    const box = isText ? h("input", { type: "checkbox", checked: true, title: "Replace here", onchange: () => { box.checked ? picked.add(i) : picked.delete(i); updateCount(); } }) : null;
    const who = r.node.speaker && state.field !== "speaker" ? h("span.search-who", ctx.data.text(r.node.speaker, ctx.locale) ?? r.node.speaker) : null;
    group.el.append(h("div.search-row", box,
      h("a.search-hit", { href }, h("span.dim.small", r.what), who, h("span.search-text", r.text != null ? highlighted(r.text, re) : highlighted(r.value, re)))));
  });
  if (ui.length) {
    const el = h("div.search-group", h("a.search-conv", { href: `${ctx.base}/text` }, "UI text"));
    ui.forEach((r, i) => {
      const box = h("input", { type: "checkbox", checked: true, onchange: () => { box.checked ? pickedUi.add(i) : pickedUi.delete(i); updateCount(); } });
      el.append(h("div.search-row", box, h("a.search-hit", { href: `${ctx.base}/text` }, h("span.dim.small", r.key), h("span.search-text", highlighted(r.text, re)))));
    });
    rows.append(el);
  }
  root.append(h("p.dim", `${found.length} in ${new Set(found.map((r) => r.entry)).size} conversation(s)${ui.length ? `, ${ui.length} in UI text` : ""}` +
    (found.length > LIMIT ? `; the first ${LIMIT} are shown (all are replaced).` : ".")), rows);
}

async function replaceAll(ctx, re, found, picked, ui, pickedUi) {
  const by = state.replace;
  const total = picked.size + pickedUi.size;
  if (!total) return toast("Nothing picked");
  if (!(await confirm("Replace", `Replace “${state.query}” with “${by}” in ${total} place(s)? Translations of the changed lines show as changed. ` +
    "Each conversation's earlier versions stay in its History.", "Replace"))) return;
  const loc = ctx.locale;
  const touched = new Set();
  const record = { data: ctx.data, query: state.query, by, at: new Date(), lines: [], ui: [] };
  found.forEach((r, i) => {
    if (!picked.has(i)) return;
    const target = r.node._of?.header ?? r.node;
    const before = target.text?.[loc];
    if (!before) return;
    const after = replaced(before, re, by);
    if (after === before) return;
    target.text[loc] = after;
    record.lines.push({ entry: r.entry, target, loc, before, after });
    touched.add(r.entry);
  });
  for (const entry of touched) ctx.session.changed(entry);
  let keys = 0;
  ui.forEach((r, i) => {
    if (!pickedUi.has(i)) return;
    const t = ctx.data.uiText.strings[r.key];
    const after = replaced(t[loc], re, by);
    if (after === t[loc]) return;
    record.ui.push({ key: r.key, loc, before: t[loc], after });
    t[loc] = after;
    ctx.session.uiTextChanged(r.key);
    keys++;
  });
  if (record.lines.length || record.ui.length) lastReplace = record;
  ctx.data.usage = null;
  toast(`Replaced in ${touched.size} conversation(s)${keys ? ` and ${keys} UI text(s)` : ""}`);
  state.query = by;
  ctx.redraw();
}

// Puts back every text the last replace changed, unless it was edited again since (those are left and counted).
async function undoReplace(ctx) {
  const r = lastReplace;
  if (!r) return;
  const n = r.lines.length + r.ui.length;
  if (!(await confirm("Undo the replace", `Put “${r.query}” back in the ${n} place(s) changed to “${r.by}”? Text edited again since is left as it is.`, "Undo"))) return;
  const touched = new Set();
  let skipped = 0;
  for (const l of r.lines) {
    if (l.target.text?.[l.loc] !== l.after) { skipped++; continue; }
    l.target.text[l.loc] = l.before;
    touched.add(l.entry);
  }
  for (const entry of touched) ctx.session.changed(entry);
  let keys = 0;
  for (const u of r.ui) {
    const t = ctx.data.uiText.strings[u.key];
    if (t?.[u.loc] !== u.after) { skipped++; continue; }
    t[u.loc] = u.before;
    ctx.session.uiTextChanged(u.key);
    keys++;
  }
  lastReplace = null;
  ctx.data.usage = null;
  toast(`Undone in ${touched.size} conversation(s)${keys ? ` and ${keys} UI text(s)` : ""}${skipped ? `; ${skipped} edited since left as they are` : ""}`, skipped ? "warn" : "ok", skipped ? 7000 : 3500);
  state.query = r.query;
  ctx.redraw();
}
