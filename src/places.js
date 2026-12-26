// Where each line happens: the location the player is in (its background) and a fullscreen picture over it.
//
// A conversation's starting place comes from what starts it: a story scene's opening (its first location,
// on black with Start on black), a room's arrival rules and hotspots, a mini game's follow-ups (their location, or where the game is
// played), the conversation that chains to it (the place it had reached), and, for the rest, where Unity's
// play-through played it. Inside a conversation, Go_ signals (any "Go…" signal with a Location argument) move it,
// [$showf:…] and ShowF_ (its last picture, when several are joined by &) put a picture over it until
// HideF_, also in the conversations it goes on to, and GoBlack_ and the stay-black / stay-white fades hide it until a fade in.
// [$show:…] puts a cut-in in front until HideImage or the conversation's end, [$showi:…] an icon until HideIcon or the end. As in the game, a line's signals run when
// it appears (the line itself is already in the new place), its pictures while its text types.
import { stageStarts, storyScenesOf, conversationArgs } from "./storyflow.js";
import { parseSignals } from "./project.js";
import { parsePicture } from "./markup.js";

const PICTURE = /\[\$(show[fi]?):([^\]]*)\]/g
const SHOWS = { show: "cut", showi: "icon", showf: "pic" };;
const COVER = new Set(["BlackOutStay", "WhiteOutStay"]);
const UNCOVER = new Set(["BlackIn", "WhiteIn", "BlackOut", "WhiteOut"]);     // the last two fade back by themselves

// A place: { loc, pic, black, white, cut, icon } (pic: the fullscreen picture's name; black: a full-screen fade covers the
// room, white: that fade is white;
// cut, icon: the cut-in and icon in front, null for none). These two aren't part of where the line is, so they never
// make a place fresh. either: { pic / cut / icon: { branch value: name or null } }, for a picture that depends on the
// branch taken in the choice or condition before; the place itself then has the first one a branch shows.
const PICTURES = ["pic", "cut", "icon"];
const same = (a, b) => a.loc === b.loc && a.pic === b.pic && a.black === b.black && !a.white === !b.white;
const copy = (s) => ({ loc: s.loc, pic: s.pic, black: s.black, white: !!(s.black && s.white), cut: s.cut ?? null, icon: s.icon ?? null, either: { ...s.either } });
const put = (place, kind, name) => { place[kind] = name; if (place.either) delete place.either[kind]; };

function movesTo(s) {
  if (!s.name.startsWith("Go")) return null;
  const i = (s.spec?.args ?? []).findIndex((a) => a.kind === "Location");
  return i >= 0 ? s.args[i] || null : null;
}

