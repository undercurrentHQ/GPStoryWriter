// A "whole scene": conversations that follow each other in one line, each started only by the one before it (Next_).
// Nothing about it is stored: it is read from the Next_ signals, and changing the order rewrites them.
// (Not a story scene, and not `conversation.scene`, which is the conversation's group.)
import { parseSignals } from "./project.js";
import { conversationArgs } from "./storyflow.js";
import { listRules, ruleHow } from "./game-lists.js";

const formatSignal = (s) => [s.name, ...s.args].join("_");
export const setSignal = (holder, signals) => {
  const v = signals.map(formatSignal).join("%");
  if (v) holder.signal = v;
  else delete holder.signal;
};

// Everything in a body that can carry signals: nodes, their headers and options.
export function holdersOf(body, out = []) {
  for (const n of body ?? []) {
    out.push(n);
    if (n.header) out.push(n.header);
    for (const o of n.options ?? []) { out.push(o); holdersOf(o.body, out); }
    for (const c of n.cases ?? []) holdersOf(c.body, out);
  }
  return out;
}

// What the project's own data starts (not signals): { name, how, set(name) } for each place that names a conversation.
export function dataStarts(project) {
  const out = [];
  const add = (holder, key, how) => { if (holder?.[key]) out.push({ name: holder[key], how, set: (v) => { holder[key] = v; } }); };
  for (const s of project.storyScenes ?? []) add(s, "opening", `story scene ${s.id} (opening)`);
  for (const l of project.locations ?? []) {
    for (const r of l.arrivalRules ?? []) add(r, "conversation", `arriving at ${l.id}`);
    for (const hs of l.hotspots ?? []) {
      for (const r of hs.rules ?? []) add(r, "conversation", `clicking ${hs.id} in ${l.id}`);
      add(hs, "default", `clicking ${hs.id} in ${l.id}`);
    }
  }
  for (const g of project.miniGames ?? []) for (const f of g.followUps ?? []) add(f, "conversation", `after the mini game ${g.id}`);
  for (const s of project.stages ?? []) {
    for (const r of s.arrivalRules ?? []) add(r, "conversation", `arriving in ${s.id}`);
    for (const o of s.objects ?? []) {
      for (const r of o.rules ?? []) add(r, "conversation", `using ${o.id} in ${s.id}`);
      add(o, "default", `using ${o.id} in ${s.id}`);
      add(o, "locked", `${o.id} in ${s.id} is closed`);
    }
  }
  for (const r of listRules(project)) add(r.rule, "conversation", ruleHow(r));
  return out;
}

const isGame = (data, s) => (data.project.miniGames ?? []).some((g) => g.startSignal === s.name);
// Signals that hand the story on (also to conversations outside the scene) or give the player control: they belong to a
// scene's last section.
const isEnding = (data, s) => conversationArgs(s, data).length > 0 || ["NextStoryScene", "GoStoryScene", "FreeMove"].includes(s.name) || /^Ending\d*/.test(s.name) || isGame(data, s);

// Conversation name → { next, before: Set of the conversations that start it, other: something else starts it }.
// next: the one conversation it leads to, by Next_ only (null: none, several, or another way on).
export function chainIndex(data) {
  const index = new Map(data.conversations.map((c) => [c.data.name, { next: null, before: new Set(), other: false }]));
  for (const c of data.conversations) {
    const to = new Set();
    let straight = true;
    for (const holder of holdersOf(c.data.body)) {
      for (const s of parseSignals(holder.signal, data.signals)) {
        for (const name of conversationArgs(s, data)) {
          to.add(name);
          index.get(name).before.add(c.data.name);
          if (s.name !== "Next") { straight = false; index.get(name).other = true; }
        }
        if (s.name === "NextStoryScene" || s.name === "GoStoryScene" || isGame(data, s)) straight = false;
      }
    }
    if (straight && to.size === 1 && !to.has(c.data.name)) index.get(c.data.name).next = [...to][0];
  }
  for (const s of dataStarts(data.project)) if (index.has(s.name)) index.get(s.name).other = true;
  return index;
}

// The names of the whole scene a conversation is in, in order (only itself when nothing follows on in a line).
export function chainOf(data, name, index = chainIndex(data)) {
  const follows = (a, b) => index.get(a)?.next === b && !index.get(b).other && index.get(b).before.size === 1;
  const chain = [name];
  for (;;) {
    const before = [...(index.get(chain[0])?.before ?? [])][0];
    if (!before || chain.includes(before) || !follows(before, chain[0])) break;
    chain.unshift(before);
  }
  for (;;) {
    const next = index.get(chain.at(-1))?.next;
    if (!next || chain.includes(next) || !follows(chain.at(-1), next)) break;
    chain.push(next);
  }
  return chain;
}

