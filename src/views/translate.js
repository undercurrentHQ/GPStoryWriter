// Translation workspace: every line and UI text of one language in a grid, with what's missing or outdated (the source
// changed since it was translated), a glossary, and zh-Hans → zh-Hant filled from the game's own converted text.
import { h, fail, toast } from "../dom.js";
import { renderText } from "../markup.js";
import { sourceHash } from "../hash.js";
import { confirm } from "../pickers.js";

const PAGE = 150;
const state = { locale: null, filter: "todo", scope: "all", query: "", limit: PAGE, tab: "texts" };

// ---- Rows -------------------------------------------------------------------------------------------

// Every text holder: lines and choice options of each conversation, then UI texts. Each row knows how to save itself.
function collect(ctx) {
  const { data, session } = ctx;
  const src = data.project.sourceLocale;
  const rows = [];
  const walk = (list, entry) => {
    for (const n of list ?? []) {
      if (n.kind === "line" && n.text?.[src]) rows.push({ kind: "line", entry, holder: n, speaker: n.speaker, id: n.lineId });
      for (const o of n.options ?? []) {
        if (n.kind === "choice" && o.text?.[src]) rows.push({ kind: "line", entry, holder: o, speaker: o.speaker, id: o.lineId, choice: true });
        walk(o.body, entry);
      }
      for (const c of n.cases ?? []) walk(c.body, entry);
    }
  };
  for (const entry of data.conversations) walk(entry.data.body, entry);

  const strings = data.uiText.strings;
  const from = (data.uiText.translatedFrom ??= {});
  for (const key of Object.keys(strings).sort()) {
    if (!strings[key]?.[src]) continue;
    rows.push({ kind: "ui", key, holder: { get text() { return strings[key]; }, get translatedFrom() { return from[key]; } } });
  }

  for (const r of rows) {
    r.save = (loc, value, keepStamp) => {
      if (r.kind === "line") {
        const holder = r.holder;
        holder.text ??= {};
        if (value) holder.text[loc] = value;
        else delete holder.text[loc];
        holder.translatedFrom ??= {};
        if (value) holder.translatedFrom[loc] = keepStamp ?? sourceHash(holder.text[src] ?? "");
        else delete holder.translatedFrom[loc];
        if (!Object.keys(holder.translatedFrom).length) delete holder.translatedFrom;
        session.changed(r.entry);
      } else {
        const t = (strings[r.key] ??= {});
        if (value) t[loc] = value;
        else delete t[loc];
        const f = (from[r.key] ??= {});
        if (value) f[loc] = keepStamp ?? sourceHash(t[src] ?? "");
        else delete f[loc];
        if (!Object.keys(f).length) delete from[r.key];
        session.uiTextChanged(r.key);
      }
    };
  }
  return rows;
}

function statusOf(row, src, loc) {
  const text = row.holder.text ?? {};
  if (!text[loc]) return "missing";
  const stamp = row.holder.translatedFrom?.[loc];
  return stamp && stamp !== sourceHash(text[src] ?? "") ? "outdated" : "done";
}

const STATUS = { missing: "Missing", outdated: "Source changed", done: "Done" };

// Markup that must survive translation: commands like [$wait:1] and colour tags.
const tokens = (text) => (text.match(/\[[^\]]*\]/g) ?? []).map((t) => (t.startsWith("[$") ? t : t.replace(/\d/g, "#"))).sort().join(" ");

// ---- zh-Hans → zh-Hant, learned from the game's own text ---------------------------------------------

