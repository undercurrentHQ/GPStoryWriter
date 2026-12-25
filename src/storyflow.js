// Where a conversation leads: the conversations its signals start (Next_, or any signal argument that names a
// conversation) and, after NextStoryScene, the next story scene's first conversation.
import { parseSignals } from "./project.js";

// Every signal in a conversation. facts (state category → value, see entryFacts): without the branches they rule out.
export function signalsIn(body, signals, facts = null) {
  const out = [];
  const visit = (nodes) => {
    for (const n of nodes ?? []) {
      for (const holder of [n, n.header ?? {}]) for (const s of parseSignals(holder.signal, signals)) out.push(s);
      for (const o of facts?.size && n.kind === "condition" ? possible(n.options ?? [], facts) : n.options ?? []) {
        for (const s of parseSignals(o.signal, signals)) out.push(s);
        visit(o.body);
      }
      for (const c of n.cases ?? []) visit(c.body);
    }
  };
  visit(body);
  return out;
}

// A condition with these facts: true, false, or null (they don't settle it).
function settled(when, facts) {
  const c = (when ?? "").trim();
  if (!c || c === "else" || (c.includes("%") && c.includes("|"))) return null;
  const any = c.includes("|");
  const terms = c.split(any ? "|" : "%").map((t) => {
    const [, not, category, value] = /^(!?)\s*([^.]+)\.(.+)$/.exec(t.trim()) ?? [];
    return facts.has(category) ? (facts.get(category) === value) !== !!not : null;
  });
  if (terms.includes(any)) return any;     // one true is enough for "any", one false for "all"
  return terms.includes(null) ? null : !any;
}
// The branches that can still play: the first true one ends the list.
function possible(options, facts) {
  const out = [];
  for (const o of options) {
    const is = settled(o.when, facts);
    if (is !== false) out.push(o);
    if (is === true) break;
  }
  return out;
}

// What is certain in a story scene that is only entered by GoStoryScene_: the states every way in has just set or checked
// (the player chose to leave: LeaveGuangzhou → Yes). scenesOf: where conversations can be played, whatever the facts.
function entryFacts(data, scenesOf) {
  const p = data.project;
  const ways = new Map();     // story scene → what is known on each way in
  const open = new Set();     // entered in another way too
  const sets = new Map();     // conversation → the state categories it sets
  const learn = (facts, text) => { const [category, value] = (text ?? "").trim().split("."); if (value) facts.set(category, value); };
  for (const { data: conv } of data.conversations) {
    const changed = new Set();
    const go = (holder, facts) => {
      for (const s of parseSignals(holder.signal, data.signals)) {
        const to = goesToScene(s);
        if (to) (ways.get(to) ?? ways.set(to, []).get(to)).push(new Map(facts));
        if (s.name === "NextStoryScene") for (const id of scenesOf.get(conv.name) ?? []) open.add(sceneAfter(p, id)?.id);
      }
    };
    const own = (holder, facts, here) => {
      if (holder.flag?.includes(".")) { learn(facts, holder.flag); here.add(holder.flag.split(".")[0]); }
      go(holder, facts);
    };
    const visit = (nodes, before) => {
      const facts = new Map(before);
      const here = new Set();     // categories set in these nodes
      for (const n of nodes ?? []) {
        own(n, facts, here);
        if (n.header) own(n.header, facts, here);
        const inside = new Set();
        for (const o of [...(n.options ?? []), ...(n.cases ?? [])]) {
          const f = new Map(facts);
          if (o.when && !/[|!]/.test(o.when)) o.when.split("%").forEach((t) => learn(f, t));
          own(o, f, inside);
          for (const c of visit(o.body, f)) inside.add(c);
        }
        for (const c of inside) { facts.delete(c); here.add(c); }     // after the branches it can be either
      }
      for (const c of here) changed.add(c);
      return here;
    };
    visit(conv.body, new Map());
    sets.set(conv.name, changed);
  }
  const out = new Map();
  for (const [id, all] of ways) {
    if (open.has(id)) continue;
    const facts = new Map([...all[0]].filter(([c, v]) => all.every((f) => f.get(c) === v)));
    for (const [name, at] of scenesOf) if (at.has(id)) for (const c of sets.get(name) ?? []) facts.delete(c);     // it may change there
    if (facts.size) out.set(id, facts);
  }
  return out;
}

