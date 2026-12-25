// Changing a whole scene (chains.js): adding, moving and splitting its sections, their links, their phone chat, and
// undoing the last of these. Unity gets ordinary conversations with ordinary Next_ signals.
import { h, toast, fail } from "./dom.js";
import { ask, confirm, pick } from "./pickers.js";
import { replaceInPlace } from "./session.js";
import { conversationStarts } from "./places.js";
import { createConversation, removeConversation, nameProblem } from "./conversations.js";
import { hasOutline, storyOutline, convHref, setReadingOrder, sceneTitle, numberOf, sectionLabel } from "./outline.js";
import { chainOf, applyOrder, orderProblem, delayOf, setDelay, splitProblem, takeTail, startsGame, endingAt } from "./chains.js";

// How conversations open: a whole story scene (or line of conversations) on one page, or one section. Games with story
// scenes start with the page, others with the section.
const MODE = "gpsw.page";
export const wholeScene = (data) => (localStorage.getItem(MODE) ?? (hasOutline(data.project) ? "scene" : "one")) === "scene";
export function setWholeScene(on) {
  localStorage.setItem(MODE, on ? "scene" : "one");
}

const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));
const open = (ctx, entry) => {
  const hash = convHref(`#/p/${ctx.data.folder.id}`, ctx.data, ctx.outline, entry.data.name, ctx.within);
  if (location.hash === hash) {
    history.replaceState({ ...history.state, scrollY: 0 }, "");     // go to the section, not to where the page was
    reload();
  }
  else location.hash = hash;
};

// ---- The last change, and undoing it -----------------------------------------------------------------------

const text = (entry) => JSON.stringify(entry.data);

// Runs a change to the conversations `names`, saves the ones that changed and remembers how to undo it
// (at: the section to show then).
function change(ctx, label, at, names, fn, created = null) {
  const { data, session } = ctx;
  const entries = names.map((n) => data.byName.get(n)).filter((e) => e && e !== created);
  const before = entries.map(text);
  const moved = fn() ?? [];
  const outside = [...new Set(moved.map((m) => m.start.entry).filter(Boolean))];
  if (created) session.changed(created);     // first, so moved rows reach Drive before they leave their old file
  entries.forEach((e, i) => { if (text(e) !== before[i]) session.changed(e); });
  outside.forEach((e) => session.changed(e));
  if (moved.some((m) => !m.start.entry)) session.projectChanged();
  const touched = [...entries, ...outside, created].filter(Boolean);
  data.sceneUndo = { label, at, entries, before, moved, created, touched, after: touched.map(text) };
}

// The last change, while nothing it touched was edited since (undoing would lose those edits).
export function lastChange(data) {
  const u = data.sceneUndo;
  return u && u.touched.every((e, i) => text(e) === u.after[i]) ? u : null;
}

export async function undoChange(ctx) {
  const { data, session } = ctx;
  const u = lastChange(data);
  if (!u) return toast("Something was edited since, so this can't be undone any more.", "bad");
  data.sceneUndo = null;
  u.entries.forEach((e, i) => {
    if (text(e) === u.before[i]) return;
    replaceInPlace(e.data, JSON.parse(u.before[i]));
    session.changed(e);
  });
  for (const m of u.moved) {
    m.start.set(m.from);
    if (m.start.entry) session.changed(m.start.entry);
    else session.projectChanged();
  }
  try {
    if (u.created) await removeConversation(ctx, u.created);
  } catch (e) {
    fail(e);
  }
  toast(`Undone: ${u.label}.`);
  open(ctx, u.at);
}

// ---- Names ---------------------------------------------------------------------------------------------------

// GameCenter5 → GameCenter5b, SisByeIntro → SisByeIntro2: the pieces already there keep their names.
function freeName(data, name) {
  const taken = new Set(data.conversations.map((c) => c.data.name.toLowerCase()));
  const [, base, letter] = /^(.*\d)([b-y]?)$/.exec(name) ?? [null, name, ""];
  if (/\d$/.test(base)) for (let c = (letter || "a").charCodeAt(0) + 1; c <= 122; c++) if (!taken.has((base + String.fromCharCode(c)).toLowerCase())) return base + String.fromCharCode(c);
  for (let n = 2; ; n++) if (!taken.has((name + n).toLowerCase())) return name + n;
}