// Conversations of one group for a list: in id order, but a whole scene's sections stay together, in the order they play.
export function listOrder(data, entries, index = chainIndex(data)) {
  const here = new Map(entries.map((c) => [c.data.name, c]));
  const out = new Set();
  for (const c of entries) if (!out.has(c)) for (const name of chainOf(data, c.data.name, index)) if (here.has(name)) out.add(here.get(name));
  return [...out];
}

// ---- Links ---------------------------------------------------------------------------------------------

const linksTo = (data, s, name) => s.name === "Next" && s.args[0] === name;

export function delayOf(data, conv, to) {
  for (const holder of holdersOf(conv.body)) for (const s of parseSignals(holder.signal, data.signals)) if (linksTo(data, s, to)) return Number(s.args[1]) || 0;
  return null;
}

export function setDelay(data, conv, to, seconds) {
  for (const holder of holdersOf(conv.body)) {
    const signals = parseSignals(holder.signal, data.signals);
    if (!signals.some((s) => linksTo(data, s, to))) continue;
    for (const s of signals) if (linksTo(data, s, to)) s.args[1] = String(seconds);
    setSignal(holder, signals);
  }
}

const emptyAction = (n) => n.kind === "action" && !n.signal && !n.flag && !n.sfx && !n.portrait && !n.note && !n.bookmark && !n.end;

// Takes the signals `drop` accepts out of a body; actions left with nothing go too.
function dropSignals(data, body, drop) {
  for (let i = body.length - 1; i >= 0; i--) {
    const n = body[i];
    for (const holder of [n, n.header, ...(n.options ?? [])].filter(Boolean)) {
      const signals = parseSignals(holder.signal, data.signals);
      const kept = signals.filter((s) => !drop(s));
      if (kept.length < signals.length) setSignal(holder, kept);
      if (kept.length < signals.length && holder === n && emptyAction(n)) body.splice(i, 1);
    }
    for (const arm of [...(n.options ?? []), ...(n.cases ?? [])]) dropSignals(data, arm.body ?? [], drop);
  }
}

// Adds signals to the end of a conversation: on its last row, or in a new action when that is a choice or condition.
function appendSignals(conv, signals, newLineId) {
  const last = conv.body.at(-1);
  const text = signals.map(formatSignal).join("%");
  if (last?.kind === "line" || last?.kind === "action") last.signal = [last.signal, text].filter(Boolean).join("%");
  else conv.body.push({ kind: "action", lineId: newLineId(conv.scene), signal: text });
}

// Makes a conversation go on to `to` (null: to nothing) instead of `from` (null: it led nowhere).
export function relink(data, conv, from, to, newLineId, delay = 2) {
  if (from === to) return;
  if (from && !to) return dropSignals(data, conv.body, (s) => linksTo(data, s, from));
  if (!from) return appendSignals(conv, [{ name: "Next", args: [to, String(delay)] }], newLineId);
  for (const holder of holdersOf(conv.body)) {
    const signals = parseSignals(holder.signal, data.signals);
    if (!signals.some((s) => linksTo(data, s, from))) continue;
    for (const s of signals) if (linksTo(data, s, from)) s.args[0] = to;
    setSignal(holder, signals);
  }
}

// ---- The scene's end -------------------------------------------------------------------------------------

const endingsIn = (data, body) => holdersOf(body).filter((x) => parseSignals(x.signal, data.signals).some((s) => isEnding(data, s)));

// Of a scene's last section: "none", "last" (all on its last row, so they can move to another section) or "inside" (a branch or an earlier row).
export function endingAt(data, conv) {
  const found = endingsIn(data, conv.body);
  if (!found.length) return "none";
  const last = conv.body.at(-1);
  return found.length === 1 && found[0] === last && (last.kind === "line" || last.kind === "action") ? "last" : "inside";
}

// Moves what ends the scene from its old last section to the new one: the whole last action (a fade that goes with it
// too), or only the ending signals of a last line.
export function moveEnding(data, from, to, newLineId) {
  if (endingAt(data, from) !== "last") return;
  const last = from.body.at(-1);
  if (last.kind === "action") {
    from.body.pop();
    if (from.scene !== to.scene) last.lineId = newLineId(to.scene);
    to.body.push(last);
  } else {
    const signals = parseSignals(last.signal, data.signals);
    setSignal(last, signals.filter((s) => !isEnding(data, s)));
    appendSignals(to, signals.filter((s) => isEnding(data, s)), newLineId);
  }
  to.startsMiniGame = !!from.startsMiniGame;
  from.startsMiniGame = false;
}

// ---- Changing the order ----------------------------------------------------------------------------------

