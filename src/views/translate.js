// Translation workspace: every line and UI text of one language in a grid, with what's missing or outdated (the source
// changed since it was translated), a glossary, zh-Hans → zh-Hant filled from the game's own converted text, and
// drafts from Claude (marked as drafts until checked).
import { h, fail, toast, modal } from "../dom.js";
import { renderText } from "../markup.js";
import { sourceHash } from "../hash.js";
import { confirm, ask, pick } from "../pickers.js";
import { LANGUAGES } from "../project.js";
import { aiKey, setAiKey, draftTranslations, draftRequest, readAnswer } from "../ai.js";
import { toCsv, parseCsv } from "../csv.js";

const PAGE = 150;
const state = { locale: null, filter: "todo", scope: "all", query: "", limit: PAGE, tab: "texts" };

// ---- Rows -------------------------------------------------------------------------------------------

// Every text holder: lines and choice options of each conversation, then UI texts. Each row knows how to save itself.
// sourceless: also the UI texts that have no source text yet, only one in another language.
function collect(ctx, sourceless = false) {
  const { data, session } = ctx;
  const src = data.project.sourceLocale;
  const rows = [];
  let recent = [];
  const add = (r) => {
    r.before = recent.slice(-2);
    recent.push(r);
    rows.push(r);
  };
  const walk = (list, entry) => {
    for (const n of list ?? []) {
      if (n.kind === "line" && n.text?.[src]) add({ kind: "line", entry, holder: n, speaker: n.speaker, id: n.lineId });
      for (const o of n.options ?? []) {
        if (n.kind === "choice" && o.text?.[src]) add({ kind: "line", entry, holder: o, speaker: o.speaker, id: o.lineId, choice: true });
        walk(o.body, entry);
      }
      for (const c of n.cases ?? []) walk(c.body, entry);
    }
  };
  for (const entry of data.conversations) {
    recent = [];
    walk(entry.data.body, entry);
  }

  // read each time: a save that merges another device's copy replaces them
  for (const key of Object.keys(data.uiText.strings).sort()) {
    const t = data.uiText.strings[key];
    if (!t?.[src] && !(sourceless && Object.values(t ?? {}).some(Boolean))) continue;
    rows.push({ kind: "ui", key, holder: { get text() { return data.uiText.strings[key]; }, get translatedFrom() { return data.uiText.translatedFrom?.[key]; } } });
  }

  for (const r of rows) {
    // draft: made by Claude and not checked yet (its stamp says so until someone edits or accepts it)
    r.save = (loc, value, keepStamp, draft) => {
      const stamp = (text) => keepStamp ?? (draft ? "draft:" : "") + sourceHash(text ?? "");
      if (r.kind === "line") {
        const holder = r.holder;
        holder.text ??= {};
        if (value) holder.text[loc] = value;
        else delete holder.text[loc];
        holder.translatedFrom ??= {};
        if (value) holder.translatedFrom[loc] = stamp(holder.text[src]);
        else delete holder.translatedFrom[loc];
        if (!Object.keys(holder.translatedFrom).length) delete holder.translatedFrom;
        session.changed(r.entry);
      } else {
        const t = (data.uiText.strings[r.key] ??= {});
        const from = (data.uiText.translatedFrom ??= {});
        const f = (from[r.key] ??= {});
        if (loc === src && value && !t[src]) sourceArrived(f, value);
        if (value) t[loc] = value;
        else delete t[loc];
        if (value) f[loc] = stamp(t[src]);
        else delete f[loc];
        if (!Object.keys(f).length) delete from[r.key];
        session.uiTextChanged(r.key);
      }
    };
  }
  return rows;
}

// A text's source is written for the first time: what was translated before it (from another language) isn't outdated by it.
export function sourceArrived(from, text) {
  const none = sourceHash("");
  for (const [loc, stamp] of Object.entries(from ?? {})) {
    if (stamp === none) from[loc] = sourceHash(text);
    else if (stamp === `draft:${none}`) from[loc] = `draft:${sourceHash(text)}`;
  }
}

