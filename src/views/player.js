// Preview player: plays a conversation the way the game does (typewriter, portraits, choices, conditions, branches,
// flags and states, sounds, Go_/Next_/BlackOut_ signals) over the room's background, with a panel of pretend state.
import { h, fail } from "../dom.js";
import { mediaUrl, soundPath } from "../media.js";
import { layersOf, portraitPreview } from "./media-ui.js";
import { describeCondition } from "../markup.js";

// Pretend state, kept while the page is open so several conversations can be played in a row.
const world = { flags: new Set(), states: {}, read: new Set(), location: null, branch: "" };

// ---- Conditions (dialogue syntax: flag, Category.Value, !, % all, | any, else) -------------------------------------

function test(part) {
  let t = part.trim();
  const not = t.startsWith("!");
  if (not) t = t.slice(1).trim();
  const dot = t.indexOf(".");
  const yes = dot > 0 ? world.states[t.slice(0, dot)] === t.slice(dot + 1) : world.flags.has(t);
  return not ? !yes : yes;
}

export function conditionMet(when) {
  const c = (when ?? "").trim();
  if (!c || c === "else" || c === "Otherwise") return true;
  if (c.includes("|")) return c.split("|").some(test);
  return c.split("%").every(test);
}

function applyFlag(flag, log) {
  const f = (flag ?? "").trim();
  if (!f) return;
  const dot = f.indexOf(".");
  if (dot > 0) {
    world.states[f.slice(0, dot)] = f.slice(dot + 1);
    log(`State ${f.slice(0, dot)} = ${f.slice(dot + 1)}`);
  } else {
    world.flags.add(f);
    log(`Flag ${f}`);
  }
}

// ---- Typewriter text ---------------------------------------------------------------------------------------------

const COLORS = { c1: "red", c2: "green", c3: "blue" };
const TOKEN = /\[(c[123])\]|\[c\]|\[\$([A-Za-z_]+)(?::([^\]]*))?\]/g;

// The text as steps: characters (with their colour) and commands, revealed one at a time.
function steps(text) {
  const out = [];
  let color = null;
  let last = 0;
  const chars = (s) => { for (const ch of s) out.push({ ch, color }); };
  for (const m of text.matchAll(TOKEN)) {
    chars(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) color = COLORS[m[1]];
    else if (m[0] === "[c]") color = null;
    else out.push({ cmd: m[2], arg: m[3] });
  }
  chars(text.slice(last));
  return out;
}

// ---- Player --------------------------------------------------------------------------------------------------

