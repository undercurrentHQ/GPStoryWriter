// What stage directions can name (topdown games): the markers on each stage's map, who of them can walk, and the emotes.
// Unity's last report says what there is (else what the export brought), and stage.map what the tool has made and moved.
import { signalsIn, conversationArgs, stageStarts } from "./storyflow.js";

export const PLAYER = "Player";
const GP_EMOTES = ["Surprise", "Question", "Dots"];   // GP's own Emote Set, for a game Unity hasn't reported on yet

// Where things are in Unity, as far as it said.
export const unityPlacesOf = (data, stage) => data.unity?.stagePlaces?.[stage.id] ?? stage.places ?? [];

// Where things are on a stage's map: Unity's, as the tool has moved them, and the ones made in the tool (made: true).
export function placesOf(data, stage) {
  const theirs = unityPlacesOf(data, stage);
  const things = stage.map?.things ?? {};
  const made = new Set(data.maps?.stages?.[stage.id]?.made ?? []);
  if (!stage.map && !made.size) return theirs;
  const all = theirs.filter((q) => !(made.has(q.id) && !things[q.id]?.kind)).map((q) => {      // made in the tool, and removed there since
    const e = things[q.id];
    if (!e) return q;
    return { ...q, kind: e.kind ?? q.kind, x: e.x ?? q.x, y: e.y ?? q.y, facing: e.faces ?? q.facing, made: !!e.kind, ...(e.kind ? { walks: !!e.character } : {}) };
  });
  for (const [id, e] of Object.entries(things)) {
    if (e.kind && !theirs.some((q) => q.id === id)) all.push({ id, kind: e.kind, x: e.x ?? 0, y: e.y ?? 0, facing: e.faces, walks: !!e.character, made: true });
  }
  return all;
}

// What a thing gives and where the story moves it: the tool's word, else what Unity last reported. A pick-up without an
// item is "none" in place of Unity's.
export const pickUpOf = (o, place) => { const v = o?.pickUp ?? place?.pickUp; return v?.item ? v : null; };
export const positionsOf = (o, place) => o?.positions ?? place?.positions ?? [];

const emotesInUnity = (data) => data.unity?.emotes ?? data.project.emotes ?? null;
export const emotesOf = (data) => emotesInUnity(data) ?? GP_EMOTES;

// Whether Unity says who can walk: a report or export from before it did has neither this nor the emotes.
export const knowsWalkers = (data) => emotesInUnity(data) != null;

// Every marker of every stage: [{ stage, id, kind, name, walks }].
export const markersOf = (data) => (data.project.stages ?? []).flatMap((s) => placesOf(data, s).map((q) => ({ ...q, stage: s.id })));

// The stages a conversation can play in, as far as the data says: where it starts, where a conversation that leads to it
// does, and the stages it goes to itself.
export function stagesOfConversation(data, name) {
  const before = new Map();   // conversation → the ones that start it
  const goesTo = new Map();
  for (const c of data.conversations) {
    const signals = signalsIn(c.data.body, data.signals);
    goesTo.set(c.data.name, signals.flatMap((s) => (s.spec?.args ?? []).flatMap((a, i) => (a.kind === "Stage" && s.args[i] ? [s.args[i]] : []))));
    for (const s of signals) for (const next of conversationArgs(s, data)) (before.get(next) ?? before.set(next, []).get(next)).push(c.data.name);
  }
  const starts = stageStarts(data.project);
  const stages = new Set();
  const seen = new Set();
  const visit = (n) => {
    if (seen.has(n)) return;
    seen.add(n);
    for (const s of starts) if (s.name === n) stages.add(s.stage);
    for (const id of goesTo.get(n) ?? []) stages.add(id);
    for (const b of before.get(n) ?? []) visit(b);
  };
  visit(name);
  return stages;
}
