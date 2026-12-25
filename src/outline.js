// The story in reading order: every story scene with its conversations (its page's sections), read from the data: what
// starts each one, what it needs, and where Unity's play-through played it. Nothing of it is stored, except what the
// writer set by hand (FORMAT.md): `storyScene` on a conversation nothing places, `readingOrder` on a story scene.
//
// A run: conversations that follow each other in one line (chains.js). Its sections are always shown together.
import { parseSignals, isTopdown, isOther } from "./project.js";
import { signalsIn, conversationArgs, goesToScene, storyScenesOf, scenesOfRule, sceneAfter, firstOf } from "./storyflow.js";
import { conversationStarts } from "./places.js";
import { chainIndex, chainOf, holdersOf, lineCount, firstWords } from "./chains.js";

export const hasOutline = (p) => !isTopdown(p) && !isOther(p) && (p.storyScenes ?? []).length > 0;

// Everything outside conversations that starts one: { name, kind: opening | arrive | click | game, at, thing, when, scenes }.
// scenes: the story scenes it is limited to (empty: any).
function outsideStarts(p) {
  const out = [];
  const add = (name, kind, at, thing, when = null, scenes = when ? scenesOfRule({ when }) : []) => name && out.push({ name, kind, at, thing, when, scenes });
  for (const s of p.storyScenes ?? []) {
    add(s.opening, "opening", s.firstLocation, null, null, [s.id]);
  }
  for (const l of p.locations ?? []) {
    for (const r of l.arrivalRules ?? []) add(r.conversation, "arrive", l.id, null, r.when);
    for (const hs of l.hotspots ?? []) {
      const thing = hs.id.split("/").pop().replace(/(?<=.)Interactable$/, "");
      for (const r of hs.rules ?? []) add(r.conversation, "click", l.id, thing, r.when);
      add(hs.default, "click", l.id, thing);
    }
  }
  for (const g of p.miniGames ?? []) for (const f of g.followUps ?? []) add(f.conversation, "game", f.location ?? g.playedAt, g.id, null, f.storyScene ? [f.storyScene] : []);
  return out;
}

const firstWord = (name) => /^[A-Z]?[a-z]+/.exec(name)?.[0] ?? name;

// Conversations that only describe something the player clicks: they change nothing and lead nowhere. Ones the data
// doesn't start count too when they are named like the others (three or more: "Desc…").
function findDescriptions(data, starts, index) {
  const inert = (c) => !c.startsMiniGame && !index.get(c.name).before.size
    && !holdersOf(c.body).some((x) => x.signal || x.flag || ["choice", "condition", "branchOn"].includes(x.kind));
  const all = data.conversations.map((c) => c.data).filter(inert);
  const kinds = (name) => (starts.get(name) ?? []).map((s) => s.kind);
  const clicked = all.filter((c) => kinds(c.name).length && kinds(c.name).every((k) => k === "click"));
  const words = new Map();
  for (const c of clicked) words.set(firstWord(c.name), (words.get(firstWord(c.name)) ?? 0) + 1);
  const named = all.filter((c) => !kinds(c.name).length && words.get(firstWord(c.name)) >= 3);
  return new Set([...clicked, ...named].map((c) => c.name));
}

const goTargets = (data, conv) => signalsIn(conv.body, data.signals).filter((s) => s.name.startsWith("Go"))
  .flatMap((s) => (s.spec?.args ?? []).flatMap((a, i) => (a.kind === "Location" && s.args[i] ? [s.args[i]] : [])));