// The conversations a parsed signal names (its Conversation arguments, with their prefix).
export function conversationArgs(s, data) {
  return (s.spec?.args ?? []).flatMap((a, i) => (a.kind === "Conversation" && s.args[i] ? [(a.prefix ?? "") + s.args[i]] : []))
    .filter((name) => data.byName.has(name));
}

// A topdown game's stages: every place on them that starts a conversation, [{ stage, object, how, name, rule }]
// (object: null for an arrival).
export function stageStarts(project) {
  const out = [];
  for (const s of project.stages ?? []) {
    let object = null;
    const add = (name, how, rule = null) => name && out.push({ stage: s.id, object, how, name, rule });
    for (const r of s.arrivalRules ?? []) add(r.conversation, `arriving in ${s.id}`, r);
    for (const o of s.objects ?? []) {
      object = o.id;
      const how = `${o.kind === "Area" ? "walking into" : "using"} ${o.id} in ${s.id}`;
      for (const r of o.rules ?? []) add(r.conversation, how, r);
      add(o.default, how);
      add(o.locked, `${o.id} in ${s.id} is closed`);
    }
  }
  return out;
}

// Every condition on a stage's objects and rules: [{ when, where }].
export function stageConditions(project) {
  const out = [];
  for (const s of project.stages ?? []) {
    for (const r of s.arrivalRules ?? []) out.push({ when: r.when, where: `arrival in ${s.id}` });
    for (const o of s.objects ?? []) {
      for (const when of [o.when, o.visibleWhen, ...(o.rules ?? []).map((r) => r.when), ...(o.positions ?? []).map((r) => r.when)]) if (when) out.push({ when, where: `${o.id} in ${s.id}` });
    }
  }
  return out;
}

// The conversation has a BlackIn_ (or WhiteIn_) to end a black it starts on.
export const bringsLight = (conv, signals) => signalsIn(conv.body, signals).some((s) => s.name === "BlackIn" || s.name === "WhiteIn");

// The story scenes a rule asks for (none: any).
export const scenesOfRule = (r) => (r.when?.requirements ?? []).filter((q) => q.kind === "StoryScene" && !q.not).map((q) => q.value);

// Conversation name → the story scenes it is played in: where the writer put it (`storyScene`), a scene's opening, the
// conversations they chain to, rules that require the story scene, and mini-game follow-ups for it. Where none of these
// says, the one Unity's play-through played it in, and what such a conversation goes on to. A conversation shared by
// story scenes only leads on by the branches that can play in each (entryFacts).
export function storyScenesOf(data) {
  return scenesWith(data, factsOf(data));
}
const factsOf = (data) => entryFacts(data, scenesWith(data, new Map()));
function scenesWith(data, factsIn) {
  const p = data.project;
  const map = new Map();
  const known = new Set(p.storyScenes.map((s) => s.id));
  let only = null;     // set: just conversations that aren't in it
  const add = (name, scene) => {
    if (!name || !known.has(scene) || !data.byName.has(name) || only?.has(name)) return;
    if (!map.has(name)) map.set(name, new Set());
    const set = map.get(name);
    if (set.has(scene)) return;
    set.add(scene);
    for (const s of signalsIn(data.byName.get(name).data.body, data.signals, factsIn.get(scene))) {
      for (const next of conversationArgs(s, data)) add(next, scene);
      const game = p.miniGames.find((g) => g.startSignal === s.name);
      for (const f of game?.followUps ?? []) if (!f.storyScene || f.storyScene === scene) add(f.conversation, scene);
    }
  };
  const rule = (r) => { for (const id of scenesOfRule(r)) add(r.conversation, id); };
  for (const c of data.conversations) if (c.data.storyScene) add(c.data.name, c.data.storyScene);
  for (const s of p.storyScenes) {
    add(s.opening, s.id);
    const game = p.miniGames.find((g) => g.id === s.openingMiniGame);
    for (const f of game?.followUps ?? []) if (!f.storyScene || f.storyScene === s.id) add(f.conversation, s.id);
  }
  for (const g of p.miniGames) for (const f of g.followUps ?? []) if (f.storyScene) add(f.conversation, f.storyScene);
  for (const l of p.locations) {
    (l.arrivalRules ?? []).forEach(rule);
    for (const hs of l.hotspots ?? []) (hs.rules ?? []).forEach(rule);
  }
  only = new Set(map.keys());
  for (const [name, at] of Object.entries(data.unity?.playthrough?.conversations ?? {})) add(name, at.storyScene);
  return map;
}

