// Checks a conversation while you write: names that don't exist in the game, signals with the wrong arguments,
// empty lines and choices, conditions that can't be met. Unity's Content Check still runs after every sync; this
// catches the same mistakes before they leave the browser.
import { parseSignals } from "./project.js";
import { choicesOf } from "./game-lists.js";
import { toAtoms } from "./richtext.js";
import { parsePicture } from "./markup.js";
import { ownActionNames, lookOfMarker, hasAction } from "./looks.js";
import { bringsLight, conversationArgs } from "./storyflow.js";
import { PLAYER, markersOf, emotesOf, knowsWalkers, stagesOfConversation } from "./markers.js";

export function lintIndex(data) {
  const p = data.project;
  const states = new Map(p.states.map((s) => [s.category, new Set(s.values)]));
  const lineIds = new Map();   // scene → lineId → [conversation names]
  for (const c of data.conversations) {
    const ids = lineIds.get(c.data.scene) ?? lineIds.set(c.data.scene, new Map()).get(c.data.scene);
    walk(c.data.body, (n) => {
      if (n.lineId == null) return;
      (ids.get(n.lineId) ?? ids.set(n.lineId, []).get(n.lineId)).push(c.data.name);
    });
  }
  return {
    p,
    characters: data.characters,
    signals: data.signals,
    inline: new Map((p.inlineCommands ?? []).map((c) => [c.name, c])),
    flags: new Set(p.flags.map((f) => f.name)),
    items: new Set((p.items ?? []).map((i) => i.id)),
    states,
    sounds: new Set(p.sounds ?? []),
    sprites: new Set(p.sprites ?? []),
    locations: new Set((p.locations ?? []).map((l) => l.id)),
    storyScenes: new Set((p.storyScenes ?? []).map((s) => s.id)),
    endings: new Set((p.storyScenes ?? []).flatMap((s) => (s.endings ?? []).map((e) => e.id))),
    stages: new Set((p.stages ?? []).map((s) => s.id)),
    markers: markersOf(data),
    emotes: new Set(emotesOf(data)),
    actions: new Set(ownActionNames(p)),
    lookOf: (id) => lookOfMarker(data, id),
    knowsWalkers: knowsWalkers(data),
    stagesOf: (name) => stagesOfConversation(data, name),
    choices: (from) => choicesOf(data, from),
    conversations: new Set(data.conversations.map((c) => c.data.name)),
    conversation: (name) => data.byName.get(name)?.data ?? null,
    leadsTo: (s) => conversationArgs(s, data)[0] ?? null,
    lineIds,
  };
}

// Every node, option and case, depth first. fn(node, parentOption|null).
export function walk(list, fn, parent = null) {
  for (const n of list ?? []) {
    fn(n, parent);
    for (const o of n.options ?? []) {
      fn(o, n);
      walk(o.body, fn, o);
    }
    for (const c of n.cases ?? []) walk(c.body, fn, c);
  }
}

// → [{ lineId, level: "error" | "warn", message }]
// Punctuation and style, per language (tool-only hints, not the Content Check's): half-width punctuation in Chinese or
// Japanese, "..." where the language writes "……", Chinese punctuation in English, stray spaces, and a glossary word
// missing from a translation.
const CJK = "\u3040-\u30ff\u3400-\u9fff";
const RULES = [
  { when: (l) => /^(zh|ja)/.test(l), rx: new RegExp(`(?<=[${CJK}])[,?!:;]|[,?!:;](?=[${CJK}])`), message: "half-width punctuation (, ? ! : ;) next to Chinese or Japanese text" },
  { when: (l) => /^zh/.test(l), rx: /\.{2,}|(?<!…)…(?!…)/, message: "write the ellipsis as ……" },
  { when: (l) => /^ja/.test(l), rx: /\.{2,}/, message: "write the ellipsis as … or ……" },
  { when: (l) => /^zh/.test(l), rx: new RegExp(`(?<=[${CJK}，。])[ \u3000]+(?=[${CJK}])`), message: "a space between Chinese characters" },
  { when: (l) => !/^(zh|ja)/.test(l), rx: /[，。！？：；“”…]|……/, message: "Chinese or Japanese punctuation in this language" },
  { when: (l) => !/^(zh|ja)/.test(l), rx: / {2,}| [,.!?;:](?!\.)/, message: "a double space or a space before punctuation" },
  { when: () => true, rx: /^\s|\s$/, message: "a space at the start or end" },
];