// Why the sections can't be put in this order ("" when they can).
export function orderProblem(data, was, order) {
  const conv = (n) => data.byName.get(n).data;
  if (was.at(-1) !== order.at(-1) && endingAt(data, conv(was.at(-1))) === "inside")
    return `${was.at(-1)} ends the scene from inside a branch, so it has to stay last.`;
  if (was[0] !== order[0] && !startsOf(data, was[0]).length)
    return `Nothing here says what starts ${was[0]} (perhaps game code does), so it has to stay first.`;
  return "";
}

// Everything that starts a conversation from outside: { how, set(name), entry? }.
export function startsOf(data, name) {
  const out = dataStarts(data.project).filter((s) => s.name === name);
  for (const c of data.conversations) {
    for (const holder of holdersOf(c.data.body)) {
      parseSignals(holder.signal, data.signals).forEach((s, k) => (s.spec?.args ?? []).forEach((a, i) => {
        const prefix = a.prefix ?? "";
        if (a.kind !== "Conversation" || prefix + s.args[i] !== name) return;
        out.push({ name, how: c.data.name, entry: c, prefix, set: (to) => {
          const signals = parseSignals(holder.signal, data.signals);
          signals[k].args[i] = to.slice(prefix.length);
          setSignal(holder, signals);
        } });
      }));
    }
  }
  return out;
}

// Rewrites the links of a whole scene from the order `was` to `order` (some names may be new or gone). Returns the
// outside starts it pointed to the new first section ([{ from, to, start }]), for undo.
export function applyOrder(data, was, order, newLineId) {
  const conv = (n) => data.byName.get(n)?.data;
  const nextIn = (list, n) => { const i = list.indexOf(n); return i < 0 ? null : list[i + 1] ?? null; };
  const starts = was[0] !== order[0] ? startsOf(data, was[0]).filter((s) => !was.includes(s.entry?.data.name)) : [];
  const [oldLast, newLast] = [was.at(-1), order.at(-1)];
  if (oldLast !== newLast && conv(oldLast)) moveEnding(data, conv(oldLast), conv(newLast), newLineId);
  // links out first, so a new link never lands on a row that is about to go
  const changes = order.map((n) => [n, nextIn(was, n), nextIn(order, n)]);
  for (const [n, from, to] of changes) if (from && !to) relink(data, conv(n), from, null, newLineId);
  for (const [n, from, to] of changes) if (to) relink(data, conv(n), from, to, newLineId);
  for (const s of starts) s.set(order[0]);
  return starts.map((start) => ({ from: was[0], to: order[0], start }));
}

// ---- Splitting ------------------------------------------------------------------------------------------

export function splitProblem(conv, i) {
  if (i <= 0 || i >= conv.body.length) return "There is nothing before or after it to split.";
  for (const n of conv.body.slice(i)) {
    if (n.kind === "choice" || n.kind === "condition") break;
    if (n.kind === "branchOn") return "Lines after it depend on a branch picked before it, and a branch ends with its conversation.";
  }
  return "";
}

// Takes the rows from i on out of a conversation. A new conversation starts with no portraits on screen, so the first
// line of each speaker gets the expression it had carried over (carried: node → expression).
export function takeTail(data, conv, i, carried) {
  const tail = conv.body.splice(i);
  let mode = null;
  for (const x of holdersOf(conv.body)) if (x.portraitMode && x.portraitMode !== "None") mode = x.portraitMode;
  const seen = new Set();
  let first = true;
  for (const n of holdersOf(tail)) {
    if (!n.portrait && n.speaker && carried.get(n) && !seen.has(n.speaker)) n.portrait = `${n.speaker}.${carried.get(n)}`;
    if (!n.portrait) continue;
    for (const cue of n.portrait.split("+")) seen.add(cue.includes(".") ? cue.slice(0, cue.indexOf(".")) : n.speaker);
    if (first && mode && (!n.portraitMode || n.portraitMode === "None")) n.portraitMode = mode;
    first = false;
  }
  return tail;
}
export const startsGame = (data, body) => holdersOf(body).some((x) => parseSignals(x.signal, data.signals).some((s) => isGame(data, s)));

// ---- Words for the outline --------------------------------------------------------------------------------

// A section's first words, for the outline when it has no title.
export function firstWords(conv, locale, src) {
  for (const n of holdersOf(conv.body)) {
    const t = (n.text?.[locale] || n.text?.[src] || "").replace(/\[[^\]]*\]/g, "").trim();
    if (t) return t.length > 40 ? t.slice(0, 40) + "…" : t;
  }
  return "";
}
export const lineCount = (conv) => holdersOf(conv.body).filter((n) => n.kind === "line").length;