// The story scene after this one (its other branches, of the same branch group, are skipped), or undefined at the end.
export function sceneAfter(project, id) {
  const list = project.storyScenes;
  const i = list.findIndex((s) => s.id === id);
  return list.slice(i + 1).find((s) => !list[i]?.branchGroup || s.branchGroup !== list[i].branchGroup);
}
// The first conversation of a story scene: its opening, else what follows its opening mini game
// (null: none of them).
export function firstOf(data, scene) {
  if (!scene) return null;
  const game = (data.project.miniGames ?? []).find((g) => g.id === scene.openingMiniGame);
  const after = (game?.followUps ?? []).filter((f) => !f.storyScene || f.storyScene === scene.id).map((f) => f.conversation);
  return [scene.opening, ...after].find((n) => n && data.byName.has(n)) ?? null;
}
// The story scene a GoStoryScene_ signal names, or null for another signal.
export const goesToScene = (s) => (s.name === "GoStoryScene" ? s.args.join("_") || null : null);

// What follows a conversation: [{ kind: "conversation", name }] for each conversation a signal starts,
// { kind: "miniGame", name, game, storyScene } for each follow-up of a mini game a signal starts,
// { kind: "goScene", scene, first } for each GoStoryScene_ signal, and
// { kind: "scene", scene, first } for NextStoryScene (scene: the next story scene; first: its first conversation).
// Of a conversation played in several story scenes: in `sceneId`, or in all of them.
export function whatFollows(data, conv, sceneId = null) {
  const scenes = sceneId ? [sceneId] : [...(storyScenesOf(data).get(conv.name) ?? [])];
  const out = [];
  const seen = new Set();
  let nextScene = false;
  for (const s of signalsIn(conv.body, data.signals, sceneId ? factsOf(data).get(sceneId) : null)) {
    if (s.name === "NextStoryScene") nextScene = true;
    const to = goesToScene(s);
    if (to && !out.some((f) => f.kind === "goScene" && f.scene === to)) {
      const scene = data.project.storyScenes.find((x) => x.id === to);
      out.push({ kind: "goScene", scene: to, known: !!scene, first: firstOf(data, scene) });
    }
    const game = (data.project.miniGames ?? []).find((g) => g.startSignal === s.name);
    for (const f of game?.followUps ?? []) {
      if (!f.conversation || !data.byName.has(f.conversation) || seen.has(f.conversation)) continue;
      if (f.storyScene && scenes.length && !scenes.includes(f.storyScene)) continue;
      seen.add(f.conversation);
      out.push({ kind: "miniGame", name: f.conversation, game: game.id, storyScene: f.storyScene ?? null });
    }
    for (const name of conversationArgs(s, data)) {
      if (seen.has(name)) continue;
      seen.add(name);
      out.push({ kind: "conversation", name, signal: s.name });
    }
  }
  if (nextScene) {
    const p = data.project;
    const order = (id) => p.storyScenes.findIndex((s) => s.id === id);
    for (const id of scenes.sort((a, b) => order(a) - order(b))) {
      const next = sceneAfter(p, id);
      out.push({ kind: "scene", from: id, scene: next?.id ?? null, first: firstOf(data, next) });
    }
    if (!scenes.length) out.push({ kind: "scene", from: null, scene: null, first: null });
  }
  return out;
}