export function styleProblems(value, p) {
  const out = [];
  if (!value) return out;
  const plain = (t) => (t ?? "").replace(/\[[^\]]*\]/g, "");
  for (const l of p.locales ?? []) {
    const t = value[l.code];
    if (!t) continue;
    const s = plain(t);
    for (const r of RULES) if (r.when(l.code) && r.rx.test(r.message.startsWith("a space at") ? t : s)) out.push(`${l.name}: ${r.message}${/[….]$/.test(r.message) ? "" : "."}`);
  }
  const source = plain(value[p.sourceLocale]);
  for (const g of p.glossary ?? []) {
    if (!g.term || !source.includes(g.term)) continue;
    for (const [code, want] of Object.entries(g.text ?? {})) {
      if (code === p.sourceLocale || !want || !value[code]) continue;
      if (!plain(value[code]).toLowerCase().includes(want.toLowerCase())) out.push(`${p.locales.find((l) => l.code === code)?.name ?? code}: the glossary says “${g.term}” is “${want}”.`);
    }
  }
  return out;
}

export function lintConversation(conv, ix) {
  const out = [];
  const src = ix.p.sourceLocale;
  const add = (node, level, message) => out.push({ lineId: node?.lineId ?? null, level, message });
  const ids = ix.lineIds.get(conv.scene);

  const nodes = (list, depth) => {
    for (const n of list ?? []) {
      if (n.lineId != null && (ids?.get(n.lineId)?.length ?? 0) > 1) add(n, "error", `LineId ${n.lineId} is used twice in this scene (${ids.get(n.lineId).join(", ")}).`);
      switch (n.kind) {
        case "line":
          speaker(n, n.speaker);
          portrait(n, n);
          if (n.variable == null) text(n, n.text, "This line has no text.");
          extras(n, n);
          break;
        case "action":
          portrait(n, n);
          extras(n, n);
          if (!n.signal && !n.flag && !n.sfx && !n.portrait && n !== conv.body.at(-1)) add(n, "warn", "This action does nothing: give it a signal, a flag or a sound.");
          break;
        case "choice":
        case "condition": {
          const isChoice = n.kind === "choice";
          const header = n.header ?? {};
          if (header.text) {
            speaker(n, header.speaker ?? "");
            text(n, header.text, "");
          }
          portrait(n, header);
          extras(n, header);
          const options = n.options ?? [];
          if (options.length < (isChoice ? 2 : 1)) add(n, "warn", isChoice ? "A choice needs at least two options." : "A condition needs at least one branch.");
          const values = new Set();
          options.forEach((o, i) => {
            if (values.has(o.value)) add(o, "error", `Two branches have the value ${o.value}.`);
            if (String(o.value).includes(".")) add(o, "error", `Branch value “${o.value}” can't contain a dot (dots separate nested branches).`);
            values.add(o.value);
            if (isChoice) {
              text(o, o.text, `Option ${i + 1} has no label.`);
              if (o.speaker) speaker(o, o.speaker);
            } else {
              condition(o, o.when, i === options.length - 1);
            }
            extras(o, o);
            nodes(o.body, depth + 1);
          });
          break;
        }
        case "branchOn":
          for (const c of n.cases ?? []) nodes(c.body, depth + 1);
          break;
        default:
          add(n, "error", `Unknown kind of node: ${n.kind}`);
      }
    }
  };

  function speaker(node, id) {
    if (id && !ix.characters.has(id)) add(node, "error", `No character called ${id}.`);
  }

  function portrait(node, holder) {
    const cue = holder.portrait;
    if (!cue) return;
    const dot = cue.indexOf(".");
    const who = dot > 0 ? cue.slice(0, dot) : cue;
    const expr = dot > 0 ? cue.slice(dot + 1) : "";
    const c = ix.characters.get(who);
    if (!c) return add(node, "error", `Portrait: no character called ${who}.`);
    if (!c.hasPortrait) return add(node, "warn", `${who} has no portrait.`);
    const known = new Set([c.defaultExpression, ...(c.expressions ?? []).map((e) => e.id)]);
    if (expr && !known.has(expr)) add(node, "error", `${who} has no expression called ${expr}.`);
  }

  function text(node, value, emptyMessage) {
    for (const message of styleProblems(value, ix.p)) add(node, "style", message);
    const source = value?.[src] ?? "";
    if (!source.trim() && emptyMessage) add(node, "warn", emptyMessage);
    for (const a of toAtoms(source)) {
      if (!a.cmd) continue;
      const spec = ix.inline.get(a.cmd);
      if (!spec) add(node, "error", `Unknown text command “${a.cmd}”.`);
      else if (spec.args?.[0]) {
        let param = a.param ?? "";
        if (a.cmd.startsWith("show")) {
          const picture = parsePicture(param);
          param = picture.name;
          if (picture.bad.length) add(node, "error", `${a.cmd}: “${picture.bad[0]}” isn't a fade time (seconds), pop or shake.`);
        }
        const problem = argProblem(spec.args[0], param);
        if (problem) add(node, "error", `${a.cmd}: ${problem}`);
      }
    }
  }

  function extras(node, holder) {
    for (const s of parseSignals(holder.signal, ix.signals)) {
      if (!s.spec) {
        add(node, "error", `No signal called ${s.name}.`);
        continue;
      }
      const want = s.spec.args?.length ?? 0;
      if (s.args.length !== want) {
        add(node, "error", `${s.name} takes ${want} argument${want === 1 ? "" : "s"}, not ${s.args.length}.`);
        continue;
      }
      s.spec.args?.forEach((arg, i) => {
        const problem = argProblem(arg, s.args[i], s.args[i - 1]);
        if (problem) add(node, "error", `${s.name}: ${problem}`);
        else if (arg.kind === "Marker" || arg.kind === "Walker") elsewhere(node, s.name, s.args[i]);
      });
    }
    if (holder.flag && !knownFlag(holder.flag)) add(node, "error", `No flag or state called ${holder.flag}.`);
    if (holder.sfx && !ix.sounds.has(holder.sfx)) add(node, "warn", `No sound called ${holder.sfx} in the Sound Library.`);
  }

  function condition(node, when, last) {
    const c = (when ?? "").trim();
    if (!c) return add(node, "error", "This branch has no condition yet.");
    if (c === "else") {
      if (!last) add(node, "warn", "“Otherwise” is not the last branch: the branches after it never play.");
      return;
    }
    for (const part of c.split(/[|%]/)) {
      const name = part.trim().replace(/^!/, "").trim();
      if (name && !knownFlag(name)) add(node, "error", `The condition uses ${name}, which is not a flag or state.`);
    }
  }

  function knownFlag(name) {
    if (ix.flags.has(name)) return true;
    const dot = name.indexOf(".");
    if (dot > 0) return ix.states.get(name.slice(0, dot))?.has(name.slice(dot + 1)) ?? false;
    if (name.endsWith("_Got")) return ix.items.has(name.slice(0, -4));
    return false;
  }

  // A marker of a stage this conversation isn't known to play in. Someone who walks may have come along with the player.
  let here = null;
  function elsewhere(node, signal, id) {
    const on = ix.markers.filter((m) => m.id === id);
    if (id === PLAYER || !on.length || on.some((m) => m.walks)) return;
    here ??= ix.stagesOf(conv.name);
    if (here.size && !on.some((m) => here.has(m.stage))) add(node, "warn", `${signal}: ${id} is in ${on.map((m) => m.stage).join(", ")}, but this conversation plays in ${[...here].join(", ")}.`);
  }

  function argProblem(arg, value, before) {
    const v = value ?? "";
    if (arg.values?.length && !arg.allowList && !arg.values.includes(v)) return `“${v}” is not one of ${arg.values.join(", ")}.`;
    switch (arg.kind) {
      case "Number": return /^-?\d+(\.\d+)?$/.test(v) ? "" : `${arg.name} should be a number, not “${v}”.`;
      case "WholeNumber": return /^-?\d+$/.test(v) ? "" : `${arg.name} should be a whole number, not “${v}”.`;
      case "Location": return ix.locations.has(v) ? "" : `no location called ${v}.`;
      case "StoryScene": return ix.storyScenes.has(v) ? "" : `no story scene called ${v}.`;
      case "Stage": return ix.stages.has(v) ? "" : `no stage called ${v}.`;
      // markers are made in Unity: with none known yet there is nothing to check against
      case "StartPoint": {
        const points = ix.markers.filter((m) => m.stage === before && m.kind === "StartPoint");
        return !points.length || points.some((m) => m.id === v) ? "" : `${before} has no start point called ${v}.`;
      }
      case "Marker": return v === PLAYER || !ix.markers.length || ix.markers.some((m) => m.id === v) ? "" : `nothing on any stage has the Id ${v}.`;
      case "Walker": {
        if (v === PLAYER || !ix.markers.length) return "";
        const who = ix.markers.filter((m) => m.id === v);
        if (!who.length) return `nothing on any stage has the Id ${v}.`;
        return !ix.knowsWalkers || who.some((m) => m.walks) ? "" : `${v} can't walk (it isn't an NPC in Unity).`;
      }
      case "Action": {
        if (v === "Idle") return "";
        if (!ix.actions.has(v)) return `no action called ${v}.`;
        const look = ix.lookOf(before);
        return look && !hasAction(look, v) ? `${before} has no pictures for ${v}.` : "";
      }
      case "Choice": {     // of the game's own; nothing to check against until Unity sent them
        const known = ix.choices(arg.from);
        return !known || known.some((c) => String(c.id) === v) ? "" : `no ${arg.name} called ${v}.`;
      }
      case "Emote": return ix.emotes.has(v) ? "" : `no emote called ${v}.`;
      case "Conversation": return ix.conversations.has((arg.prefix ?? "") + v) ? "" : `no conversation called ${(arg.prefix ?? "") + v}.`;
      case "Sound": return ix.sounds.has(v) ? "" : `no sound called ${v}.`;
      case "Sprite": {
        const missing = (arg.allowList ? v.split("&") : [v]).filter((s) => !ix.sprites.has(s));
        return missing.length ? `no picture called ${missing.join(", ")}.` : "";
      }
      default: return "";
    }
  }

  nodes(conv.body, 0);
  for (const s of ix.p.storyScenes ?? []) {
    if (s.startOnBlack && s.opening === conv.name && !bringsLight(conv, ix.signals)) {
      add(conv.body[0], "warn", `${s.id} starts on black, but this conversation has no BlackIn_: the room only fades in once it has ended. Put BlackIn_ on the line where the room should appear.`);
    }
  }
  for (const { lineId, message } of leftShowing(conv, ix)) add({ lineId }, "warn", message);
  return out;
}