export function playConversation(ctx, entry, { from = null } = {}) {
  const { data } = ctx;
  const p = data.project;
  const src = p.sourceLocale;
  let loc = ctx.locale;
  const strings = data.uiText.strings;
  const byName = new Map(data.conversations.map((c) => [c.data.name, c]));
  const nameOf = (id) => strings[id]?.[loc] || strings[id]?.[src] || id;
  const textOf = (t) => (t?.[loc] ? { text: t[loc] } : { text: t?.[src] ?? "", untranslated: loc !== src });

  const timers = new Set();
  const later = (ms) => new Promise((ok) => { const t = setTimeout(() => { timers.delete(t); ok(); }, ms); timers.add(t); });
  const sounds = new Set();
  let closed = false;
  let runId = 0;

  // stage
  const bg = h("img.pl-bg", { alt: "" });
  const portraits = h("div.pl-portraits");
  const speaker = h("div.pl-speaker");
  const line = h("div.pl-text");
  const next = h("span.pl-next", "▼");
  const box = h("div.pl-box", speaker, line, next);
  const choices = h("div.pl-choices");
  const fade = h("div.pl-fade");
  const banner = h("div.pl-banner");
  const stage = h("div.pl-stage", bg, portraits, box, choices, fade, banner);

  const logEl = h("ol.pl-log");
  const statePanel = h("div.pl-state");
  const title = h("b");
  const localeSel = h("select.input", { onchange: (e) => { loc = e.target.value; restart(); } },
    p.locales.map((l) => h("option", { value: l.code, selected: l.code === loc }, l.name)));
  const roomSel = h("select.input", { onchange: (e) => { world.location = e.target.value || null; showRoom(); } });
  const dlg = h("dialog.player",
    h("div.pl-head", title, h("span.grow"), h("label.pl-field", "Language ", localeSel), h("label.pl-field", "Room ", roomSel),
      h("button.btn.small-btn", { type: "button", onclick: () => restart() }, "↺ Restart"),
      h("button.btn.small-btn", { type: "button", onclick: () => close() }, "✕ Close")),
    h("div.pl-body", h("div.pl-left", stage, h("p.hint.small", "Click, Space or Enter: next line. Esc: close.")),
      h("div.pl-side", h("h3", "State"), statePanel, h("h3", "What happened"), logEl)));
  document.body.append(dlg);
  dlg.showModal();
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  dlg.addEventListener("close", () => close());

  function close() {
    if (closed) return;
    closed = true;
    runId++;
    timers.forEach(clearTimeout);
    sounds.forEach((a) => a.pause());
    dlg.close();
    dlg.remove();
  }

  const log = (text, cls = "") => {
    logEl.append(h(`li${cls}`, text));
    logEl.scrollTop = logEl.scrollHeight;
  };

  // ---- Room, portraits, sounds ----

  function fillRooms() {
    roomSel.replaceChildren(h("option", { value: "" }, "— none —"), ...p.locations.map((l) => h("option", { value: l.id, selected: l.id === world.location }, l.id)));
  }
  async function showRoom() {
    const l = p.locations.find((x) => x.id === world.location);
    roomSel.value = world.location ?? "";
    const url = l?.picture ? await mediaUrl(data, l.picture).catch(() => null) : null;
    bg.hidden = !url;
    if (url) bg.src = url;
  }

  const onStage = new Map();   // character → { el, expression }
  function showPortrait(cue, who, talkingSpeaker) {
    const cues = (cue ?? "").split("+").map((s) => s.trim()).filter(Boolean);
    if (!cues.length && who && !onStage.has(who)) {
      const c = p.characters.find((x) => x.id === who);
      if (c?.hasPortrait && c.defaultExpression) cues.push(`${who}.${c.defaultExpression}`);
    }
    for (const s of cues) {
      const dot = s.indexOf(".");
      const id = dot >= 0 ? s.slice(0, dot) : who;
      const expr = dot >= 0 ? s.slice(dot + 1) : s;
      const c = p.characters.find((x) => x.id === id);
      if (!c) { log(`No character ${id}`, ".bad"); continue; }
      const e = c.expressions?.find((x) => x.id === expr);
      if (!e) { log(`${id} has no expression ${expr}`, ".bad"); continue; }
      const old = onStage.get(id);
      if (old?.expression === expr) continue;
      const el = portraitPreview(ctx, layersOf(c, e), { size: "stage" });
      el.dataset.who = id;
      if (old) old.el.replaceWith(el); else portraits.append(el);
      onStage.set(id, { el, expression: expr });
    }
    for (const [id, s] of onStage) s.el.classList.toggle("dim", !!talkingSpeaker && id !== talkingSpeaker);
  }
  const setTalking = (who, on) => onStage.get(who)?.el.setTalk?.(on);

  async function play(name) {
    const path = await soundPath(data, name).catch(() => null);
    const url = path ? await mediaUrl(data, path).catch(() => null) : null;
    if (!url) return log(`♪ ${name} (no sound file)`, ".dim");
    const a = new Audio(url);
    sounds.add(a);
    a.onended = () => sounds.delete(a);
    a.play().catch(() => {});
    log(`♪ ${name}`, ".dim");
  }

  // ---- Signals ----

  let chainTo = null;
  let untranslatedCount = 0;
  async function signal(raw, run) {
    for (const s of (raw ?? "").split("%").map((x) => x.trim()).filter(Boolean)) {
      const [name, ...args] = s.split("_");
      if ((name === "Go" || name === "GoBlack") && args[0]) {
        log(`→ ${args[0]}`);
        if (name === "GoBlack") await black(true, run);
        world.location = args[0];
        await showRoom();
        if (name === "GoBlack") await black(false, run);
      } else if (name === "Next" && args[0]) {
        chainTo = args[0];
        log(`Next: ${args[0]}${args[1] ? ` after ${args[1]} s` : ""}`);
      } else if (name === "BlackOut") {
        log("Screen to black");
        await black(true, run);
      } else if (name === "BlackIn") {
        log("Screen from black");
        await black(false, run);
      } else {
        const game = p.miniGames.find((g) => g.startSignal === name);
        log(game ? `🎮 Starts mini game ${game.id}` : `Signal ${s}`, ".signal");
      }
    }
  }
  async function black(on, run) {
    fade.classList.toggle("on", on);
    await later(400);
    if (run !== runId) throw "stop";
  }

  // ---- Input ----

  let advance = null;   // resolves the wait for the player
  const press = () => { const a = advance; advance = null; a?.(); };
  stage.addEventListener("click", (e) => { if (!e.target.closest(".pl-choices")) press(); });
  dlg.addEventListener("keydown", (e) => {
    if ((e.key === " " || e.key === "Enter") && !e.target.closest("select, input, button")) { e.preventDefault(); press(); }
  });
  const waitPress = () => new Promise((ok) => (advance = ok));

  // ---- Lines ----

  async function say(holder, run) {
    const who = holder.speaker || "";
    showPortrait(holder.portrait, who, who);
    if (holder.sfx) play(holder.sfx);
    applyFlag(holder.flag, log);
    speaker.textContent = who ? nameOf(who) : "";
    speaker.hidden = !who;
    box.hidden = false;
    next.hidden = true;
    const { text, untranslated } = holder.variable != null ? { text: `⟨${holder.variable}⟩` } : textOf(holder.text);
    line.replaceChildren();
    line.classList.toggle("untranslated", !!untranslated);
    const spaced = /[a-zA-Z]/.test(text);   // per-character delay: slower for CJK, like the game's EN/CJK speeds
    const delay = spaced ? 22 : 45;
    let skip = false;
    advance = () => (skip = true);
    setTalking(who, true);
    let parent = line;
    let color;
    for (const s of steps(text)) {
      if (run !== runId) throw "stop";
      if (s.cmd) {
        if (s.cmd === "wait" && !skip) { setTalking(who, false); await later(Number(s.arg) * 1000 || 0); setTalking(who, true); }
        else if (s.cmd === "play") play(s.arg);
        else if (s.cmd.startsWith("show")) log(`🖼 ${s.cmd} ${s.arg ?? ""}`, ".dim");
        continue;
      }
      if (s.color !== color) {
        color = s.color;
        parent = color ? line.appendChild(h(`span.color.${color}`)) : line;
      }
      parent.append(s.ch);
      if (!skip) await later("…。！？".includes(s.ch) ? delay * 4 : delay);
    }
    setTalking(who, false);
    if (run !== runId) throw "stop";
    next.hidden = false;
    if (untranslated) untranslatedCount++;
    await waitPress();
    if (run !== runId) throw "stop";
  }

  function pick(options, run) {
    return new Promise((ok) => {
      choices.replaceChildren(...options.map((o) => {
        const { text, untranslated } = textOf(o.text);
        return h(`button.pl-choice${untranslated ? ".untranslated" : ""}`, { type: "button", onclick: () => { choices.replaceChildren(); ok(o); } }, text);
      }));
      choices.querySelector("button")?.focus();
    }).then((o) => { if (run !== runId) throw "stop"; return o; });
  }

  // ---- The tree ----

  // path: branch values from the top down. Returns "end" when the conversation ends early.
  async function runList(list, path, run, start = 0) {
    for (let i = start; i < list.length; i++) {
      const n = list[i];
      if (await runNode(n, path, run, null) === "end") return "end";
    }
  }

  async function runNode(n, path, run, resume) {
    if (n.kind === "line") {
      await say(n, run);
      if (n.signal) await signal(n.signal, run);
    } else if (n.kind === "action") {
      showPortrait(n.portrait, "", null);
      applyFlag(n.flag, log);
      if (n.sfx) play(n.sfx);
      if (n.signal) await signal(n.signal, run);
    } else if (n.kind === "choice" || n.kind === "condition") {
      const head = n.header ?? {};
      let option = resume?.option;
      if (!option) {
        if (head.text) await say(head, run);
        else showPortrait(head.portrait, head.speaker || "", null);
        if (head.sfx) play(head.sfx);
        if (head.signal) await signal(head.signal, run);
        if (n.kind === "choice") {
          option = await pick(n.options, run);
          log(`Picked “${textOf(option.text).text}”`, ".pick");
        } else {
          option = n.options.find((o) => conditionMet(o.when));
          log(option ? `Condition: ${describeCondition(option.when)} → ${option.value}` : "Condition: nothing met", ".pick");
          if (!option) return;
        }
        applyFlag(option.flag, log);
        if (option.sfx) play(option.sfx);
        if (option.signal) await signal(option.signal, run);
      }
      const inner = [...path, option.value];
      world.branch = inner.join(".");
      if (await runList(option.body ?? [], inner, run, resume?.start ?? 0) === "end") return "end";
      if (resume?.after) return resume.after();
    } else if (n.kind === "branchOn") {
      const value = (world.branch || "").split(".")[path.length];
      const c = n.cases?.find((x) => x.value === value);
      if (c && await runList(c.body ?? [], path, run) === "end") return "end";
    }
    if (n.end) return "end";
  }

  // Where a node sits: the chain of (list, index, option) from the top, to start in the middle.
  function locate(list, target, chain = []) {
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n === target) return [...chain, { list, i }];
      for (const o of n.options ?? []) { const r = locate(o.body ?? [], target, [...chain, { list, i, option: o }]); if (r) return r; }
      for (const c of n.cases ?? []) { const r = locate(c.body ?? [], target, [...chain, { list, i, cased: c }]); if (r) return r; }
    }
    return null;
  }

  // Plays from a located position: the innermost list from the node, then each enclosing list after its group.
  async function runFrom(chain, run) {
    const path = [];
    for (const step of chain) if (step.option) path.push(step.option.value);
    world.branch = path.join(".") || world.branch;
    for (let k = chain.length - 1; k >= 0; k--) {
      const step = chain[k];
      const depth = chain.slice(0, k).filter((s) => s.option).length;
      const here = path.slice(0, depth);
      const start = k === chain.length - 1 ? step.i : step.i + 1;
      if (await runList(step.list, here, run, start) === "end") return;
    }
  }

  // ---- Run ----

  let current = entry;
  async function start(conv, fromNode) {
    const run = ++runId;
    chainTo = null;
    untranslatedCount = 0;
    title.textContent = `▶ ${conv.data.name}`;
    choices.replaceChildren();
    banner.hidden = true;
    box.hidden = true;
    log(`— ${conv.data.name}${fromNode ? " (from a line)" : ""} —`, ".head");
    try {
      const chain = fromNode ? locate(conv.data.body, fromNode) : null;
      if (chain) await runFrom(chain, run);
      else await runList(conv.data.body, [], run);
    } catch (e) {
      if (e === "stop") return;
      throw e;
    }
    if (run !== runId) return;
    if (untranslatedCount) log(`${untranslatedCount} line(s) not translated into ${p.locales.find((l) => l.code === loc)?.name ?? loc} (shown in ${p.locales.find((l) => l.code === src)?.name ?? src})`, ".dim");
    world.read.add(conv.data.name);
    renderState();
    log("— end —", ".head");
    box.hidden = true;
    for (const id of onStage.keys()) setTalking(id, false);
    const target = chainTo && byName.get(chainTo);
    banner.hidden = false;
    banner.replaceChildren(...[h("p", "The conversation ended."),
      target ? h("button.btn.primary", { type: "button", onclick: () => { current = target; start(target).catch(fail); } }, `Continue: ${chainTo}`) : null,
      chainTo && !target ? h("p.bad", `No conversation ${chainTo}`) : null,
      h("button.btn", { type: "button", onclick: () => restart() }, "Play again")].filter(Boolean));
  }

  function restart() {
    runId++;
    timers.forEach(clearTimeout);
    timers.clear();
    sounds.forEach((a) => a.pause());
    advance = null;
    onStage.clear();
    portraits.replaceChildren();
    fade.classList.remove("on");
    logEl.replaceChildren();
    renderState();
    start(current, current === entry ? from : null).catch(fail);
  }

  // ---- State panel ----

  function renderState() {
    const flags = p.flags.map((f) => f.name);
    const items = p.items.map((i) => `${i.id}_Got`);
    const flagBox = (name) => h("label.pl-flag", h("input", { type: "checkbox", checked: world.flags.has(name), onchange: (e) => { if (e.target.checked) world.flags.add(name); else world.flags.delete(name); } }), name);
    statePanel.replaceChildren(
      h("details", { open: true }, h("summary", "States"), p.states.length ? p.states.map((s) => h("label.pl-flag", s.category, " ",
        h("select.input.small", { onchange: (e) => { if (e.target.value) world.states[s.category] = e.target.value; else delete world.states[s.category]; } },
          h("option", { value: "" }, "—"), s.values.map((v) => h("option", { value: v, selected: world.states[s.category] === v }, v))))) : h("p.dim", "None")),
      h("details", { open: flags.length < 20 }, h("summary", `Flags (${world.flags.size} on)`), flags.map(flagBox)),
      h("details", h("summary", "Items"), items.map(flagBox)),
      h("label.pl-flag", "Starting branch ", h("input.input.small", { value: world.branch, placeholder: "e.g. 1", size: 6, onchange: (e) => (world.branch = e.target.value.trim()) })),
      h("button.btn.small-btn", { type: "button", onclick: () => { world.flags.clear(); world.states = {}; world.read.clear(); world.branch = ""; renderState(); } }, "Clear state"));
  }

  // The room the conversation is likely played in: a story scene it opens, or a room whose hotspots or arrival start it.
  const name = entry.data.name;
  const usedIn = (l) => (l.arrivalRules ?? []).some((r) => r.conversation === name) ||
    (l.hotspots ?? []).some((hs) => hs.default === name || (hs.rules ?? []).some((r) => r.conversation === name));
  const guess = p.storyScenes.find((s) => s.opening === name || s.preface === name)?.firstLocation ?? p.locations.find(usedIn)?.id;
  if (guess) world.location = guess;
  fillRooms();
  showRoom().catch(() => {});
  restart();
}
