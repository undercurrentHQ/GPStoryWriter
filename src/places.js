// Where each line happens: the location the player is in (its background) and a fullscreen picture over it.
//
// A conversation's starting place comes from what starts it: a story scene's preface (on black) or opening (its first
// location), a room's arrival rules and hotspots, a mini game's follow-ups (their location, or where the game is
// played), the conversation that chains to it (the place it had reached), and, for the rest, where Unity's
// play-through played it. Inside a conversation, Go_ signals (any "Go…" signal with a Location argument) move it,
// [$showf:…] and ShowF_ (its last picture, when several are joined by &) put a picture over it until
// HideF_, also in the conversations it goes on to, and the stay-black / stay-white fades hide it until a fade in.
// [$show:…] puts a cut-in in front until HideImage or the conversation's end. As in the game, a line's signals run when
// it appears (the line itself is already in the new place), its pictures while its text types.
import { stageStarts } from "./storyflow.js";
import { parseSignals } from "./project.js";
import { parsePicture } from "./markup.js";

const PICTURE = /\[\$(showf?):([^\]]*)\]/g;
const COVER = new Set(["BlackOutStay", "WhiteOutStay"]);
const UNCOVER = new Set(["BlackIn", "WhiteIn"]);

// A place: { loc, pic, black, cut } (pic: the fullscreen picture's name; black: a full-screen fade covers the room;
// cut: the cut-in in front, null for none). The cut-in isn't part of where the line is, so it never makes a place fresh.
const same = (a, b) => a.loc === b.loc && a.pic === b.pic && a.black === b.black;
const copy = (s) => ({ loc: s.loc, pic: s.pic, black: s.black, cut: s.cut ?? null });

function movesTo(s) {
  if (!s.name.startsWith("Go")) return null;
  const i = (s.spec?.args ?? []).findIndex((a) => a.kind === "Location");
  return i >= 0 ? s.args[i] || null : null;
}

// Runs a conversation's body from `start`. onLine(key, place, fresh): each line and choice header in story
// order (fresh: the place differs from the line before it). onStart(name, place, why): a conversation this one
// starts. Branches go from the place before them; after them the story goes on from the place they all reach; what
// they differ in (location, picture, fade, cut-in) stays as it was before them.
// onLine(key, place, fresh, before): before is the place without the line's own signals and pictures.
export function walkPlaces(data, body, start, onLine, onStart = () => {}) {
  const p = data.project;
  const src = p.sourceLocale;
  const move = (raw, place) => {
    for (const s of parseSignals(raw, data.signals)) {
      const to = movesTo(s);
      if (to) { place.loc = to; place.black = false; }
      else if (s.name === "HideImage") place.cut = null;    // cut-ins only: a fullscreen picture stays until HideF_
      else if (s.name === "HideF") place.pic = null;
      else if (s.name === "ShowF" && s.args[0]) place.pic = s.args[0].split("&").pop() || place.pic;
      else if (COVER.has(s.name)) place.black = true;
      else if (UNCOVER.has(s.name)) place.black = false;
    }
  };
  // the conversations its signals start: they go on from here, without the cut-in
  const starts = (raw, place) => {
    for (const s of parseSignals(raw, data.signals)) {
      for (const [i, a] of (s.spec?.args ?? []).entries()) {
        if (a.kind === "Conversation" && s.args[i]) onStart((a.prefix ?? "") + s.args[i], { ...copy(place), cut: null }, `chained from this conversation`);
      }
      const game = (p.miniGames ?? []).find((g) => g.startSignal === s.name);
      for (const f of game?.followUps ?? []) {
        const loc = f.location ?? game.playedAt ?? place.loc;
        onStart(f.conversation, { loc, pic: null, black: false }, `after the mini game ${game.id}`);
      }
    }
  };
  const record = (key, holder, place, last, before) => {
    for (const [, cmd, param] of (holder.text?.[src] ?? "").matchAll(PICTURE)) {
      const name = parsePicture(param).name;
      if (name) place[cmd === "showf" ? "pic" : "cut"] = name;
    }
    onLine(key, copy(place), !last.place || !same(last.place, place), before);
    last.place = copy(place);
  };
  // returns true when the list ends the conversation
  const list = (nodes, place, last) => {
    for (const n of nodes ?? []) {
      if (n.kind === "line" || n.kind === "action") {
        const before = copy(place);
        move(n.signal, place);
        if (n.kind === "line") record(n.lineId, n, place, last, before);   // actions have no card to show it on
        starts(n.signal, place);
      } else if (n.kind === "choice" || n.kind === "condition") {
        const head = n.header ?? {};
        const before = copy(place);
        move(head.signal, place);
        if (head.text) record(`h${n.lineId}`, head, place, last, before);
        starts(head.signal, place);
        branches((n.options ?? []).map((o) => ({ signal: o.signal, body: o.body })), place, last);
      } else if (n.kind === "branchOn") {
        branches((n.cases ?? []).map((c) => ({ body: c.body })), place, last);
      }
      if (n.end) return true;
    }
    return false;
  };
  const branches = (arms, place, last) => {
    const ends = [];
    for (const arm of arms) {
      const inner = copy(place);
      const innerLast = { place: last.place };
      move(arm.signal, inner);
      starts(arm.signal, inner);
      if (!list(arm.body, inner, innerLast)) ends.push(inner);
    }
    if (ends.length) for (const k of ["loc", "pic", "black", "cut"]) if (ends.every((e) => e[k] === ends[0][k])) place[k] = ends[0][k];
    last.place = copy(place);
  };
  list(body, copy(start), { place: null });
}