async function askSection(data, title, after, hint, ok) {
  const words = h("input.input", { type: "text", placeholder: "e.g. She wins the plush", autocomplete: "off" });
  const name = await ask({
    title, label: "Name (for Unity)", value: freeName(data, after), ok,
    hint: h("span", h("label.field-label", "Title (for you; optional)"), words, h("br"), hint),
    // Next_ is split at "_", so a section's name can't have one
    validate: (v) => (v.includes("_") ? "No _ in it: the signal that starts it is split there." : nameProblem(data, v)),
  });
  return name ? { name, title: words.value.trim() } : null;
}

// ---- Changes ---------------------------------------------------------------------------------------------------

const needsNext = (data) => {
  if (data.signals.has("Next")) return false;
  toast("The game has no Next_ signal, so conversations can't follow each other.", "bad");
  return true;
};

// Rooms: a section plays where the one before it left the player, so a new order can change where one starts.
const rooms = (data, names) => {
  const starts = conversationStarts(data);
  return new Map(names.map((n) => [n, starts.get(n)?.place.loc ?? null]));
};
function tellRooms(data, before) {
  const now = rooms(data, [...before.keys()]);
  const changed = [...before].filter(([n, loc]) => loc !== now.get(n));
  if (changed.length) toast(`Check the rooms: ${changed.map(([n, loc]) => `${n} now starts in ${now.get(n) ?? "an unknown place"} (was ${loc ?? "unknown"})`).join("; ")}.`, "bad", 12000);
}

// show: what to do with the page then (the section, unless the list on the left moved it).
export function moveSection(ctx, entry, d, show = () => open(ctx, entry)) {
  const { data, session } = ctx;
  const was = chainOf(data, entry.data.name);
  const i = was.indexOf(entry.data.name);
  if (i + d < 0 || i + d >= was.length) return;
  const order = [...was];
  order.splice(i + d, 0, ...order.splice(i, 1));
  const problem = orderProblem(data, was, order);
  if (problem) return toast(problem, "bad", 8000);
  const before = rooms(data, was);
  change(ctx, `moving ${entry.data.name}`, entry, was, () => applyOrder(data, was, order, session.newLineId));
  tellRooms(data, before);
  show();
}

// ---- The reading order (the tool's only: nothing changes in the game) ----------------------------------------------

// Shows a run of linked sections before or after the one beside it.
export function moveRun(ctx, scene, run, d, entry, show = () => open(ctx, entry)) {
  const runs = [...scene.runs];
  const i = runs.indexOf(run);
  runs.splice(i + d, 0, ...runs.splice(i, 1));
  setReadingOrder(ctx.data, scene.id, runs);
  ctx.session.projectChanged();
  show();
}

const FIRST = "\n";     // no conversation's name
// Puts a conversation nothing places into a story scene, with the ones it is linked to.
export async function placeInStory(ctx, entry, anchor) {
  const { data } = ctx;
  const { scenes } = storyOutline(data);
  const id = await pick(anchor, { title: "Which story scene is it in?", search: true, items: scenes.map((s) => ({ value: s.id, icon: String(s.number), label: sceneTitle(data, s, ctx.locale) })) });
  if (!id) return;
  const { runs } = scenes.find((s) => s.id === id);
  let after = "";
  if (runs.length) {
    const scene = scenes.find((s) => s.id === id);
    after = await pick(anchor, { title: "Where is it read?", items: [{ value: "", label: "Where it seems to fit" }, { value: FIRST, icon: "⤒", label: "First, before everything else in it" },
      ...runs.map((run) => ({ value: run[0], icon: numberOf({ scene, index: scene.sections.indexOf(run.at(-1)) }), label: `After ${sectionLabel(data.byName.get(run.at(-1)).data, ctx.locale, data.project.sourceLocale)}`, hint: run.at(-1) }))] });
    if (after === undefined) return;
  }
  putInScene(ctx, entry, id, after === FIRST ? "" : after || null, () => {
    setWholeScene(true);
    ctx.within = id;
    open(ctx, entry);
  });
}
// after: a conversation in it, "" (first) or null (where it seems to fit).
export function putInScene(ctx, entry, id, after, show) {
  const { data, session } = ctx;
  entry.data.storyScene = id;
  session.changed(entry);
  if (after != null) {
    const now = storyOutline(data).scenes.find((s) => s.id === id).runs;
    const mine = now.find((run) => run.includes(entry.data.name));
    if (mine) {
      const rest = now.filter((run) => run !== mine);
      rest.splice(!after ? 0 : rest.findIndex((run) => run.includes(after)) + 1, 0, mine);
      setReadingOrder(data, id, rest);
      session.projectChanged();
    }
  }
  show();
}
export function takeOut(ctx, entry, show = () => { ctx.within = null; open(ctx, entry); }) {
  delete entry.data.storyScene;
  ctx.session.changed(entry);
  show();
}