// Runs a conversation's body from `start`. onLine(key, place, fresh): each line and choice header in story
// order (fresh: the place differs from the line before it). onStart(name, place, why): a conversation this one
// starts. Branches go from the place before them; after them the story goes on from the place they all reach; a
// location or fade they differ in stays as it was before them, and a picture is the first one a branch shows (see either),
// but its own branch's again in a "depends on the branch" after them.
// onLine(key, place, fresh, before): before is the place without the line's own signals and pictures.
export function walkPlaces(data, body, start, onLine, onStart = () => {}) {
  const p = data.project;
  const src = p.sourceLocale;
  const move = (raw, place) => {
    for (const s of parseSignals(raw, data.signals)) {
      const to = movesTo(s);
      if (to) { place.loc = to; place.black = s.name === "GoBlack"; place.white = false; }     // GoBlack_ stays black until a fade in
      else if (s.name === "HideImage") put(place, "cut", null);    // the cut-in only: a fullscreen picture stays until HideF_
      else if (s.name === "HideIcon") put(place, "icon", null);
      else if (s.name === "HideF") put(place, "pic", null);
      else if (s.name === "ShowF" && s.args[0]) put(place, "pic", s.args[0].split("&").pop() || place.pic);
      else if (COVER.has(s.name)) { place.black = true; place.white = s.name === "WhiteOutStay"; }
      else if (UNCOVER.has(s.name)) place.black = false;
    }
  };
  // the conversations its signals start: they go on from here, without the cut-in and icon
  const starts = (raw, place) => {
    for (const s of parseSignals(raw, data.signals)) {
      for (const [i, a] of (s.spec?.args ?? []).entries()) {
        if (a.kind === "Conversation" && s.args[i]) onStart((a.prefix ?? "") + s.args[i], { ...copy(place), cut: null, icon: null, either: null }, `chained from this conversation`);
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
      if (name) put(place, SHOWS[cmd], name);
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
        branches((n.options ?? []).map((o) => ({ value: o.value, signal: o.signal, body: o.body })), place, last);
      } else if (n.kind === "branchOn") {
        branches((n.cases ?? []).map((c) => ({ value: c.value, body: c.body })), place, last, true);
      }
      if (n.end) return true;
    }
    return false;
  };
  const branches = (arms, place, last, again = false) => {
    const was = copy(place);
    const ends = [];
    for (const arm of arms) {
      const inner = copy(place);
      if (again) for (const k of PICTURES) if (inner.either[k] && arm.value in inner.either[k]) put(inner, k, inner.either[k][arm.value]);
      const innerLast = { place: last.place };
      move(arm.signal, inner);
      starts(arm.signal, inner);
      if (!list(arm.body, inner, innerLast)) ends.push({ value: arm.value, at: inner });
    }
    if (ends.length) for (const k of ["loc", "black", "white"]) if (ends.every((e) => e.at[k] === ends[0].at[k])) place[k] = ends[0].at[k];
    if (ends.length) for (const k of PICTURES) {
      if (ends.every((e) => e.at[k] === ends[0].at[k])) { if (ends[0].at[k] !== was[k]) put(place, k, ends[0].at[k]); continue; }
      const shown = ends.find((e) => e.at[k] && e.at[k] !== was[k]) ?? ends.find((e) => e.at[k]);
      put(place, k, shown.at[k]);
      (place.either ??= {})[k] = Object.fromEntries(ends.map((e) => [e.value, e.at[k]]));
    }
    last.place = place.either?.pic ? null : copy(place);     // said again on the next line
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
    add(s.opening, { ...at(s.firstLocation), black: !!s.startOnBlack }, `the opening of ${s.id}${s.startOnBlack ? " (on black)" : ""}`);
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

// All location Ids in the order the story first shows them: story scene by story scene, its first location, the ones its
// opening and everything it leads to go to (Go_ signals, mini games), then those of its other conversations.
// One the data places in no story scene comes after the one before it in the locations list.
export function roomOrder(data) {
  const p = data.project;
  const known = new Set((p.locations ?? []).map((l) => l.id));
  const order = new Set();
  const visit = (id) => { if (known.has(id)) order.add(id); };
  const scenesOf = storyScenesOf(data);
  const starts = conversationStarts(data);
  const played = data.unity?.playthrough?.conversations ?? {};
  const inOrder = [...data.conversations].sort((a, b) => a.data.scene - b.data.scene || a.data.id - b.data.id).map((c) => c.data.name);

  for (const scene of p.storyScenes ?? []) {
    const seen = new Set();
    const miniGame = (game) => {
      visit(game?.playedAt);
      for (const f of game?.followUps ?? []) {
        if (f.storyScene && f.storyScene !== scene.id) continue;
        visit(f.location);
        conversation(f.conversation);
      }
    };
    const conversation = (name) => {
      if (!name || seen.has(name) || !data.byName.has(name)) return;
      seen.add(name);
      const next = [];
      const signals = (raw) => {
        for (const s of parseSignals(raw, data.signals)) {
          visit(movesTo(s));
          for (const to of conversationArgs(s, data)) next.push(() => conversation(to));
          const game = (p.miniGames ?? []).find((g) => g.startSignal === s.name);
          if (game) next.push(() => miniGame(game));
        }
      };
      const list = (nodes) => {
        for (const n of nodes ?? []) {
          signals(n.signal);
          signals(n.header?.signal);
          for (const arm of [...(n.options ?? []), ...(n.cases ?? [])]) { signals(arm.signal); list(arm.body); }
        }
      };
      list(data.byName.get(name).data.body);
      for (const go of next) go();     // what it starts comes after all of it
    };
    visit(scene.firstLocation);
    conversation(scene.opening);
    if (scene.openingMiniGame) miniGame((p.miniGames ?? []).find((g) => g.id === scene.openingMiniGame));
    for (const name of inOrder) {
      const at = played[name];
      if (seen.has(name) || !(scenesOf.get(name)?.has(scene.id) || at?.storyScene === scene.id)) continue;
      visit(at?.storyScene === scene.id && at.location ? at.location : starts.get(name)?.place.loc);
      conversation(name);
    }
  }
  const out = [...order];
  (p.locations ?? []).forEach((l, i) => {
    if (!order.has(l.id)) out.splice(i ? out.indexOf(p.locations[i - 1].id) + 1 : 0, 0, l.id);
  });
  return out;
}