function statusOf(row, src, loc) {
  const text = row.holder.text ?? {};
  if (!text[loc]) return "missing";
  const stamp = row.holder.translatedFrom?.[loc];
  if (!stamp) return "done";
  const draft = stamp.startsWith("draft:");
  if ((draft ? stamp.slice(6) : stamp) !== sourceHash(text[src] ?? "")) return "outdated";
  return draft ? "draft" : "done";
}

const STATUS = { missing: "Missing", outdated: "Source changed", draft: "Claude's draft", done: "Done" };

// Markup that must survive translation: commands like [$wait:1] and colour tags.
const tokens = (text) => (text.match(/\[[^\]]*\]/g) ?? []).map((t) => (t.startsWith("[$") ? t : t.replace(/\d/g, "#"))).sort().join(" ");

// ---- CSV ----------------------------------------------------------------------------------------------

const rowId = (r) => (r.kind === "line" ? `${r.entry.file.name}#${r.id}` : `ui:${r.key}`);

function exportCsv(ctx, shown, src, loc, nameOf) {
  const { data } = ctx;
  const speaker = (id) => (id ? data.text(id, src) ?? id : "");
  const terms = (data.project.glossary ?? []).filter((g) => g.term && g.text?.[loc]);
  const table = [["id", "where", "speaker", "status", `source (${src})`, `translation (${loc})`, "notes"]];
  for (const r of shown) {
    const source = r.holder.text?.[src] ?? "";
    const notes = terms.filter((g) => source.includes(g.term)).map((g) => `${g.term} = ${g.text[loc]}`);
    if (r.choice) notes.unshift("choice button (keep it short)");
    table.push([rowId(r), r.kind === "line" ? r.entry.data.name : "UI text", r.kind === "line" ? speaker(r.speaker) : "", STATUS[statusOf(r, src, loc)],
      source, r.holder.text?.[loc] ?? "", notes.join("; ")]);
  }
  const a = h("a", { href: URL.createObjectURL(new Blob([toCsv(table)], { type: "text/csv;charset=utf-8" })), download: `${data.project.game} ${nameOf(loc)} (${loc}).csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast(`${shown.length} row(s) exported. Fill the translation column and bring the file back with ⇧ CSV.`);
}

async function importCsv(ctx, rows, src, nameOf) {
  const p = ctx.data.project;
  const file = await new Promise((resolve) => {
    const input = h("input", { type: "file", accept: ".csv,text/csv,.tsv,.txt", onchange: () => resolve(input.files[0] ?? null) });
    input.click();
  });
  if (!file) return;
  const table = parseCsv(await file.text());
  const head = (table.shift() ?? []).map((c) => c.trim().toLowerCase());
  const idCol = head.indexOf("id");
  const trCol = head.findIndex((c) => c.startsWith("translation"));
  const srcCol = head.findIndex((c) => c.startsWith("source"));
  if (idCol < 0 || trCol < 0) return toast("This CSV has no id or translation column (export one with ⇩ CSV to see the layout).", "bad", 8000);
  const loc = head[trCol].match(/\(([^)]+)\)/)?.[1] ?? state.locale;
  const locale = p.locales.find((l) => l.code.toLowerCase() === loc.toLowerCase());
  if (!locale || locale.code === src) return toast(`The translation column is for “${loc}”, which isn't a translation language of this game.`, "bad", 8000);
  const code = locale.code;

  const byId = new Map(rows.map((r) => [rowId(r), r]));
  const changes = [];
  const skipped = [];
  for (const cells of table) {
    const id = (cells[idCol] ?? "").trim();
    const value = (cells[trCol] ?? "").replace(/\r/g, "");
    if (!id) continue;
    const r = byId.get(id);
    if (!r) { skipped.push({ id, why: "no such line any more" }); continue; }
    const old = r.holder.text?.[code] ?? "";
    if (value === old) continue;
    const where = r.kind === "line" ? `${r.entry.data.name} · ${r.id}` : r.key;
    if (!value.trim()) { skipped.push({ id: where, why: "empty in the file (a translation is never removed by an import)" }); continue; }
    const source = r.holder.text?.[src] ?? "";
    if (tokens(value) !== tokens(source)) { skipped.push({ id: where, why: `markup differs from the source (${tokens(source) || "none"} → ${tokens(value) || "none"})`, value }); continue; }
    // translated from an older source text: keep it marked "Source changed"
    const fileSource = srcCol >= 0 ? (cells[srcCol] ?? "").replace(/\r/g, "") : source;
    changes.push({ r, where, old, value, staleSource: fileSource !== source ? fileSource : null });
  }
  if (!changes.length) {
    return modal({ title: "Nothing to import", body: h("div", h("p", `No ${locale.name} translation in ${file.name} differs from what's here.`),
      skipped.length ? skippedList(skipped) : null) });
  }
  const ok = await modal({
    title: `Import ${locale.name} from ${file.name}`, wide: true,
    body: h("div.csv-preview",
      h("p", `${changes.length} translation(s) will change.`, changes.some((c) => c.staleSource) ? " Rows whose source text changed since the export stay marked “Source changed”." : ""),
      h("div.csv-changes", changes.slice(0, 400).map((c) => h("div.csv-change",
        h("div.dim.small", c.where, c.staleSource ? h("span.warn", " · source changed since the export") : null),
        c.old ? h("div.diff-before", h("del", c.old)) : null,
        h("div.diff-after", h("ins", c.value))))),
      changes.length > 400 ? h("p.dim", `…and ${changes.length - 400} more.`) : null,
      skipped.length ? skippedList(skipped) : null),
    actions: [{ label: "Cancel", value: false }, { label: `Apply ${changes.length}`, kind: "primary", value: true }],
  });
  if (!ok) return;
  for (const c of changes) c.r.save(code, c.value, c.staleSource != null ? sourceHash(c.staleSource) : undefined);
  state.locale = code;
  toast(`Imported ${changes.length} ${locale.name} translation(s).${skipped.length ? ` ${skipped.length} row(s) left out.` : ""}`);
}

function skippedList(skipped) {
  return h("details.csv-skipped", h("summary.warn", `${skipped.length} row(s) left out`),
    h("ul", skipped.slice(0, 200).map((s) => h("li", h("b", s.id), " — ", s.why, s.value ? h("div.dim.small", s.value) : null))));
}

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

// ---- Languages ------------------------------------------------------------------------------------

// Adds a language to the game: Unity adds its Locale and text tables on the next sync (it still needs a font there).
export async function addLanguage(ctx, anchor) {
  const p = ctx.data.project;
  const have = new Set(p.locales.map((l) => l.code));
  const items = LANGUAGES.filter(([code]) => !have.has(code)).map(([code, name]) => ({ value: code, label: name, hint: code }));
  const code = (await pick(anchor, {
    title: "Add a language", items, search: true, custom: (typed) => typed,
    placeholder: "Search, or type a language code (e.g. vi, pt-PT)",
  }))?.trim();
  if (!code) return;
  if (have.has(code)) return toast("The game has that language already");
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(code)) return fail(new Error(`“${code}” isn't a language code. Use one like vi, pt-PT or zh-Hant.`));
  const name = LANGUAGES.find(([c]) => c === code)?.[1] ?? await ask({
    title: "Language name", label: `The name of ${code}, written in that language (the game's options list shows it)`,
    placeholder: "e.g. Tiếng Việt", validate: (v) => (v ? null : "Give it a name."), ok: "Add",
  });
  if (!name) return;
  p.locales.push({ code, name });
  ctx.session.projectChanged();
  state.locale = code;
  toast(`${name} added. Unity adds it on its next sync; give it a font there.`);
  ctx.redraw();
}

// Moves a language up or down the options list (Unity follows the order on its next sync).
export function moveLanguage(ctx, code, by) {
  const list = ctx.data.project.locales;
  const i = list.findIndex((l) => l.code === code);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  ctx.session.projectChanged();
  ctx.redraw();
}

// Takes a language out of the game. Its translations stay in the files, so adding it again brings them back.
export async function removeLanguage(ctx, code) {
  const p = ctx.data.project;
  const l = p.locales.find((x) => x.code === code);
  if (!l || code === p.sourceLocale) return;
  if (!(await confirm("Remove language", `Take ${l.name} out of the game? Its translations stay in the files (adding ${l.name} again brings them back). ` +
    "Unity keeps its Locale until you remove it there (the sync reports it).", "Remove", true))) return;
  p.locales = p.locales.filter((x) => x.code !== code);
  if (state.locale === code) state.locale = null;
  ctx.session.projectChanged();
  toast(`${l.name} removed`);
  ctx.redraw();
}

// ---- Page -------------------------------------------------------------------------------------------

export function translateView(root, ctx) {
  const p = ctx.data.project;
  const src = p.sourceLocale;
  const targets = p.locales.filter((l) => l.code !== src);
  const addButton = h("button.btn", { type: "button", onclick: (e) => addLanguage(ctx, e.currentTarget).catch(fail) }, "＋ Language");
  if (!targets.length) return root.append(h("p.hint", "This game has only one language so far."), addButton);
  if (!targets.some((l) => l.code === state.locale)) state.locale = targets[0].code;
  const loc = state.locale;
  const nameOf = (code) => p.locales.find((l) => l.code === code)?.name ?? code;
  const rows = collect(ctx);
  const redraw = () => ctx.redraw();

  // progress per language
  const progress = h("div.tr-progress", targets.map((l) => {
    const counts = { done: 0, outdated: 0, draft: 0, missing: 0 };
    for (const r of rows) counts[statusOf(r, src, l.code)]++;
    const total = rows.length || 1;
    return h(`button.tr-lang${l.code === loc ? ".on" : ""}`, { type: "button", onclick: () => { state.locale = l.code; state.limit = PAGE; redraw(); } },
      h("b", l.name),
      h("span.bar", h("span.done", { style: { width: `${(counts.done / total) * 100}%` } }), h("span.draft", { style: { width: `${(counts.draft / total) * 100}%` } }), h("span.outdated", { style: { width: `${(counts.outdated / total) * 100}%` } })),
      h("span.muted.small", `${counts.done} done · ${counts.draft ? `${counts.draft} draft · ` : ""}${counts.outdated} changed · ${counts.missing} missing`));
  }));

  const tabs = h("div.chips.tr-tabs", [["texts", "Texts"], ["glossary", `Glossary (${(p.glossary ?? []).length})`]].map(([id, label]) =>
    h(`button.chip${state.tab === id ? ".on" : ""}`, { type: "button", onclick: () => { state.tab = id; redraw(); } }, label)));

  progress.append(addButton);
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
    if (["missing", "outdated", "draft", "done"].includes(state.filter) && s !== state.filter) return false;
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
    toast(unknown.size ? `Filled ${todo.length}. Never seen before, left as they are: ${[...unknown].slice(0, 30).join("")}` : `Filled ${todo.length}.`, unknown.size ? "bad" : "ok", 8000);
    redraw();
  }

  const drafts = shown.filter((r) => statusOf(r, src, loc) === "draft");
  async function acceptAll() {
    if (!(await confirm("All look right", `Mark ${drafts.length} draft(s) of Claude's in ${nameOf(loc)} as checked? That's every draft in the rows this page's filters find.`, "Looks right"))) return;
    for (const r of drafts) if (statusOf(r, src, loc) === "draft") r.save(loc, r.holder.text[loc]);
    toast(`${drafts.length} draft(s) marked as checked.`);
    redraw();
  }

  root.append(...[
    h("div.tr-filters",
      select(state.filter, [["todo", "To do (missing, changed or draft)"], ["missing", "Missing"], ["outdated", "Source changed"], ["draft", "Claude's drafts"], ["done", "Done"], ["all", "Everything"]], (v) => { state.filter = v; state.limit = PAGE; redraw(); }),
      select(state.scope, [["all", "Lines and UI text"], ["lines", "Lines"], ["ui", "UI text"]], (v) => { state.scope = v; state.limit = PAGE; redraw(); }),
      search,
      h("span.muted", `${shown.length} row(s)`),
      hant ? h("button.btn.small-btn", { type: "button", onclick: () => fillHant().catch(fail) }, "Fill from 简体中文") : null,
      h("button.btn.small-btn", { type: "button", title: `The rows shown, as a CSV file to translate in Excel or Google Sheets`, onclick: () => exportCsv(ctx, shown, src, loc, nameOf) }, "⇩ CSV"),
      h("button.btn.small-btn", { type: "button", title: `Bring back a translated CSV: shows every change before saving`, onclick: () => importCsv(ctx, rows, src, nameOf).then(redraw).catch(fail) }, "⇧ CSV"),
      h("button.btn.small-btn", { type: "button", title: "Translate the missing and changed rows shown with Claude",
        onclick: () => draftRows(ctx, shown.filter((r) => ["missing", "outdated"].includes(statusOf(r, src, loc))), src, loc).then(redraw).catch(fail) }, "✦ Draft with Claude"),
      drafts.length ? h("button.btn.small-btn", { type: "button", title: "Accept every draft of Claude's in the rows found", onclick: () => acceptAll().catch(fail) }, `✓ All look right (${drafts.length})`) : null),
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

  const input = h("textarea.input.tr-input", { rows: 1, spellcheck: true, lang: loc, placeholder: "Not translated yet" });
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
    stillRight.textContent = "Still right";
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
  const stillRight = h("button.btn.small-btn", { type: "button", hidden: !["outdated", "draft"].includes(status), title: "The translation is right as it is",
    onclick: () => { r.save(loc, input.value.trim()); el.className = "tr-row done"; badge.textContent = STATUS.done; stillRight.hidden = true; } }, status === "draft" ? "Looks right" : "Still right");
  const draft = h("button.mini", { type: "button", title: "Draft this one with Claude", onclick: async () => {
    draft.disabled = true;
    try {
      if (await draftRows(ctx, [r], src, loc, true)) {
        input.value = r.holder.text?.[loc] ?? "";
        el.className = `tr-row ${statusOf(r, src, loc)}`;
        badge.textContent = STATUS[statusOf(r, src, loc)];
        stillRight.textContent = "Looks right";
        stillRight.hidden = false;
        grow();
        check();
      }
    } catch (e) { fail(e); }
    draft.disabled = false;
  } }, "✦");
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
    h("div.tr-side", badge, stillRight, h("div.tr-tools", convert, draft)));
  return el;
}

// ---- Drafts from Claude -------------------------------------------------------------------------------

const BATCH = 25;         // rows per request to the API
const CODE_BATCH = 150;   // rows per request pasted into Claude Code
const WITH = "gpsw.draftWith";     // "api" or "code", as chosen last time in this browser
const draftWith = () => localStorage.getItem(WITH) || (aiKey() ? "api" : "");

// "Draft with Claude" on the UI text page: the missing and changed texts among keys, in one language or all of them. A text
// with no source yet is drafted from a language it has, the source included.
// Returns how many were saved.
export async function draftUiTexts(ctx, anchor, keys) {
  const p = ctx.data.project;
  const src = p.sourceLocale;
  const wanted = new Set(keys);
  const rows = collect(ctx, true).filter((r) => r.kind === "ui" && wanted.has(r.key));
  const jobs = [...p.locales].sort((a, b) => (b.code === src) - (a.code === src))
    .map((l) => ({ loc: l.code, name: l.name, rows: rows.filter((r) => (l.code === src ? ["missing"] : ["missing", "outdated"]).includes(statusOf(r, src, l.code))) }))
    .filter((j) => j.rows.length);
  if (!jobs.length) { toast("Nothing missing or changed in the texts shown."); return 0; }
  if (jobs.length === 1) return draftJobs(ctx, jobs, src);
  const all = jobs.reduce((n, j) => n + j.rows.length, 0);
  const which = await pick(anchor, { title: "Draft with Claude", items: [
    { value: "", label: "All languages", hint: `${all} missing or changed` },
    ...jobs.map((j) => ({ value: j.loc, label: j.name, hint: `${j.rows.length} missing or changed` })),
  ], search: false });
  if (which === undefined) return 0;
  return draftJobs(ctx, which ? jobs.filter((j) => j.loc === which) : jobs, src);
}

export const isDraft = (ctx, key, loc) => !!ctx.data.uiText.translatedFrom?.[key]?.[loc]?.startsWith("draft:");

async function needKey(change) {
  if (aiKey() && !change) return true;
  const key = await ask({ title: "Claude API key", label: "Anthropic API key", type: "password", placeholder: "sk-ant-…", ok: "Save",
    hint: "Kept only in this browser (not in Drive or the project). Create one in the Claude Console under API keys; drafts are billed to that account.",
    validate: (v) => (v ? null : "Paste a key.") });
  if (!key) return false;
  setAiKey(key);
  return true;
}

// Drafts rows' translations with Claude and saves them as drafts. Returns how many were saved.
async function draftRows(ctx, rows, src, loc, single = false) {
  if (!rows.length) { toast("Nothing missing or changed in the rows shown."); return 0; }
  return draftJobs(ctx, [{ loc, rows }], src, single);
}

// Which Claude, and the go-ahead. Resolves with "api", "code" or null.
async function askDraft(jobs, nameOf) {
  const count = jobs.reduce((n, j) => n + j.rows.length, 0);
  const requests = jobs.reduce((n, j) => n + Math.ceil(j.rows.length / BATCH), 0);
  let how = draftWith() || "code";
  const about = h("p.hint");
  const keyTools = h("p", h("button.btn.small-btn", { type: "button", onclick: () => needKey(true).then(show).catch(fail) }, "Change key"), " ",
    h("button.btn.small-btn", { type: "button", onclick: () => { setAiKey(""); toast("Key removed from this browser."); show(); } }, "Forget key"));
  const show = () => {
    about.textContent = how === "api"
      ? `${requests} request(s), sent from this page and billed to your Anthropic API account.${aiKey() ? "" : " Asks for your API key first."}`
      : `You copy a request, paste it into a Claude Code chat, and paste the answer back here${count > CODE_BATCH ? `, ${Math.ceil(count / CODE_BATCH)} times` : ""}. No API key; it counts toward your Claude plan.`;
    keyTools.hidden = how !== "api" || !aiKey();
  };
  const option = (value, label) => h("label.toggle", h("input", { type: "radio", name: "draft-with", checked: how === value, onchange: () => { how = value; show(); } }), " ", label);
  show();
  const go = await modal({
    title: "Draft with Claude",
    body: h("div",
      h("p", `Translate ${count} text(s) into ${jobs.map((j) => nameOf(j.loc)).join(", ")}. They are saved as drafts for you to check.`),
      h("div.toggles", { role: "radiogroup", "aria-label": "Which Claude" }, option("code", "Claude Code (copy and paste)"), option("api", "Claude API (automatic)")),
      about, keyTools,
      h("p.hint", "Claude gets each text, its speaker, the two lines before it, the glossary and the style notes from the Translation page's Glossary tab.")),
    actions: [{ label: "Cancel", value: false }, { label: "Draft", kind: "primary", value: true }],
  });
  if (!go) return null;
  localStorage.setItem(WITH, how);
  return how;
}

// jobs: [{ loc, rows }]. single: one row, without asking again which Claude.
async function draftJobs(ctx, jobs, src, single = false) {
  const p = ctx.data.project;
  const nameOf = (code) => p.locales.find((l) => l.code === code)?.name ?? code;
  const how = single && draftWith() ? draftWith() : await askDraft(jobs, nameOf);
  if (!how || (how === "api" && !(await needKey()))) return 0;

  // What each text is translated from: its source, or a language it has (kept from before any draft is saved)
  const origins = new Map(jobs.flatMap((j) => j.rows).map((r) => {
    const has = [src, ...p.locales.map((l) => l.code)].filter((code) => r.holder.text?.[code]);
    const from = r.holder.text?.[src] ? src : has.find((code) => !r.holder.translatedFrom?.[code]?.startsWith("draft:")) ?? has[0];
    return [r, { from, text: r.holder.text[from] }];
  }));

  const item = (r, id, loc) => {
    const origin = origins.get(r);
    const speaker = (who) => {
      const t = ctx.data.uiText.strings[who];
      return who ? `${t?.[src] ?? who}${t?.[loc] ? ` (${t[loc]})` : ""}` : "";
    };
    return {
      id,
      kind: r.kind === "ui" ? "ui" : r.choice ? "choice" : "line",
      where: r.kind === "ui" ? r.key : r.entry.data.name,
      ...(r.kind === "line" && !r.choice ? { speaker: speaker(r.speaker) } : {}),
      ...(origin.from !== src ? { from: nameOf(origin.from) } : {}),
      source: origin.text,
      ...(r.before?.length ? { before: r.before.map((b) => ({ speaker: speaker(b.speaker), source: b.holder.text?.[src] ?? "" })) } : {}),
      ...(r.holder.text?.[loc] ? { old: r.holder.text[loc] } : {}),
    };
  };
  const language = (loc) => ({
    targetName: nameOf(loc), notes: p.translationNotes?.[loc],
    glossary: (p.glossary ?? []).filter((g) => g.term && g.text?.[loc]).map((g) => ({ term: g.term, text: g.text[loc], note: g.note })),
  });
  const base = { game: p.game ?? "the game", sourceName: nameOf(src) };
  const all = jobs.flatMap((j) => j.rows.map((r) => ({ r, loc: j.loc })));
  const saved = how === "code" ? await draftByHand(all, item, language, base) : await draftByApi(all, item, language, base, nameOf, single);
  if (!single && (saved || how === "api")) toast(saved < all.length ? `Saved ${saved} of ${all.length} draft(s).` : `Saved ${saved} draft(s). ${[...origins.values()].some((o) => o.from !== src) ? "Check them on the UI text page (dashed border)." : "Check them on the Translation page, under “Claude's drafts”."}`, saved < all.length ? "bad" : "ok", 6000);
  return saved;
}

async function draftByApi(all, item, language, base, nameOf, single) {
  const abort = new AbortController();
  const status = h("p", "Starting…");
  const progress = single ? null : h("dialog.modal", h("h2", "Drafting with Claude"), h("div.modal-body", status),
    h("div.modal-actions", h("button.btn", { type: "button", onclick: () => abort.abort() }, "Stop")));
  if (progress) { progress.addEventListener("cancel", (e) => { e.preventDefault(); abort.abort(); }); document.body.append(progress); progress.showModal(); }

  let saved = 0;
  try {
    for (let start = 0; start < all.length && !abort.signal.aborted;) {
      const { loc } = all[start];     // one language per request
      const batch = all.slice(start, start + BATCH).filter((x) => x.loc === loc);
      status.textContent = `${nameOf(loc)}: ${start + 1}–${start + batch.length} of ${all.length}…`;
      const request = () => draftTranslations({ ...base, ...language(loc), items: batch.map((x, i) => item(x.r, String(i), loc)), signal: abort.signal });
      let result;
      try { result = await request(); } catch (e) {
        if (!e.retryAfter) throw e;
        status.textContent = `Claude is busy; trying again in ${e.retryAfter} s…`;
        await new Promise((ok) => setTimeout(ok, e.retryAfter * 1000));
        result = await request();
      }
      batch.forEach((x, i) => { if (result[String(i)]) { x.r.save(loc, result[String(i)], undefined, true); saved++; } });
      start += batch.length;
    }
  } catch (e) {
    if (e.name !== "AbortError") throw Object.assign(e, { message: `${e.message}${saved ? ` (${saved} draft(s) saved before this)` : ""}` });
  } finally {
    progress?.close();
    progress?.remove();
  }
  return saved;
}

// Through Claude Code: each request is copied and its answer pasted back.
async function draftByHand(all, item, language, base) {
  let saved = 0;
  const parts = Math.ceil(all.length / CODE_BATCH);
  for (let part = 0; part < parts; part++) {
    const batch = all.slice(part * CODE_BATCH, (part + 1) * CODE_BATCH);
    const tag = Math.random().toString(36).slice(2, 5);     // an older answer pasted by mistake matches nothing
    const ids = batch.map((_, i) => `${tag}-${i + 1}`);
    const languages = [...new Set(batch.map((x) => x.loc))].map((loc) => ({
      ...language(loc), items: batch.map((x, i) => (x.loc === loc ? item(x.r, ids[i], loc) : null)).filter(Boolean),
    }));
    const answers = await exchange(draftRequest({ ...base, languages }), ids, parts > 1 ? ` (${part + 1} of ${parts})` : "");
    if (!answers) break;
    batch.forEach((x, i) => { if (answers[ids[i]]) { x.r.save(x.loc, answers[ids[i]], undefined, true); saved++; } });
  }
  return saved;
}

// Resolves with { id: text }, or null when cancelled.
function exchange(request, ids, which) {
  return new Promise((resolve) => {
    let answers = null;
    const close = (v) => { d.close(); d.remove(); resolve(v); };
    const note = h("p.hint", { role: "status" });
    const save = h("button.btn.primary", { type: "button", disabled: true, onclick: () => close(answers) }, "Save drafts");
    const box = h("textarea.input.draft-answer", { rows: 6, spellcheck: false, placeholder: "Paste Claude's answer here", "aria-label": "Claude's answer", oninput: () => {
      answers = null;
      note.className = "hint";
      note.textContent = "";
      if (box.value.trim()) {
        try {
          answers = readAnswer(box.value, ids);
          const n = Object.keys(answers).length;
          note.textContent = n < ids.length ? `${n} of ${ids.length} translations found. You can save them and draft the rest later.` : `All ${n} translations found.`;
        } catch (e) {
          note.className = "bad small";
          note.textContent = e.message;
        }
      }
      save.disabled = !answers;
    } });
    const copy = h("button.btn.primary", { type: "button", onclick: async () => {
      try {
        await navigator.clipboard.writeText(request);
        copy.textContent = "✓ Copied";
        setTimeout(() => { copy.textContent = "Copy the request"; }, 2500);
        box.focus();
      } catch {     // no clipboard access: select it to copy by hand
        text.closest("details").open = true;
        text.focus();
        text.select();
      }
    } }, "Copy the request");
    const text = h("textarea.input.draft-answer", { rows: 8, readOnly: true, spellcheck: false, "aria-label": "The request" });
    text.value = request;
    const d = h("dialog.modal", h("h2", `Draft with Claude Code${which}`),
      h("div.modal-body",
        h("p", `1. Copy the request (${ids.length} text(s)) and paste it into a new Claude Code chat.`),
        h("p", copy),
        h("details", h("summary.dim.small", "See the request"), text),
        h("p", "2. Copy Claude's whole answer and paste it here."),
        box, note),
      h("div.modal-actions", h("button.btn", { type: "button", onclick: () => close(null) }, "Cancel"), save));
    d.addEventListener("cancel", (e) => { e.preventDefault(); if (!box.value.trim()) close(null); });
    document.body.append(d);
    d.showModal();
    copy.focus();
  });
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
    h("button.btn", { type: "button", onclick: () => { list.push({ term: "", text: {} }); change(true); requestAnimationFrame(() => [...document.querySelectorAll(".tr-glossary tbody tr:last-child input")][0]?.focus()); } }, "＋ Term"),
    h("h3", "Style notes for Claude"),
    h("p.hint", "What Claude should know when drafting each language: tone, how characters speak, words to avoid."),
    h("div.tr-notes-grid", targets.map((l) => {
      const el = h("textarea.input", { rows: 3, placeholder: `${l.name}…`, onchange: () => {
        const v = el.value.trim();
        p.translationNotes ??= {};
        if (v) p.translationNotes[l.code] = v; else delete p.translationNotes[l.code];
        if (!Object.keys(p.translationNotes).length) delete p.translationNotes;
        change();
      } });
      el.value = p.translationNotes?.[l.code] ?? "";
      return h("label", h("span.field-label", l.name), el);
    })));
}