// → { scenes: [{ id, number, scene, runs, sections, descriptions, lines }], loose: [names], places: name → [{ scene, index }] }
// (index -1: one of the scene's descriptions), or null for a game without story scenes.
export function storyOutline(data) {
  const p = data.project;
  if (!hasOutline(p)) return null;
  const index = chainIndex(data);
  const starts = new Map();
  for (const s of outsideStarts(p)) (starts.get(s.name) ?? starts.set(s.name, []).get(s.name)).push(s);
  const descriptions = findDescriptions(data, starts, index);

  const runOf = new Map();
  const runs = [];
  for (const c of data.conversations) {
    if (runOf.has(c.data.name)) continue;
    const run = chainOf(data, c.data.name, index);
    runs.push(run);
    for (const n of run) runOf.set(n, run);
  }

  // which story scenes each run is played in
  const scenesOf = storyScenesOf(data);
  const of = new Map(runs.map((run) => [run, new Set(run.flatMap((n) => [...(scenesOf.get(n) ?? [])]))]));
  // the rest by the room they start in: the first story scene that goes there
  const roomed = runs.filter((run) => !of.get(run).size && run.some((n) => (starts.get(n) ?? []).some((s) => s.at)));
  if (roomed.length) {
    const placeOf = conversationStarts(data);
    const rooms = new Map(p.storyScenes.map((s) => [s.id, new Set([s.firstLocation])]));
    for (const [run, ids] of of) for (const id of ids) for (const n of run) {
      const loc = placeOf.get(n)?.place.loc;
      if (loc) rooms.get(id)?.add(loc);
      for (const to of goTargets(data, data.byName.get(n).data)) rooms.get(id)?.add(to);
    }
    for (const run of roomed) {
      const at = run.flatMap((n) => (starts.get(n) ?? []).map((s) => s.at)).filter(Boolean);
      const scene = p.storyScenes.find((s) => at.some((l) => rooms.get(s.id).has(l)));
      if (scene) of.get(run).add(scene.id);
    }
  }

  const places = new Map();
  const scenes = p.storyScenes.map((s, i) => {
    const here = runs.filter((run) => of.get(run).has(s.id));
    const story = orderRuns(data, s, here.filter((run) => !descriptions.has(run[0])), starts);
    const out = { id: s.id, number: i + 1, scene: s, runs: story, sections: story.flat(), descriptions: here.filter((run) => descriptions.has(run[0])).flat() };
    out.lines = out.sections.reduce((n, name) => n + lineCount(data.byName.get(name).data), 0);
    const put = (name, k) => (places.get(name) ?? places.set(name, []).get(name)).push({ scene: out, index: k });
    out.sections.forEach(put);
    out.descriptions.forEach((name) => put(name, -1));
    return out;
  });
  return { scenes, places, starts, index, loose: data.conversations.map((c) => c.data.name).filter((n) => !places.has(n)) };
}

