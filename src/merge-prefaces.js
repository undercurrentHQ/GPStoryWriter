// Turns story scenes' prefaces (a first conversation over black, from before "Start on black") into openings that start on
// black: the preface's lines go in front of the opening's, with the fade in between them.
import { parseSignals } from "./project.js";
import { references } from "./conversations.js";
import { walk } from "./lint.js";

// The room fades in for 6 seconds, as long as the game took after a preface; the text box waits for it.
const FADE = 6;
const idle = (n) => n.kind === "action" && !n.signal && !n.flag && !n.sfx && !n.portrait && !n.end;

// Why the two can't be one conversation (they are chained with Next_ instead), or null.
function apart(data, preface, opening, scene) {
  if (!!preface.phone !== !!opening.phone) return "one of them is a phone conversation";
  if (preface.scene !== opening.scene) return "they are in different groups";
  let branches = false;
  walk(preface.body, (n) => { if (n.end || n.kind !== "line" && n.kind !== "action") branches = true; });
  if (branches) return "the preface has choices or ends early";
  for (const [name, own] of [[preface.name, "preface"], [opening.name, "opening"]]) {
    const refs = references(data, name);
    if (refs.signals.length || refs.unity.some((x) => x !== `story scene ${scene.id} (${own})`)) return `${name} is started from somewhere else too`;
  }
  return null;
}

// → [{ scene, preface, opening, how: "tick" | "merge" | "chain", why }]
export function prefacePlan(data) {
  return data.project.storyScenes.filter((s) => s.preface && data.byName.has(s.preface)).map((s) => {
    const preface = data.byName.get(s.preface);
    const opening = s.opening ? data.byName.get(s.opening) : null;
    const why = opening ? apart(data, preface.data, opening.data, s) : null;
    return { scene: s, preface, opening, how: !opening ? "tick" : why ? "chain" : "merge", why };
  });
}

// Applies the plan to the loaded data. → { changed: [entry], removed: [entry] }
export function mergePrefaces(data, session) {
  const changed = [];
  const removed = [];
  const add = (signal, more) => [more, signal].filter(Boolean).join("%");
  const lit = (conv) => { let on = false; walk(conv.body, (n) => { for (const h of [n, n.header]) if (parseSignals(h?.signal, data.signals).some((x) => x.name === "BlackIn" || x.name === "WhiteIn")) on = true; }); return on; };
  for (const { scene, preface, opening, how } of prefacePlan(data)) {
    const p = preface.data;
    const fade = lit(p) ? "" : `BlackIn_${FADE}`;
    if (how === "merge") {
      const o = opening.data;
      const lines = p.body.filter((n, i) => !(idle(n) && i === p.body.length - 1));
      const first = o.body[0];
      const wait = fade && `${fade}%Wait_${FADE}`;
      if (wait && first && (first.kind === "line" || first.kind === "action")) first.signal = add(first.signal, wait);
      else if (wait) o.body.unshift({ kind: "action", lineId: session.newLineId(o.scene), signal: wait });
      o.body.unshift(...lines);
      changed.push(opening);
      removed.push(preface);
    } else {
      const signal = [fade, how === "chain" ? `Next_${opening.data.name}_${FADE}` : ""].filter(Boolean).join("%");
      const last = p.body.at(-1);
      if (signal && last?.kind === "action") last.signal = add(last.signal, signal);
      else if (signal) p.body.push({ kind: "action", lineId: session.newLineId(p.scene), signal });
      scene.opening = p.name;
      changed.push(preface);
    }
    delete scene.preface;
    scene.startOnBlack = true;
  }
  return { changed, removed };
}
