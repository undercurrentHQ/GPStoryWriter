// Where a conversation leads: the conversations its signals start (Next_, or any signal argument that names a
// conversation) and, after NextStoryScene, the next story scene's first conversation.
import { parseSignals } from "./project.js";

// Every signal in a conversation, with the node that holds it.
export function signalsIn(body, signals) {
  const out = [];
  const visit = (nodes) => {
    for (const n of nodes ?? []) {
      for (const holder of [n, n.header ?? {}]) for (const s of parseSignals(holder.signal, signals)) out.push(s);
      for (const o of n.options ?? []) {
        for (const s of parseSignals(o.signal, signals)) out.push(s);
        visit(o.body);
      }
      for (const c of n.cases ?? []) visit(c.body);
    }
  };
  visit(body);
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
// says, the one Unity's play-through played it in, and what such a conversation goes on to.
export function storyScenesOf(data) {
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
    for (const s of signalsIn(data.byName.get(name).data.body, data.signals)) {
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
  for (const s of signalsIn(conv.body, data.signals)) {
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