// Conversation name → { place, why }: where it starts, as far as the data says. Explicit starts first, then the
// conversations they chain to (the first one reached wins), then Unity's play-through for the rest.
export function conversationStarts(data) {
  const p = data.project;
  const starts = new Map();
  const queue = [];
  const add = (name, place, why) => {
    if (!name || starts.has(name) || !data.byName.has(name)) return;
    starts.set(name, { place, why });
    queue.push(name);
  };
  const at = (loc) => ({ loc: loc ?? null, pic: null, black: false });
  for (const s of p.storyScenes ?? []) {
    add(s.preface, { ...at(s.firstLocation), black: true }, `the preface of ${s.id} (on black)`);
    add(s.opening, at(s.firstLocation), `the opening of ${s.id}`);
    const game = (p.miniGames ?? []).find((g) => g.id === s.openingMiniGame);
    for (const f of game?.followUps ?? []) if (!f.storyScene || f.storyScene === s.id) add(f.conversation, at(f.location ?? game.playedAt ?? s.firstLocation), `after the mini game ${game.id} in ${s.id}`);
  }
  for (const l of p.locations ?? []) {
    for (const r of l.arrivalRules ?? []) add(r.conversation, at(l.id), `arriving in ${l.id}`);
    for (const hs of l.hotspots ?? []) {
      for (const r of hs.rules ?? []) add(r.conversation, at(l.id), `clicking ${hs.id} in ${l.id}`);
      add(hs.default, at(l.id), `clicking ${hs.id} in ${l.id}`);
    }
  }
  for (const s of stageStarts(p)) add(s.name, at(null), s.how);
  for (const g of p.miniGames ?? []) {
    for (const f of g.followUps ?? []) if (f.location ?? g.playedAt) add(f.conversation, at(f.location ?? g.playedAt), `after the mini game ${g.id}`);
  }
  const chain = () => {
    while (queue.length) {
      const name = queue.shift();
      const from = starts.get(name);
      walkPlaces(data, data.byName.get(name).data.body, from.place, () => {}, (next, place, why) => add(next, place, why.replace("this conversation", name)));
    }
  };
  chain();
  const played = data.unity?.playthrough?.conversations ?? {};
  for (const [name, at2] of Object.entries(played)) if (at2.location) add(name, at(at2.location), `Unity's play-through played it there`);
  chain();
  return starts;
}