// The order a story scene's runs are read in: the opening, then what each leads to; the others by what they need (a
// conversation read, a flag another one sets), then by id; what leaves the story scene last. readingOrder goes first.
function orderRuns(data, scene, runs, starts) {
  const at = new Map(runs.flatMap((run, i) => run.map((n) => [n, i])));
  const before = runs.map(() => new Set());
  const leads = runs.map(() => []);
  const setters = new Map();     // flag → runs that set it
  const leaves = new Set();
  const link = (a, b) => a != null && b != null && a !== b && before[b].add(a);
  runs.forEach((run, i) => {
    for (const name of run) {
      const body = data.byName.get(name).data.body;
      for (const x of holdersOf(body)) if (x.flag) (setters.get(x.flag) ?? setters.set(x.flag, new Set()).get(x.flag)).add(i);
      for (const s of signalsIn(body, data.signals)) {
        if (s.name === "NextStoryScene" || goesToScene(s)) leaves.add(i);
        const game = (data.project.miniGames ?? []).find((g) => g.startSignal === s.name);
        const to = [...conversationArgs(s, data), ...(game?.followUps ?? []).filter((f) => !f.storyScene || f.storyScene === scene.id).map((f) => f.conversation)];
        for (const j of to.map((n) => at.get(n))) if (j != null && j !== i) { leads[i].push(j); link(i, j); }
      }
    }
  });
  runs.forEach((run, i) => {
    // needed by every rule that starts it here
    const rules = run.flatMap((n) => starts.get(n) ?? []).filter((s) => s.when && (!s.scenes.length || s.scenes.includes(scene.id)));
    const needs = rules.map((s) => (s.when.match === "Any" ? [] : s.when.requirements ?? []).filter((q) => !q.not).map((q) => `${q.kind} ${q.value}`));
    for (const need of needs[0] ?? []) {
      if (!needs.every((x) => x.includes(need))) continue;
      const [kind, value] = [need.slice(0, need.indexOf(" ")), need.slice(need.indexOf(" ") + 1)];
      if (kind === "ConversationRead") link(at.get(value), i);
      else for (const j of setters.get(value) ?? []) link(j, i);
    }
  });
  const reaches = (a, b, seen = new Set()) => before[b].has(a) || [...before[b]].some((x) => !seen.has(x) && reaches(a, x, seen.add(x)));
  for (const i of leaves) runs.forEach((_, j) => { if (j !== i && !leaves.has(j) && !reaches(i, j)) before[i].add(j); });

  const left = new Set(runs.keys());
  const order = [];
  const take = (i) => { left.delete(i); order.push(i); };
  const opening = at.get(firstOf(data, scene));
  if (opening != null) take(opening);
  while (left.size) {
    const ready = (i) => left.has(i) && ![...before[i]].some((j) => left.has(j));
    let next = null;
    for (let k = order.length - 1; k >= 0 && next == null; k--) next = leads[order[k]].find(ready) ?? null;
    take(next ?? [...left].find(ready) ?? [...left][0]);     // none ready: they need each other
  }

  const set = new Set((scene.readingOrder ?? []).map((n) => at.get(n)).filter((i) => i != null));
  if (!set.size) return order.map((i) => runs[i]);
  const mine = [...set];
  order.forEach((i, k) => {
    if (set.has(i)) return;
    const prev = order.slice(0, k).findLast((x) => mine.includes(x));
    mine.splice(prev == null ? 0 : mine.indexOf(prev) + 1, 0, i);
  });
  if (opening != null && !set.has(opening)) mine.unshift(...mine.splice(mine.indexOf(opening), 1));
  return mine.map((i) => runs[i]);
}

// ---- Looking things up -----------------------------------------------------------------------------------

// Where a conversation is read: in `sceneId` when it is there, else its first story scene; null: in none.
export function placeOf(outline, name, sceneId = null) {
  const all = outline?.places.get(name) ?? [];
  return all.find((x) => x.scene.id === sceneId) ?? all[0] ?? null;
}
export const numberOf = (place) => (place.index < 0 ? "" : `${place.scene.number}.${place.index + 1}`);
export const sceneTitle = (data, scene, locale) => (scene.scene.nameKey?.key && data.text(scene.scene.nameKey.key, locale)) || scene.id;
// A conversation in the writer's words: its title, else how it begins.
export const sectionLabel = (conv, locale, src) => conv.title || firstWords(conv, locale, src) || conv.name;

// The story scenes one goes on to (several: the story branches; none: it ends there).
export function nextScenes(data, outline, scene) {
  const to = new Set();
  let on = false;
  for (const name of scene.sections) for (const s of signalsIn(data.byName.get(name).data.body, data.signals)) {
    if (s.name === "NextStoryScene") on = true;
    if (goesToScene(s)) to.add(goesToScene(s));
  }
  const after = sceneAfter(data.project, scene.id)?.id;
  if (after && (on || !to.size)) to.add(after);
  return outline.scenes.filter((s) => to.has(s.id));
}
// The story scene before one: the last of those that go on to it.
export const prevScene = (data, outline, scene) =>
  outline.scenes.slice(0, scene.number - 1).findLast((s) => nextScenes(data, outline, s).includes(scene)) ?? outline.scenes[scene.number - 2] ?? null;