// A new, empty section after this one.
export async function addSection(ctx, entry) {
  const { data, session } = ctx;
  if (needsNext(data)) return;
  const was = chainOf(data, entry.data.name);
  const i = was.indexOf(entry.data.name);
  const last = i === was.length - 1;
  if (last && endingAt(data, entry.data) === "inside") return toast(`${entry.data.name} goes on to something else from inside a branch, so nothing can follow it here.`, "bad", 8000);
  const phone = entry.data.phone && (last || data.byName.get(was[i + 1]).data.phone) ? structuredClone(entry.data.phone) : null;
  const given = await askSection(data, "New section", entry.data.name, `It plays after ${entry.data.name}${last ? "" : `, before ${was[i + 1]}`}.${phone ? " A phone chat, like the one before it." : ""}`, "Add");
  if (!given) return;
  try {
    const src = data.project.sourceLocale;
    const added = await createConversation(ctx, { ...given, scene: entry.data.scene, phone,
      body: [{ kind: "line", lineId: session.newLineId(entry.data.scene), speaker: "", text: { [src]: "" } }] });
    const order = [...was.slice(0, i + 1), given.name, ...was.slice(i + 1)];
    change(ctx, `adding ${given.name}`, entry, was, () => applyOrder(data, was, order, session.newLineId), added);
    setWholeScene(true);
    open(ctx, added);
  } catch (e) {
    fail(e);
  }
}

// Rows from i on become a section of their own. LineIds stay: they are unique in the group.
export async function splitSection(ctx, entry, i, carried) {
  const { data, session } = ctx;
  if (needsNext(data)) return;
  const problem = splitProblem(entry.data, i);
  if (problem) return toast(problem, "bad", 8000);
  const was = chainOf(data, entry.data.name);
  const row = entry.data.body[i];
  const given = await askSection(data, "Start a new section here", entry.data.name,
    `The rows from here on move into it, and it plays right after ${entry.data.name}. Portraits leave the screen in between and come back.`, "Split");
  if (!given) return;
  try {
    const added = await createConversation(ctx, { ...given, scene: entry.data.scene, phone: structuredClone(entry.data.phone ?? null), body: [] });
    const at = entry.data.body.indexOf(row);
    if (at < 1) {
      await removeConversation(ctx, added);
      return toast("The conversation changed meanwhile. Try again.", "bad");
    }
    change(ctx, `splitting ${entry.data.name}`, entry, was, () => {
      const conv = entry.data;
      added.data.body = takeTail(data, conv, at, carried);
      if (conv.noteAfter) { added.data.noteAfter = conv.noteAfter; delete conv.noteAfter; }
      if (conv.startsMiniGame && startsGame(data, added.data.body)) { added.data.startsMiniGame = true; conv.startsMiniGame = startsGame(data, conv.body); }
      conv.body.push({ kind: "action", lineId: session.newLineId(conv.scene), signal: `Next_${given.name}_0` });
    }, added);
    setWholeScene(true);
    open(ctx, added);
  } catch (e) {
    fail(e);
  }
}