// From every text that has both, aligned character by character (same length only): the usual traditional form of
// each character, and of each pair (the pair settles characters with more than one form, like 发 → 發 / 髮).
function learnHant(rows) {
  const one = new Map();
  const two = new Map();
  const bump = (map, k, v) => {
    const m = map.get(k) ?? new Map();
    m.set(v, (m.get(v) ?? 0) + 1);
    map.set(k, m);
  };
  for (const r of rows) {
    const s = r.holder.text?.["zh-Hans"], t = r.holder.text?.["zh-Hant"];
    if (!s || !t) continue;
    const a = [...s], b = [...t];
    if (a.length !== b.length) continue;
    for (let i = 0; i < a.length; i++) {
      bump(one, a[i], b[i]);
      if (i > 0) bump(two, a[i - 1] + a[i], b[i - 1] + b[i]);
    }
  }
  const best = (m) => [...m.entries()].sort((x, y) => y[1] - x[1])[0][0];
  return {
    convert(text) {
      const a = [...text];
      const out = a.map((c) => (one.has(c) ? best(one.get(c)) : c));
      for (let i = 1; i < a.length; i++) {
        const pair = two.get(a[i - 1] + a[i]);
        if (pair) [out[i - 1], out[i]] = [...best(pair)];
      }
      return out.join("");
    },
    unknown: (text) => [...new Set([...text].filter((c) => /\p{Script=Han}/u.test(c) && !one.has(c)))],
  };
}

// ---- Page -------------------------------------------------------------------------------------------

export function translateView(root, ctx) {
  const p = ctx.data.project;
  const src = p.sourceLocale;
  const targets = p.locales.filter((l) => l.code !== src);
  if (!targets.length) return root.append(h("p.hint", "This game has only one language."));
  if (!targets.some((l) => l.code === state.locale)) state.locale = targets[0].code;
  const loc = state.locale;
  const nameOf = (code) => p.locales.find((l) => l.code === code)?.name ?? code;
  const rows = collect(ctx);
  const redraw = () => ctx.redraw();

  // progress per language
  const progress = h("div.tr-progress", targets.map((l) => {
    const counts = { done: 0, outdated: 0, missing: 0 };
    for (const r of rows) counts[statusOf(r, src, l.code)]++;
    const total = rows.length || 1;
    return h(`button.tr-lang${l.code === loc ? ".on" : ""}`, { type: "button", onclick: () => { state.locale = l.code; state.limit = PAGE; redraw(); } },
      h("b", l.name),
      h("span.bar", h("span.done", { style: { width: `${(counts.done / total) * 100}%` } }), h("span.outdated", { style: { width: `${(counts.outdated / total) * 100}%` } })),
      h("span.muted.small", `${counts.done} done · ${counts.outdated} changed · ${counts.missing} missing`));
  }));

  const tabs = h("div.chips.tr-tabs", [["texts", "Texts"], ["glossary", `Glossary (${(p.glossary ?? []).length})`]].map(([id, label]) =>
    h(`button.chip${state.tab === id ? ".on" : ""}`, { type: "button", onclick: () => { state.tab = id; redraw(); } }, label)));

  root.append(h("p.hint", `Source: ${nameOf(src)}. A translation is “changed” when its ${nameOf(src)} text was edited after it was translated.`), progress, tabs);
  if (state.tab === "glossary") return glossary(root, ctx, targets);
  texts(root, ctx, rows, src, loc, nameOf);
}