// Pictures nothing hides, on any way through the conversation. A fullscreen picture stays until HideF_ or the next story
// scene, also in the conversations this one goes on to (Next_), so those are followed. An ending signal leaves the
// game scene, with every picture. A cut-in or icon is
// hidden by the end itself, but not by Cancel or by the end of a phone conversation. GP's CoreContentCheck has the same check.
const PICTURES = /\[\$(show[fi]?):([^\]]*)\]/g;
const SLOTS = {
  showf: { what: "fullscreen picture", hide: "HideF_" },
  show: { what: "cut-in", hide: "HideImage" },
  showi: { what: "icon", hide: "HideIcon" },
};
function leftShowing(conv, ix) {
  const found = new Map();
  const report = (slot, pic, message) => found.set(`${slot} ${pic.name} ${pic.lineId}`, { lineId: pic.lineId, message });
  const seen = new Set();
  const next = [];   // [conversation name, the fullscreen picture it starts with]
  const go = (way, c) => {
    if (!way.showf || typeof way.next !== "string") return;     // hidden, or the next story scene or an ending clears it
    if (way.next) return void next.push([way.next, way.showf]);
    const { name } = way.showf;
    report("showf", way.showf, c === conv ? `The fullscreen picture ${name} stays on screen: it is still showing when this conversation ends. Hide it with HideF_ if it shouldn't.`
      : `The fullscreen picture ${name} stays on screen: nothing hides it up to the end of ${c.name}, where this leads. Hide it with HideF_ if it shouldn't.`);
  };
  picturesAtEnd(conv, ix, null, (way, cancelled) => {
    if (way.next === false) return;     // an ending
    go(way, conv);
    if (!cancelled && !conv.phone) return;
    const why = cancelled ? " (Cancel doesn't hide it)" : " (a phone conversation doesn't hide it)";
    for (const slot of ["show", "showi"]) {
      const { what, hide } = SLOTS[slot];
      if (way[slot]) report(slot, way[slot], `The ${what} ${way[slot].name} stays on screen: it is still showing when this conversation ends${why}. Hide it with ${hide} if it shouldn't.`);
    }
  });
  while (next.length) {
    const [name, pic] = next.pop();
    const key = `${name} ${pic.name} ${pic.lineId}`;
    const c = seen.has(key) ? null : name === conv.name ? conv : ix.conversation(name);
    seen.add(key);
    // a later conversation's own pictures are its own check's
    if (c) picturesAtEnd(c, ix, { ...pic, carried: true }, (way) => { if (way.showf?.carried) go(way, c); });
  }
  return [...found.values()];
}

