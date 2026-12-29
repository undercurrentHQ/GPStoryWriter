// The page of one of the game's own lists (game-lists.js): its entries in order, each with the fields Unity described.
// Every change saves itself (project.json), and the game's own part of Unity's sync makes the assets.
import { h, fail, toast } from "../dom.js";
import { pick, menu, ask, confirm } from "../pickers.js";
import { parseSignals } from "../project.js";
import { walk } from "../lint.js";
import { listOfPage, entriesOf, oneOf, choicesOf, valueOf, valueText, isShown, pictureOf, summaryOf, entryProblems, entryUses } from "../game-lists.js";
import { whenDialog, describeWhen, ruleList } from "./world.js";
import { pickerButton, toggle, validId } from "./content.js";

const an = (one) => `${/^[aeiou]/i.test(one) ? "an" : "a"} ${one}`;
const open = new Set();     // "list/id" of the entries shown in full
const keyOf = (list, id) => `${list.key}/${id}`;

// Opens an entry's page on it (from a conversation, or Ctrl+K).
export function openEntry(ctx, listKey, id) {
  open.add(`${listKey}/${id}`);
  scrollTo.id = id;
  const href = `${ctx.base}/list-${listKey}`;
  if (location.hash === href) dispatchEvent(new HashChangeEvent("hashchange"));
  else location.hash = href;
}
const scrollTo = { id: null };

export const picture = (src, cls = "") => h(`span.entry-pic${cls}`, src ? h("img", { src, alt: "" }) : null);

export function choiceItems(data, from) {
  return (choicesOf(data, from) ?? []).map((c) => ({ value: c.id, label: String(c.name ?? c.id), hint: c.hint || "", group: c.group, icon: c.picture ? picture(c.picture, ".small") : null }));
}