function texts(root, ctx, rows, src, loc, nameOf) {
  const p = ctx.data.project;
  const redraw = () => ctx.redraw();
  const q = state.query.trim().toLowerCase();
  const shown = rows.filter((r) => {
    if (state.scope === "lines" && r.kind !== "line") return false;
    if (state.scope === "ui" && r.kind !== "ui") return false;
    const s = statusOf(r, src, loc);
    if (state.filter === "todo" && s === "done") return false;
    if (["missing", "outdated", "done"].includes(state.filter) && s !== state.filter) return false;
    if (!q) return true;
    const where = r.kind === "line" ? r.entry.data.name : r.key;
    return `${where} ${r.holder.text?.[src] ?? ""} ${r.holder.text?.[loc] ?? ""}`.toLowerCase().includes(q);
  });

  const terms = (p.glossary ?? []).filter((g) => g.term);
  const hant = loc === "zh-Hant" && p.locales.some((l) => l.code === "zh-Hans") ? learnHant(rows) : null;

  const select = (value, options, onChange) => h("select.input", { onchange: (e) => onChange(e.target.value) },
    options.map(([v, label]) => h("option", { value: v, selected: v === value }, label)));
  const search = h("input.input.tr-search", { type: "search", placeholder: "Search text, conversation or key…", value: state.query,
    oninput: (e) => { state.query = e.target.value; state.limit = PAGE; clearTimeout(search.t); search.t = setTimeout(() => { redraw(); requestAnimationFrame(() => { const el = document.querySelector(".tr-search"); el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }); }, 300); } });

  async function fillHant() {
    const todo = shown.filter((r) => statusOf(r, src, loc) !== "done" && r.holder.text?.["zh-Hans"]);
    if (!todo.length) return toast("Nothing to fill in the rows shown.");
    if (!(await confirm("Fill from 简体中文", `Convert ${todo.length} row(s) from 简体中文 with the characters this game already uses? Check them after.`, "Fill"))) return;
    const unknown = new Set();
    for (const r of todo) {
      const s = r.holder.text["zh-Hans"];
      hant.unknown(s).forEach((c) => unknown.add(c));
      r.save(loc, hant.convert(s));
    }
    toast(unknown.size ? `Filled ${todo.length}. Never seen before, left as they are: ${[...unknown].slice(0, 30).join("")}` : `Filled ${todo.length}.`, unknown.size ? "warn" : "ok", 8000);
    redraw();
  }

  root.append(...[
    h("div.tr-filters",
      select(state.filter, [["todo", "To do (missing or changed)"], ["missing", "Missing"], ["outdated", "Source changed"], ["done", "Done"], ["all", "Everything"]], (v) => { state.filter = v; state.limit = PAGE; redraw(); }),
      select(state.scope, [["all", "Lines and UI text"], ["lines", "Lines"], ["ui", "UI text"]], (v) => { state.scope = v; state.limit = PAGE; redraw(); }),
      search,
      h("span.muted", `${shown.length} row(s)`),
      hant ? h("button.btn.small-btn", { type: "button", onclick: () => fillHant().catch(fail) }, "Fill from 简体中文") : null),
    shown.length ? null : h("p.hint", state.filter === "todo" ? `Nothing left to do in ${nameOf(loc)}.` : "No rows."),
    h("div.tr-grid", shown.slice(0, state.limit).map((r) => row(ctx, r, src, loc, terms, hant))),
    shown.length > state.limit ? h("button.btn", { type: "button", onclick: () => { state.limit += PAGE; redraw(); } }, `Show ${Math.min(PAGE, shown.length - state.limit)} more`) : null].filter(Boolean));
}