// Closes the gap a deleted section leaves. Called by deleteConversation, before the conversation goes.
export function sectionGone(ctx, name) {
  const { data, session } = ctx;
  const was = chainOf(data, name);
  if (was.length < 2) return null;
  const order = was.filter((n) => n !== name);
  if (orderProblem(data, was, order)) return null;
  change(ctx, `deleting ${name}`, null, was, () => applyOrder(data, was, order, session.newLineId));
  data.sceneUndo = null;     // its file is in Drive's trash
  return data.byName.get(order[Math.max(0, was.indexOf(name) - 1)]);
}
// What sectionGone will do, in words (null: nothing).
export function sectionGoneNote(data, name) {
  const was = chainOf(data, name);
  if (was.length < 2) return null;
  const problem = orderProblem(data, was, was.filter((n) => n !== name));
  if (problem) return null;
  const i = was.indexOf(name);
  if (i === 0) return `What starts it will start ${was[1]} instead.`;
  return i === was.length - 1 ? `The scene will end with ${was[i - 1]}.` : `${was[i - 1]} will go on to ${was[i + 1]}.`;
}

export async function changeDelay(ctx, entry, to, at) {
  const { data } = ctx;
  const v = await ask({ title: "Time between the sections", label: `Seconds before ${to} starts`, value: String(delayOf(data, entry.data, to) ?? 2),
    validate: (x) => (/^\d+(\.\d+)?$/.test(x.trim()) ? "" : "A number of seconds, e.g. 2.") });
  if (v == null) return;
  change(ctx, "changing the time between sections", entry, [entry.data.name], () => setDelay(data, entry.data, to, v.trim()));
  at();
}

// ---- The phone chat of the whole scene ------------------------------------------------------------------------

// One chat header and place, and which sections are played on the phone.
export async function scenePhone(ctx, names, anchor, done) {
  const { data } = ctx;
  const convs = names.map((n) => data.byName.get(n).data);
  const strings = data.uiText?.strings ?? {};
  const shown = (k) => strings[k]?.[ctx.locale] ?? strings[k]?.[data.project.sourceLocale] ?? "";
  const now = convs.find((c) => c.phone)?.phone ?? null;
  let key = now?.chatHeaderKey?.key ?? "";
  const place = h("select.input", ["Left", "Right", "Center"].map((v) => h("option", { value: v, selected: v === (now?.position ?? "Left") }, v)));
  const header = h("button.btn", { type: "button", onclick: async () => {
    const v = await pick(header, { title: "The chat header (UI text)", search: true, current: key,
      items: Object.keys(strings).sort((a, b) => a.localeCompare(b)).map((k) => ({ value: k, label: k, hint: shown(k) })) });
    if (v) { key = v; draw(); }
  } });
  const draw = () => header.replaceChildren(key ? `${key}${shown(key) ? ` (${shown(key)})` : ""}` : "Pick the chat header…");
  draw();
  const boxes = convs.map((c) => h("input", { type: "checkbox", checked: !!c.phone }));
  const all = (on) => () => boxes.forEach((b) => { b.checked = on; });
  const body = h("div.scene-phone",
    h("p", "Chat header: ", header, " Phone: ", place),
    h("p", "Sections played on the phone: ", h("button.link", { type: "button", onclick: all(true) }, "all"), " · ", h("button.link", { type: "button", onclick: all(false) }, "none")),
    convs.map((c, i) => h("label.check", boxes[i], ` ${i + 1}. ${c.title || c.name}`, c.title ? h("span.dim", ` ${c.name}`) : null)));
  for (;;) {
    if (!(await confirm("Phone chat in this scene", body, "Apply"))) return;
    if (key || !boxes.some((b) => b.checked)) break;
    toast("Pick the chat header first.", "bad");
  }
  change(ctx, "changing the phone chat", data.byName.get(names[0]), names, () => {
    convs.forEach((c, i) => { c.phone = boxes[i].checked ? { ...(c.phone ?? {}), chatHeaderKey: { ...(c.phone?.chatHeaderKey ?? {}), table: "UI_Text", key }, position: place.value } : null; });
  });
  done();
}