// What starts a section, when it isn't the one before it by Next_: { icon, text, title }.
export function whyStarts(data, outline, place, name) {
  const { scene } = place;
  const said = [];
  const seen = new Set();
  const say = (icon, text, title = "") => { if (!seen.has(text)) { seen.add(text); said.push({ icon, text, title }); } };
  const about = (n) => { const x = placeOf(outline, n, scene.id); return x && x.scene === scene && x.index >= 0 ? numberOf(x) : n; };
  for (const from of outline.index.get(name)?.before ?? []) {
    if (from === name || !(outline.places.get(from) ?? []).some((x) => x.scene === scene)) continue;
    const by = parseSignalsNaming(data, from, name);
    say("↓", scene.sections[place.index - 1] === from ? "goes straight on" : `goes on from ${about(from)}`, `${from}: ${by}`);
  }
  if (scene.scene.opening === name) say("▶", "the story scene opens with this one");
  for (const s of outline.starts.get(name) ?? []) {
    if (s.scenes.length && !s.scenes.includes(scene.id)) continue;
    const needs = (s.when?.requirements ?? []).filter((q) => q.kind !== "StoryScene").map((q) => `${q.not ? "not " : ""}${q.kind === "ConversationRead" ? "read " : ""}${q.value}`);
    const title = needs.length ? `Needs: ${needs.join(s.when.match === "Any" ? " or " : ", ")}` : "";
    if (s.kind === "game") say("🎮", `after the mini game ${s.thing}`);
    else if (s.kind === "click") say("🖱", `the player moves freely until they click ${s.thing} in ${s.at}`, title);
    else if (s.kind === "arrive") say("🚪", `the player moves freely until they arrive in ${s.at}`, title);
  }
  if (!said.length) {
    const played = data.unity?.playthrough?.conversations?.[name];
    if (played) say("⚙", `the game's code starts this one${played.location ? ` in ${played.location}` : ""}`, "Seen in Unity's play-through");
    else say("⚙", "nothing here says what starts this one", "Perhaps the game's code does");
  }
  return { icon: said[0].icon, text: said.map((x) => x.text).join(", or "), title: said.map((x) => x.title).filter(Boolean).join("\n") };
}
function parseSignalsNaming(data, from, name) {
  for (const x of holdersOf(data.byName.get(from).data.body)) for (const s of parseSignals(x.signal, data.signals)) if (conversationArgs(s, data).includes(name)) return [s.name, ...s.args].join("_");
  return "";
}

// ---- Links ----------------------------------------------------------------------------------------------------

// A story scene's page (from its top), and a conversation in it; one played in several story scenes says which.
export const sceneHref = (base, id) => `${base}/conversations/in-${encodeURIComponent(id)}`;
export function convHref(base, data, outline, name, sceneId = null) {
  const entry = data.byName.get(name);
  if (!entry) return null;
  const several = sceneId && (outline?.places.get(name)?.length ?? 0) > 1;
  return `${base}/conversations/${encodeURIComponent(entry.file.name)}${several ? `/in-${encodeURIComponent(sceneId)}` : ""}`;
}

// ---- The order set by hand --------------------------------------------------------------------------------------

// Keeps this order of a story scene's runs, or nothing when it is the order they have anyway.
export function setReadingOrder(data, sceneId, runs) {
  const scene = data.project.storyScenes.find((s) => s.id === sceneId);
  const heads = runs.map((run) => run[0]);
  delete scene.readingOrder;
  const own = storyOutline(data).scenes.find((s) => s.id === sceneId).runs.map((run) => run[0]);
  if (own.join() !== heads.join()) scene.readingOrder = heads;
}

// A conversation got another name (to), or went (null; beside: the section that takes its place). True: project.json changed.
export function renamedInOrders(data, from, to, beside = null) {
  let changed = false;
  for (const s of data.project.storyScenes ?? []) {
    if (!s.readingOrder?.includes(from)) continue;
    const with_ = to ?? beside;
    s.readingOrder = [...new Set(s.readingOrder.flatMap((n) => (n === from ? (with_ ? [with_] : []) : [n])))];
    if (!s.readingOrder.length) delete s.readingOrder;
    changed = true;
  }
  return changed;
}