function row(ctx, r, src, loc, terms, hant) {
  const text = r.holder.text ?? {};
  const source = text[src] ?? "";
  const status = statusOf(r, src, loc);
  const el = h(`div.tr-row.${status}`);

  const where = r.kind === "line"
    ? h("div.tr-where", h("a", { href: `${ctx.base}/conversations/${encodeURIComponent(r.entry.file.name)}`, title: "Open the conversation" }, r.entry.data.name),
      h("span.dim", ` ${r.choice ? "choice" : r.speaker || "narration"}`))
    : h("div.tr-where", h("span.dim", "UI text "), h("code", r.key));

  const input = h("textarea.input.tr-input", { rows: 1, spellcheck: false, placeholder: "Not translated yet" });
  input.value = text[loc] ?? "";
  const grow = () => { input.style.height = "auto"; input.style.height = `${input.scrollHeight + 2}px`; };
  requestAnimationFrame(grow);
  const notes = h("div.tr-notes");

  const check = () => {
    const t = input.value;
    const found = terms.filter((g) => source.includes(g.term));
    notes.replaceChildren(...[
      ...found.map((g) => {
        const want = g.text?.[loc];
        const bad = want && t && !t.includes(want);
        return h(`span.chip.term${bad ? ".bad" : ""}`, { title: g.note || (bad ? "The glossary's word isn't in the translation" : "Glossary") }, g.term, " → ", want || "?");
      }),
      t && tokens(t) !== tokens(source) ? h("span.chip.bad", { title: `${source.match(/\[[^\]]*\]/g)?.join(" ") ?? "none"}` }, "markup differs from the source") : null].filter(Boolean));
  };
  check();

  input.addEventListener("input", () => { grow(); check(); });
  input.addEventListener("change", () => {
    r.save(loc, input.value.trim());
    const s = statusOf(r, src, loc);
    el.className = `tr-row ${s}`;
    badge.textContent = STATUS[s];
    stillRight.hidden = s !== "outdated";
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      input.dispatchEvent(new Event("change"));
      const all = [...document.querySelectorAll(".tr-input")];
      all[all.indexOf(input) + 1]?.focus();
    }
  });

  const badge = h("span.tr-status", STATUS[status]);
  const stillRight = h("button.btn.small-btn", { type: "button", hidden: status !== "outdated", title: "The translation still fits the new source text",
    onclick: () => { r.save(loc, input.value.trim()); el.className = "tr-row done"; badge.textContent = STATUS.done; stillRight.hidden = true; } }, "Still right");
  const convert = hant && text["zh-Hans"] ? h("button.mini", { type: "button", title: "Fill from 简体中文", onclick: () => {
    input.value = hant.convert(text["zh-Hans"]);
    input.dispatchEvent(new Event("change"));
    grow();
    check();
  } }, "繁") : null;

  const others = ctx.data.project.locales.filter((l) => l.code !== src && l.code !== loc && text[l.code]);
  el.append(where,
    h("div.tr-source", renderText(source),
      others.length ? h("div.tr-others", others.map((l) => h("div", h("span.dim", l.name + " "), text[l.code]))) : null),
    h("div.tr-edit", input, notes),
    h("div.tr-side", badge, stillRight, convert));
  return el;
}

// ---- Glossary -----------------------------------------------------------------------------------------

function glossary(root, ctx, targets) {
  const p = ctx.data.project;
  const list = (p.glossary ??= []);
  const change = (redraw) => {
    ctx.session.projectChanged();
    if (redraw) ctx.redraw();
  };
  const field = (value, onCommit, placeholder) => {
    const el = h("input.input", { placeholder, spellcheck: false, onchange: () => onCommit(el.value.trim()) });
    el.value = value ?? "";
    return el;
  };
  root.append(
    h("p.hint", "Names and words that must always be translated the same way. Rows using a term show what it should become, and warn when the translation doesn't use it."),
    h("table.tr-glossary",
      h("thead", h("tr", h("th", p.locales.find((l) => l.code === p.sourceLocale)?.name ?? p.sourceLocale), targets.map((l) => h("th", l.name)), h("th", "Note"), h("th"))),
      h("tbody", list.map((g, i) => h("tr",
        h("td", field(g.term, (v) => { g.term = v; change(); }, "term")),
        targets.map((l) => h("td", field(g.text?.[l.code], (v) => { g.text ??= {}; if (v) g.text[l.code] = v; else delete g.text[l.code]; change(); }, "—"))),
        h("td", field(g.note, (v) => { if (v) g.note = v; else delete g.note; change(); }, "")),
        h("td", h("button.mini", { type: "button", title: "Remove", onclick: () => { list.splice(i, 1); change(true); } }, "✕")))))),
    h("button.btn", { type: "button", onclick: () => { list.push({ term: "", text: {} }); change(true); requestAnimationFrame(() => [...document.querySelectorAll(".tr-glossary tbody tr:last-child input")][0]?.focus()); } }, "＋ Term"));
}