// Runs onEnd(way, cancelled) for every way through a conversation that starts with the fullscreen picture `showf` (or null).
// way.next: the conversation it goes on to ("" none, null: it leaves the story scene, false: an ending).
function picturesAtEnd(conv, ix, showf, onEnd) {
  const src = ix.p.sourceLocale;
  // the ways through, each { path, showf, show, showi, next }: the branch picked so far, and per slot { name, lineId } showing
  const unique = (ways) => [...new Map(ways.map((w) => [JSON.stringify([w.path, w.showf, w.show, w.showi, w.next]), w])).values()];
  const shows = (ways, slot, name, lineId) => ways.map((w) => ({ ...w, [slot]: name ? { name, lineId } : null }));
  const signals = (ways, raw, lineId) => {
    for (const s of parseSignals(raw, ix.signals)) {
      if (s.name === "ShowF" && s.args[0]) ways = shows(ways, "showf", s.args[0].split("&").pop(), lineId);
      else if (s.name === "HideF") ways = shows(ways, "showf", null);
      else if (s.name === "HideImage") ways = shows(ways, "show", null);
      else if (s.name === "HideIcon") ways = shows(ways, "showi", null);
      else if (s.name === "Cancel") {
        for (const w of ways) onEnd(w, true);
        return [];
      } else if (s.name === "NextStoryScene" || s.name === "GoStoryScene") ways = ways.map((w) => ({ ...w, next: null }));
      else if (ix.endings.has(s.name) || /^Ending\d+$/.test(s.name)) ways = ways.map((w) => ({ ...w, next: false }));
      else {
        const to = ix.leadsTo(s);
        if (to) ways = ways.map((w) => (typeof w.next !== "string" ? w : { ...w, next: to }));
      }
    }
    return ways;
  };
  const pictures = (ways, text, lineId) => {
    for (const [, slot, param] of (text?.[src] ?? "").matchAll(PICTURES)) ways = shows(ways, slot, parsePicture(param).name, lineId);
    return ways;
  };
  // the ways that go on after the list (none: every one ended in it)
  const list = (nodes, ways, depth) => {
    for (const n of nodes ?? []) {
      if (!ways.length) return ways;
      if (n.kind === "line" || n.kind === "action") {
        ways = pictures(signals(ways, n.signal, n.lineId), n.text, n.lineId);
      } else if (n.kind === "choice" || n.kind === "condition") {
        ways = pictures(signals(ways, n.header?.signal, n.lineId), n.header?.text, n.lineId);
        const after = (n.options ?? []).flatMap((o) =>
          list(o.body, signals(ways.map((w) => ({ ...w, path: [...w.path.slice(0, depth), o.value] })), o.signal, o.lineId), depth + 1));
        const always = n.kind === "choice" ? n.options?.length : (n.options ?? []).some((o) => (o.when ?? "").trim() === "else");
        if (always) ways = after;
        else {
          // no condition met: on no branch at all the game plays every option's lines; inside a branch it skips them
          let none = ways.filter((w) => !w.path.length);
          for (const o of n.options ?? []) none = list(o.body, none, depth + 1);
          ways = [...after, ...none, ...ways.filter((w) => w.path.length)];
        }
      } else if (n.kind === "branchOn") {
        // the branch may also be set by the code that starts the conversation: with none picked here, any case can play
        const of = (w) => w.path[depth];
        const cases = n.cases ?? [];
        ways = [
          ...cases.flatMap((c) => list(c.body, ways.filter((w) => of(w) === undefined || of(w) === c.value), depth)),
          ...ways.filter((w) => !cases.some((c) => c.value === of(w))),
        ];
      }
      ways = unique(ways);
      if (n.end) {
        for (const w of ways) onEnd(w, false);
        return [];
      }
    }
    return ways;
  };
  for (const w of list(conv.body, [{ path: [], showf, show: null, showi: null, next: "" }], 0)) onEnd(w, false);
}