export function gameListPage(root, ctx) {
  const { data } = ctx;
  const list = listOfPage(data, ctx.section);
  if (!list) return root.append(h("p.hint", "This game has no such list (any more)."));
  const entries = entriesOf(data, list.key);
  if (!list.fields) {
    return root.append(h("p.hint", "Unity hasn't said yet what these are made of: sync the game in Unity, then come back to this page."),
      h("ul", entries.map((e) => h("li", e.id))));
  }
  const one = oneOf(list);
  const save = () => ctx.session.projectChanged();
  const change = () => { save(); ctx.redraw(); };

  async function add() {
    const taken = [...entries.map((e) => e.id), ...(data.unityGame?.choices?.[list.key] ?? []).map((c) => String(c.id))];
    const id = await ask({ title: `New ${one}`, label: "Id (letters and digits)", hint: "The game and its saves know it by this Id, so settle on it before the game is out.", validate: validId(taken, an(one)), ok: "Create" });
    if (!id) return;
    ((data.project.gameLists ??= {})[list.key] ??= []).push({ id });
    open.add(keyOf(list, id));
    scrollTo.id = id;
    change();
  }

  async function rename(e) {
    const id = await ask({ title: `Rename the ${one}`, label: "Id", value: e.id, hint: "Saves made before know it by the old Id. Fine before release.", validate: (v) => (v === e.id ? "" : validId(entries.map((x) => x.id), an(one))(v)), ok: "Rename" });
    if (!id || id === e.id) return;
    const uses = entryUses(data, list.key, e.id, { walk, parseSignals });
    for (const u of uses) { u.set(id); if (u.entry) ctx.session.changed(u.entry); }
    if (open.delete(keyOf(list, e.id))) open.add(keyOf(list, id));
    e.id = id;
    if (uses.length) toast(`Renamed, also in ${[...new Set(uses.map((u) => u.where))].join(", ")}.`);
    change();
  }

  async function remove(e) {
    const uses = [...new Set(entryUses(data, list.key, e.id, { walk, parseSignals }).map((u) => u.where))];
    if (!(await confirm(`Delete ${one}`, uses.length ? `${e.id} is still named in ${uses.join(", ")}. Delete it anyway?` : `Delete ${e.id}? Its conversations stay.`, "Delete", true))) return;
    entries.splice(entries.indexOf(e), 1);
    change();
  }

  const move = (e, by) => { const i = entries.indexOf(e); entries.splice(i, 1); entries.splice(i + by, 0, e); change(); };
  function duplicate(e) {
    let n = 2;
    while (entries.some((x) => x.id.toLowerCase() === `${e.id}${n}`.toLowerCase())) n++;
    entries.splice(entries.indexOf(e) + 1, 0, { ...structuredClone(e), id: `${e.id}${n}` });
    open.add(keyOf(list, `${e.id}${n}`));
    change();
  }

  // Nothing is written for a value that is the default: Unity has the same one.
  function set(f, e, v) {
    if (v == null || v === "" || v === (f.default ?? null)) delete e[f.key];
    else e[f.key] = v;
    change();
  }

  // extras of a rule use the same controls: holder is the entry or the rule
  function control(f, holder, onSet) {
    const v = valueOf(f, holder);
    switch (f.kind) {
      case "Toggle": return toggle(f.label, !!v, onSet, f.hint);
      case "Select": return h("select.input", { "aria-label": f.label, onchange: (ev) => onSet(ev.target.value) }, (f.options ?? []).map((o) => h("option", { value: o.id, selected: o.id === v }, o.name)));
      case "Choice": {
        const known = v == null || v === "" || !choicesOf(data, f.from) || choicesOf(data, f.from).some((c) => String(c.id) === String(v));
        const b = pickerButton(v == null || v === "" ? "" : valueText(data, f, v), f.empty ?? "pick…", async (a) => {
          const none = "\u0000none";
          const x = await pick(a, { title: f.label, current: v ?? none, search: true, items: [...(f.empty ? [{ value: none, label: f.empty }] : []), ...choiceItems(data, f.from)], emptyText: "Unity hasn't sent any yet." });
          if (x !== undefined) onSet(x === none ? null : x);
        });
        if (!known) b.classList.add("bad");
        return b;
      }
      case "Character": {
        const b = pickerButton(v ? data.text(v, ctx.locale) ?? v : "", f.empty ?? "pick a character…", async (a) => {
          const x = await pick(a, { title: f.label, current: v ?? "", search: true, items: [{ value: "", label: f.empty ?? "Nobody" }, ...data.project.characters.map((c) => ({ value: c.id, label: data.text(c.id, ctx.locale) ?? c.id, hint: c.id }))] });
          if (x !== undefined) onSet(x);
        });
        if (v && !data.characters.has(v)) b.classList.add("bad");
        return b;
      }
      case "Number": {
        const el = h("input.input.number-field", { type: "number", min: String(f.min ?? 0), max: f.max != null ? String(f.max) : null, step: "1", "aria-label": f.label, placeholder: f.empty ?? "", onchange: () => {
          if (el.value === "") return onSet(null);
          const n = Math.round(Number(el.value));
          onSet(Math.max(f.min ?? 0, Math.min(f.max ?? Infinity, n)));
        } });
        el.value = v ?? "";
        return el;
      }
      case "Text": {
        const el = h("input.input.text-field", { "aria-label": f.label, placeholder: f.empty ?? "", onchange: () => onSet(el.value.trim()) });
        el.value = v ?? "";
        return el;
      }
      default: return h("span.dim", `(${f.kind}: this Story Writer is too old to change it; reload the page)`);
    }
  }

  const when = (f, e) => h("button.btn.cond-value", { type: "button", onclick: async () => {
    const v = await whenDialog(ctx, e[f.key]);
    if (v) set(f, e, v.requirements.length ? v : null);
  } }, describeWhen(e[f.key]));

  const rules = (f, e) => ruleList(ctx, e[f.key] ?? [], () => save(), {
    presentation: false,
    // the list is only written once it has a rule
    keep: (all) => { if (all.length) e[f.key] = all; else delete e[f.key]; },
    extra: (r) => (f.extra ?? []).map((x) => h("label.rule-extra", { title: x.hint ?? "" }, h("span.dim", x.label), control(x, r, (v) => {
      if (v == null || v === "" || v === (x.default ?? null)) delete r[x.key];
      else r[x.key] = v;
      change();
    }))),
  });

  function row(f, e) {
    if (!isShown(list, f, e)) return null;
    if (f.kind === "Rules") return h("div.entry-rules", h("h3", f.label), f.hint ? h("p.hint", f.hint) : null, rules(f, e));
    if (f.kind === "Toggle") return h("div.entry-field.wide", control(f, e, (v) => set(f, e, v)));
    return h("div.entry-field", h("span.field-label", { title: f.hint ?? "" }, f.label), f.kind === "When" ? when(f, e) : control(f, e, (v) => set(f, e, v)), f.hint ? h("span.hint", f.hint) : null);
  }

  function body(e) {
    const groups = [];
    for (const f of list.fields) {
      if (!groups.length || (f.group && f.group !== groups.at(-1).name)) groups.push({ name: f.group ?? "", fields: [] });
      groups.at(-1).fields.push(f);
    }
    return h("div.entry-body", groups.map((g) => h("section.entry-group", g.name ? h("h2", g.name) : null, g.fields.map((f) => row(f, e)))));
  }

  const card = (e, i) => {
    const key = keyOf(list, e.id);
    const isOpen = open.has(key);
    const problems = entryProblems(data, list, e);
    const src = pictureOf(data, list, e);
    return h("li.card.entry-card", { dataset: { id: e.id } },
      h("div.entry-head",
        h("button.entry-open", { type: "button", "aria-expanded": String(isOpen), onclick: () => { if (!open.delete(key)) open.add(key); ctx.redraw(); } },
          picture(src), h("span.entry-name", h("b", e.id), h("span.muted", summaryOf(data, list, e))), h("span.dim", isOpen ? "▾" : "▸")),
        problems.length ? h("span.badge.bad", { title: problems.join("\n") }, `⚠ ${problems.length}`) : null,
        h("button.mini", { type: "button", title: "More", "aria-label": `${e.id}: more`, onclick: (ev) => menu(ev.currentTarget, [
          i > 0 ? { icon: "↑", label: "Move up", run: () => move(e, -1) } : null,
          i < entries.length - 1 ? { icon: "↓", label: "Move down", run: () => move(e, 1) } : null,
          { icon: "⧉", label: "Duplicate", run: () => duplicate(e) },
          { icon: "✎", label: "Rename…", run: () => rename(e) },
          { icon: "🗑", label: `Delete ${one}`, danger: true, run: () => remove(e) },
        ]).catch(fail) }, "⋯")),
      isOpen && problems.length ? h("ul.entry-problems", problems.map((p) => h("li.bad", p))) : null,
      isOpen ? body(e) : null);
  };

  const onlyUnity = (data.unityGame?.choices?.[list.key] ?? []).filter((c) => !entries.some((e) => e.id === c.id));
  root.append(...[
    list.hint ? h("p.hint", list.hint) : null,
    entries.length ? h("ol.entry-list", entries.map(card)) : h("p.dim", `No ${one} yet.`),
    h("button.btn", { type: "button", onclick: () => add().catch(fail) }, `＋ ${one[0].toUpperCase()}${one.slice(1)}`),
    onlyUnity.length ? h("p.hint", `Only in Unity, not changed here: ${onlyUnity.map((c) => c.name ?? c.id).join(", ")}.`) : null,
  ].filter(Boolean));

  if (scrollTo.id) {
    const el = root.querySelector(`[data-id="${CSS.escape(scrollTo.id)}"]`);
    scrollTo.id = null;
    if (el) requestAnimationFrame(() => el.scrollIntoView({ block: "start" }));
  }
}
