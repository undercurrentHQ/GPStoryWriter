// Preview player. Three ways in:
//   playConversation: one conversation, the way the game shows it, with a panel of pretend state.
//   playStory: the whole story from a story scene: opening, rooms with their hotspots and move arrows, arrival
//   rules, pick-ups, mini games (finished with a button, then their follow-ups), Next_ chains and NextStoryScene.
//   playStage: a topdown game from a stage: the map (stage-view.js), things to use, doors, areas, pick-ups, arrival rules
//   and stage directions acted out. Its conversations play the same way; a stage takes the room's part here.
// What only the game's code does (its own signals, code on click) is listed in the log, not played.
import { conversationStarts, walkPlaces } from "../places.js";
import { h, fail } from "../dom.js";
import { GP_SOURCES } from "../gp-commands.js";
import { mediaUrl, soundPath, cutInPath } from "../media.js";
import { layersOf, portraitPreview, isLoop } from "./media-ui.js";
import { describeCondition, parsePicture, PICTURE_FADE } from "../markup.js";
import { isTopdown, parseSignals } from "../project.js";
import { stageStarts, sceneAfter, storyScenesOf } from "../storyflow.js";
import { stagesOfConversation, pickUpOf } from "../markers.js";
import { stageView } from "./stage-view.js";

const CANVAS = { w: 512, h: 288 };
const LINK_KEY = "playLinkSections";

// Pretend state, kept while the page is open so several plays can follow each other.
const world = { flags: new Set(), states: {}, read: new Set(), items: new Map(), picked: new Set(), location: null, startBranch: "", scene: null, freeMove: false };
const clearWorld = () => {
  world.flags.clear(); world.states = {}; world.read.clear(); world.items.clear(); world.picked.clear();
  world.startBranch = ""; world.scene = null; world.freeMove = false;
};

// ---- Conditions ------------------------------------------------------------------------------------------------

// Dialogue syntax: flag, Category.Value, !, % all, | any, else.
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

// Story rules: { match: All | Any, requirements: [{ kind, not, value }] }.
function requirementMet(r) {
  const v = r.value ?? "";
  let yes;
  if (r.kind === "Flag") yes = world.flags.has(v);
  else if (r.kind === "State") { const d = v.indexOf("."); yes = d > 0 && world.states[v.slice(0, d)] === v.slice(d + 1); }
  else if (r.kind === "ConversationRead") yes = world.read.has(v);
  else if (r.kind === "Item") yes = (world.items.get(v) ?? 0) > 0;
  else if (r.kind === "StoryScene") yes = world.scene === v;
  else yes = false;
  return r.not ? !yes : yes;
}
function whenMet(when) {
  const list = when?.requirements ?? [];
  if (!list.length) return true;
  return when.match === "Any" ? list.some(requirementMet) : list.every(requirementMet);
}
// First rule met (a "once" rule only while its conversation is unread).
const firstRule = (rules) => (rules ?? []).find((r) => whenMet(r.when) && !(r.once && world.read.has(r.conversation)));

// ---- Typewriter text ---------------------------------------------------------------------------------------------

const COLORS = { c1: "red", c2: "green", c3: "blue" };
const TOKEN = /\[(c[123])\]|\[c\]|\[\$([A-Za-z_]+)(?::([^\]]*))?\]/g;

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

// ---- Entry points ------------------------------------------------------------------------------------------------

export function playConversation(ctx, entry, { from = null } = {}) {
  openPlayer(ctx, { entry, from });
}

export function playStory(ctx, { scene = null } = {}) {
  openPlayer(ctx, { story: true, scene });
}

// No stage: a new game (the state is cleared).
export function playStage(ctx, { stage = null } = {}) {
  openPlayer(ctx, { story: true, stage });
}

// ---- Player ------------------------------------------------------------------------------------------------------

function openPlayer(ctx, opts) {
  const { data } = ctx;
  const p = data.project;
  const src = p.sourceLocale;
  let loc = ctx.locale;
  const strings = data.uiText.strings;
  const byName = new Map(data.conversations.map((c) => [c.data.name, c]));
  const nameOf = (id) => strings[id]?.[loc] || strings[id]?.[src] || id;
  const keyText = (k) => (k?.key ? strings[k.key]?.[loc] || strings[k.key]?.[src] || "" : "");
  const textOf = (t) => (t?.[loc] ? { text: t[loc] } : { text: t?.[src] ?? "", untranslated: loc !== src });
  const localeName = (code) => p.locales.find((l) => l.code === code)?.name ?? code;
  const story = !!opts.story;
  const topdown = isTopdown(p);

  const timers = new Set();
  const later = (ms) => new Promise((ok) => { const t = setTimeout(() => { timers.delete(t); ok(); }, ms); timers.add(t); });
  const sounds = new Set();
  let ambience = null;
  let closed = false;
  let runId = 0;
  let linked = localStorage.getItem(LINK_KEY) !== "0";     // one conversation: goes on to the next section by itself
  const alive = (run) => { if (run !== runId) throw "stop"; };

  // ---- Stage ----

  const bg = h("img.pl-bg", { alt: "" });
  const map = topdown ? stageView(ctx, {
    later, whenMet, taken: (s, id) => world.picked.has(`${s}/${id}`),
    use: (o, place) => useThing(o, place).catch(fail), tell: whatItDoes,
  }) : null;
  const room = h("div.pl-room");
  const arrows = h("div.pl-arrows");
  const portraits = h("div.pl-portraits");
  const full = h("div.pl-full");       // fullscreen pictures (ShowF_, [$showf]): over the room, under the fades
  const cut = h("div.pl-cut");         // the cut-in ([$show]), in front of the text box
  const icon = h("div.pl-cut-icon");   // the small icon at the right ([$showi])
  const phoneHead = h("div.pl-phone-head");
  const phoneLog = h("div.pl-phone-log");
  const phoneNext = h("span.pl-next", { hidden: true }, "▼");
  const phone = h("div.pl-phone", { hidden: true }, phoneHead, phoneLog, phoneNext);   // phone conversations; it stays up until HidePhoneChat
  const speaker = h("div.pl-speaker");
  const line = h("div.pl-text");
  const next = h("span.pl-next", "▼");
  const box = h("div.pl-box", speaker, line, next);
  const choices = h("div.pl-choices");
  const fullText = h("div.pl-fulltext");
  const fade = h("div.pl-fade");       // the game's fade behind the dialogue: the text box and portraits stay readable on it
  const over = h("div.pl-fade.pl-over");     // the one over everything, between story scenes
  const flash = h("div.pl-fade.pl-over");
  const banner = h("div.pl-banner");
  const ffButton = h("button.pl-ff", { type: "button", hidden: true, title: "Fast-forward (F): until a choice or the conversation's end", "aria-pressed": "false",
    onmousedown: (e) => e.preventDefault(), onclick: () => toggleFast() }, "▶▶");     // the keyboard stays where it was
  const stage = h("div.pl-stage", bg, map?.el ?? null, room, arrows, full, fade, portraits, phone, box, cut, icon, choices, fullText, ffButton, over, flash, banner);

  const logEl = h("ol.pl-log");
  const statePanel = h("div.pl-state");
  const title = h("b");
  const localeSel = h("select.input", { onchange: (e) => { loc = e.target.value; restart(); } },
    p.locales.map((l) => h("option", { value: l.code, selected: l.code === loc }, l.name)));
  const roomSel = h("select.input", { title: story ? `Jump to a ${topdown ? "stage" : "room"} (no arrival rules)` : `The ${topdown ? "stage" : "room"} behind the conversation`,
    onchange: async (e) => { if (topdown) world.scene = e.target.value || null; world.location = e.target.value || null; await showRoom(); if (story && idle) freeMoveOrStuck(runId); } });
  const sceneSel = story && !topdown ? h("select.input", { title: "Start this story scene (keeps the state)", onchange: (e) => startScene(e.target.value) },
    p.storyScenes.map((s) => h("option", { value: s.id }, s.id))) : null;
  const dlg = h("dialog.player",
    h("div.pl-head", title, h("span.grow"),
      sceneSel ? h("label.pl-field", "Story scene ", sceneSel) : null,
      topdown ? h("label.pl-field", h("input", { type: "checkbox", onchange: (e) => map.setWhole(e.target.checked) }), " Whole map") : null,
      topdown && story ? h("label.pl-field", { title: "The names of the things to use, on the map" }, h("input", { type: "checkbox", checked: true, onchange: (e) => map.setNamed(e.target.checked) }), " Names") : null,
      story ? null : h("label.pl-field", { title: "Go straight on to the conversation or story scene this one leads to. Off: ask first." },
        h("input", { type: "checkbox", checked: linked, onchange: (e) => { linked = e.target.checked; localStorage.setItem(LINK_KEY, linked ? "1" : "0"); if (linked) goOnNow?.(); } }), " Link sections"),
      h("label.pl-field", topdown ? "Stage " : "Room ", roomSel), h("label.pl-field", "Language ", localeSel),
      h("button.btn.small-btn", { type: "button", title: story ? "Clear the state and start again" : "Play again", onclick: () => restart(true) }, "↺ Restart"),
      h("button.btn.small-btn", { type: "button", onclick: () => close() }, "✕ Close")),
    h("div.pl-body", h("div.pl-left", stage, h("p.hint.small", story && topdown
      ? "Click, Space or Enter: next line. F: fast-forward. Between conversations, walk with the arrow keys or WASD and use what is in front of you with Enter, Space or E, or click things and the ground. Esc: close."
      : story ? "Click, Space or Enter: next line. F: fast-forward. In free move, click things in the room and the arrows at the edges. Esc: close."
      : "Click, Space or Enter: next line. F: fast-forward. Esc: close.")),
      h("div.pl-side", h("h3", "State"), statePanel, h("h3", "What happened"), logEl)));
  document.body.append(dlg);
  dlg.showModal();
  if (topdown) { stage.tabIndex = -1; stage.focus(); }
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  dlg.addEventListener("close", () => close());

  function stopAll() {
    runId++;
    timers.forEach(clearTimeout);
    timers.clear();
    for (const s of sounds) { s.stopped = true; s.audio?.pause(); }
    sounds.clear();
    advance = null;
    setTalk(false);
    fadeNumber++;
    shield = fading = goOnNow = null;
  }
  function close() {
    if (closed) return;
    closed = true;
    stopAll();
    ambience?.pause();
    dlg.close();
    dlg.remove();
  }

  const log = (text, cls = "") => {
    logEl.append(h(`li${cls}`, text));
    logEl.scrollTop = logEl.scrollHeight;
  };

  // ---- Flags, items ----

  function applyFlag(flag) {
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
    renderStateSoon();
  }
  // As the game does: into the player's items and the flags the pick-up asks for (a topdown one: items and the lasting flag).
  function giveItem(id, amount = 1, { inventory = true, tempFlag = false, persistentFlag = true } = {}) {
    if (inventory) world.items.set(id, (world.items.get(id) ?? 0) + amount);
    if (tempFlag) world.flags.add(`Temp_${id}_Got`);
    if (persistentFlag) world.flags.add(`${id}_Got`);
    log(`🎒 ${nameOf(id)}${amount > 1 ? ` ×${amount}` : ""}`, ".pick");
    renderStateSoon();
  }

  // ---- Room ----

  const locationOf = (id) => (topdown ? p.stages : p.locations).find((x) => x.id === id);
  function fillRooms() {
    roomSel.replaceChildren(h("option", { value: "" }, "— none —"), ...(topdown ? p.stages : p.locations).map((l) => h("option", { value: l.id, selected: l.id === world.location }, l.id)));
  }
  async function showRoom(at) {
    const l = locationOf(world.location);
    roomSel.value = world.location ?? "";
    if (topdown) map.show(l ?? null, at);
    const url = l?.picture ? await mediaUrl(data, l.picture).catch(() => null) : null;
    bg.hidden = !url;
    if (url) {
      bg.src = url;
      await bg.decode().catch(() => {});     // before a fade shows it
    }
    if (story && l?.ambience !== ambienceName) playAmbience(l?.ambience);
    drawRoom();
  }

  // Hotspots: placed in canvas units; shown as the game would (start state or rules), clickable only in free move.
  function drawRoom() {
    if (topdown) return map.draw(story && idle && world.freeMove);
    const l = locationOf(world.location);
    room.replaceChildren();
    arrows.replaceChildren();
    if (!story || !l) return;
    for (const hs of l.hotspots ?? []) {
      if (world.picked.has(`${l.id}/${hs.id}`)) continue;
      const visible = hs.visibleWhen ? whenMet(hs.visibleWhen) : !hs.hidden;
      if (!visible) continue;
      const clickable = hs.clickableWhen ? whenMet(hs.clickableWhen) : !hs.notClickable;
      const at = (hs.positions ?? []).find((r) => whenMet(r.when)) ?? hs;
      const tip = keyText(hs.tooltip) || hs.id;
      const el = h(`button.pl-hotspot${hs.picture && !hs.invisible ? "" : ".area"}${clickable && world.freeMove ? "" : ".off"}`, {
        type: "button", title: tip, tabIndex: clickable && world.freeMove ? 0 : -1,
        style: { left: `${(at.x / CANVAS.w) * 100}%`, top: `${(at.y / CANVAS.h) * 100}%`, width: `${(hs.w / CANVAS.w) * 100}%`, height: `${(hs.h / CANVAS.h) * 100}%` },
        onclick: (e) => { e.stopPropagation(); if (clickable && world.freeMove && idle) clickHotspot(l, hs).catch(fail); },
      });
      if (hs.picture && !hs.invisible) mediaUrl(data, hs.picture).then((u) => { if (u) el.append(h("img", { src: u, alt: "" })); }).catch(() => {});
      room.append(el);
    }
    if (!world.freeMove) return;
    for (const [dir, label] of [["left", "◀"], ["right", "▶"], ["up", "▲"], ["down", "▼"]]) {
      const to = l.neighbors?.[dir];
      if (to) arrows.append(h(`button.pl-arrow.${dir}`, { type: "button", title: to, onclick: (e) => { e.stopPropagation(); if (idle) moveTo(to, runId).catch(fail); } }, label));
    }
  }

  // ---- Portraits, sounds ----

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
      if (old) old.el.replaceWith(el); else portraits.append(el);
      onStage.set(id, { el, expression: expr });
    }
    for (const [id, s] of onStage) s.el.classList.toggle("dim", !!talkingSpeaker && id !== talkingSpeaker);
  }
  const setTalking = (who, on) => onStage.get(who)?.el.setTalk?.(on);
  function clearPortraits() {
    onStage.clear();
    portraits.replaceChildren();
    portraits.style.visibility = "";
  }

  // ---- Pictures ----

  // A picture by its name, faded in over what the holder shows (which is taken out once it's covered).
  function showPicture(holder, name, seconds, { pop = false, shake = false, slide = false } = {}) {
    const old = [...holder.children];
    const el = h("div.pl-picture", { style: { opacity: 0 } });
    holder.append(el);
    (async () => {
      const path = await cutInPath(data, name).catch(() => null);
      const url = path ? await mediaUrl(data, path).catch(() => null) : null;
      if (url) {
        const img = h("img", { src: url, alt: name });
        await img.decode().catch(() => {});
        if (holder === icon) img.style.width = `${(img.naturalWidth / CANVAS.w) * 100}cqw`;   // its own size, as in the game
        el.append(img);
      } else {
        el.append(h("span", `🖼 ${name}`));
        log(`🖼 ${name} (no picture yet)`, ".bad");
      }
      if (!el.isConnected || el.dataset.gone) return;
      el.style.opacity = 1;
      const ms = seconds * 1000;
      const shown = el.animate(slide ? [{ transform: "translateX(200%)" }, { transform: "none" }] : [{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: "ease-out" });
      if (pop) el.animate([{ transform: "scale(0.6)" }, { transform: "scale(1)" }], { duration: 350, easing: "cubic-bezier(0.34, 1.56, 0.64, 1)" });
      if (shake) el.animate([0, 3, -3, 2.4, -2, 1.4, -1, 0.5, 0].map((x, i) => ({ transform: `translate(${x}%, ${i % 2 ? -x / 2 : x / 2}%)` })), { duration: 500 });
      shown.finished.catch(() => {}).then(() => old.forEach((o) => o.remove()));
    })();
  }
  function hidePicture(holder, seconds = 0.5, delay = 0) {
    for (const el of holder.children) {
      if (el.dataset.gone) continue;
      el.dataset.gone = "1";
      el.animate([{ opacity: el.style.opacity }, { opacity: 0 }], { duration: seconds * 1000, delay: delay * 1000, fill: "both" })
        .finished.catch(() => {}).then(() => el.remove());
    }
  }
  function clearPictures() {
    for (const holder of [full, cut, icon]) holder.replaceChildren();
    clearPhone();
  }
  // [$show:…], [$showf:…], [$showi:…]
  function pictureCommand(cmd, arg) {
    const pic = parsePicture(arg);
    if (!pic.name) return;
    log(`🖼 ${pic.name}${cmd === "showf" ? " (fullscreen)" : cmd === "showi" ? " (icon)" : ""}`, ".dim");
    if (cmd === "showf") showPicture(full, pic.name, pic.fade ?? PICTURE_FADE.showf, { shake: pic.shake });
    else if (cmd === "showi") showPicture(icon, pic.name, 0.5, { slide: true });
    else showPicture(cut, pic.name, pic.fade ?? PICTURE_FADE.show, { pop: pic.pop });
  }

  // ---- The phone ----

  // As in the game (PhoneChatPanel): the others type for a while, the player's messages wait for a press, and the next
  // one comes by itself. A press skips a wait here, which the game doesn't do.
  let onPhone = false;     // the running conversation is a phone chat
  let phoneMove = 0;       // the newest sliding in or out
  const me = ["You", "Player"].find((id) => p.characters.some((c) => c.id === id)) ?? null;
  let phoneHeader = null;
  const isMine = (who) => !!who && (me ? who === me : who !== phoneHeader);
  function clearPhone() {
    phoneMove++;
    phone.getAnimations().forEach((a) => a.cancel());
    phone.hidden = phoneNext.hidden = true;
    phoneLog.replaceChildren();
  }
  const slide = (from, to, ms) => phone.animate([{ transform: `translateY(${from})` }, { transform: `translateY(${to})` }], { duration: ms, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" });
  async function openPhone(chat, run) {
    phoneMove++;
    phoneHeader = chat.chatHeaderKey?.key ?? null;
    phoneHead.textContent = keyText(chat.chatHeaderKey) || phoneHeader || "";
    phone.dataset.place = chat.position ?? "Left";
    const wasOpen = !phone.hidden;
    phone.hidden = false;
    slide(wasOpen ? "0" : "105%", "0", 1000);
    await later(1000);
    alive(run);
  }
  async function hidePhone() {
    const mine = ++phoneMove;
    await later(1000);
    if (mine !== phoneMove || phone.hidden) return;
    slide("0", "105%", 500);
    await later(500);
    if (mine === phoneMove) clearPhone();
  }
  // A bubble for a message, and what puts text in it.
  function bubble(who) {
    const c = p.characters.find((x) => x.id === who);
    const icon = h("span.pl-chat-icon", c ? (nameOf(who) || who).slice(0, 1) : "");
    if (c?.hasChatIcon && c.chatIcon) mediaUrl(data, c.chatIcon).then((u) => { if (u) icon.replaceChildren(h("img", { src: u, alt: "" })); }).catch(() => {});
    const words = h("div.pl-msg-text");
    phoneLog.append(h(`div.pl-msg${isMine(who) ? ".mine" : ""}`, { title: who ? nameOf(who) : "" }, icon, words));
    return (parts, cls = "") => {
      words.className = `pl-msg-text${cls}`;
      words.replaceChildren(...parts);
      phoneLog.scrollTop = phoneLog.scrollHeight;
    };
  }
  const messageOf = (holder) => (holder.variable != null ? { text: `⟨${holder.variable}⟩` } : textOf(holder.text));
  const inked = (list) => list.filter((s) => !s.cmd).map((s) => (s.color ? h(`span.color.${s.color}`, s.ch) : s.ch));
  const dots = () => [h("span.pl-typing", h("i"), h("i"), h("i"))];
  async function hold(ms, run) {
    await Promise.race([later(fast ? ms / FAST : ms), waitPress()]);
    advance = null;
    alive(run);
  }
  async function message(holder, run) {
    if (holder.sfx) play(holder.sfx);
    applyFlag(holder.flag);
    const { text, untranslated } = messageOf(holder);
    const parts = steps(text);
    let wait = 0;
    for (const s of parts) {
      if (s.cmd === "wait") wait += Number(s.arg) || 0;
      else if (s.cmd === "play") play(s.arg);
      else if (s.cmd?.startsWith("show")) pictureCommand(s.cmd, s.arg);
    }
    if (wait) await hold(wait * 1000, run);
    const letters = parts.filter((s) => s.ch?.trim()).length;
    if (!parts.some((s) => s.ch)) return;
    const who = holder.speaker || "";
    const write = bubble(who);
    write(dots());
    if (isMine(who) && fast) {
      // at once, as in the game
    } else if (isMine(who)) {
      phoneNext.hidden = false;
      await waitPress();
      phoneNext.hidden = true;
      alive(run);
    } else {
      const seconds = (0.3 + letters * (/[a-zA-Z]/.test(text) ? 0.04 : 0.12)) * (0.7 + Math.random() * 0.6);
      await hold(Math.min(3, Math.max(0.3, seconds)) * 1000, run);
    }
    write(inked(parts), untranslated ? " untranslated" : "");
    if (untranslated) untranslatedCount++;
    await hold(2000 + Math.random() * 1000, run);
  }
  // Played from a line in the middle: the messages before it are already there.
  function fillPhone(chain) {
    const add = (nodes) => { for (const n of nodes) if (n.kind === "line") { const parts = inked(steps(messageOf(n).text)); if (parts.length) bubble(n.speaker || "")(parts); } };
    for (const { list, i } of chain) add(list.slice(0, i));
  }

  async function soundUrl(name) {
    const path = await soundPath(data, name).catch(() => null);
    return path ? mediaUrl(data, path).catch(() => null) : null;
  }
  async function play(name) {
    const loop = isLoop(name);
    if (loop) stopSound(name);     // the game starts the same sound again
    const s = { name, audio: null, stopped: false };
    sounds.add(s);
    const url = await soundUrl(name);
    if (!url) { sounds.delete(s); return log(`♪ ${name} (no sound file)`, ".dim"); }
    if (s.stopped) return;
    const a = s.audio = new Audio(url);
    a.loop = loop;
    a.onended = () => sounds.delete(s);
    a.play().catch(() => {});
    log(`♪ ${name}${loop ? " (loops until it is stopped)" : ""}`, ".dim");
  }
  function stopSound(name, seconds = 0) {
    let found = false;
    for (const s of [...sounds]) {
      if (s.name !== name) continue;
      found = s.stopped = true;
      sounds.delete(s);
      const a = s.audio;
      if (!a) continue;
      const step = seconds > 0 ? 0.05 / seconds : 1;
      const timer = setInterval(() => {
        a.volume = Math.max(0, a.volume - step);
        if (a.volume <= 0 || closed) { a.pause(); clearInterval(timer); }
      }, 50);
    }
    return found;
  }
  let ambienceName = null;
  async function playAmbience(name) {
    ambience?.pause();
    ambience = null;
    ambienceName = name ?? null;
    if (!name) return;
    const url = await soundUrl(name);
    if (!url || ambienceName !== name || closed) return;
    ambience = new Audio(url);
    ambience.loop = true;
    ambience.volume = 0.5;
    ambience.play().catch(() => {});
  }

  // ---- Screen ----

  // The fades work as the game's ScreenFader does: they run beside the text, a new one stops the one before it (also what
  // that one still had to do), a fade in clears whichever colour shows, and going to another room is a fade of its own.
  const IN_SINE = "cubic-bezier(0.47, 0, 0.745, 0.715)", OUT_SINE = "cubic-bezier(0.39, 0.575, 0.565, 1)";
  let fadeNumber = 0;     // the running fade's; changes when another one starts
  let fading = null;      // the last fade, until it's done
  let goingTo = null;     // "black" or "white", while a fade there that stays hasn't covered the room yet
  let shield = null;      // set while the room changes: clicks do nothing
  function setFade(el, { opacity, color }, seconds = 0, ease = "linear") {
    const now = getComputedStyle(el);
    // from where it is now, also in the middle of another fade
    Object.assign(el.style, { transition: "none", opacity: now.opacity, backgroundColor: now.backgroundColor });
    if (color && Number(now.opacity) <= 0.01) el.style.backgroundColor = color;
    void el.offsetWidth;
    if (seconds > 0) el.style.transition = `opacity ${seconds}s ${ease}, background-color ${seconds}s ${ease}`;
    el.style.opacity = opacity;
    if (color) el.style.backgroundColor = color;
  }
  function track(done) {
    fading = done;
    done.then(() => { if (fading === done) fading = null; }, () => {});
    return done;
  }
  // To black (or white), onBlack once it covers the room, then back after `hold` seconds, or not (stay).
  function fadeOut(seconds, { hold = 0, white = false, stay = false, onBlack = null } = {}) {
    const mine = ++fadeNumber;
    const now = getComputedStyle(fade);
    const covered = Number(now.opacity) === 1 && now.backgroundColor === (white ? "rgb(255, 255, 255)" : "rgb(0, 0, 0)");
    setFade(fade, { opacity: 1, color: white ? "#fff" : "#000" }, seconds, IN_SINE);
    goingTo = stay && !covered && seconds > 0 ? (white ? "white" : "black") : null;
    return track((async () => {
      if (!covered) await later(seconds * 1000);     // already that colour: at once, as in the game
      if (mine !== fadeNumber) return;
      goingTo = null;
      setFade(fade, { opacity: 1 });
      await onBlack?.();
      if (mine !== fadeNumber) return;
      await later(hold * 1000);
      if (stay || mine !== fadeNumber) return;
      setFade(fade, { opacity: 0 }, seconds, OUT_SINE);
      await later(seconds * 1000);
    })());
  }
  function fadeIn(seconds, delay = 0) {
    const mine = ++fadeNumber;
    setFade(fade, { opacity: getComputedStyle(fade).opacity });     // a running fade out stops where it is
    return track((async () => {
      if (delay) await later(delay * 1000);
      if (mine !== fadeNumber) return;
      setFade(fade, { opacity: 0 }, seconds, OUT_SINE);
      await later(seconds * 1000);
    })());
  }
  // The signal BlackIn_ / WhiteIn_: says so when it comes before the screen got there (a player who clicks on early).
  function fadeInSignal(name, seconds) {
    if (goingTo) log(`${name}_ comes before the screen is ${goingTo}, so it never gets there, in the game too. Put a Wait_ as long as the fade on the line that starts it: a Wait_ beside ${name}_ only holds the text back.`, ".bad");
    goingTo = null;
    fadeIn(seconds);
  }
  function setCover(on, white = false) {
    fadeNumber++;
    goingTo = null;
    fading = null;
    setFade(fade, { opacity: 0 });
    setFade(fade, { opacity: on ? 1 : 0, color: white ? "#fff" : "#000" });
  }
  // Until no fade runs, whichever was the last.
  async function faded(run) {
    while (fading) await fading;
    alive(run);
  }
  async function black(on, run, seconds) {
    await (on ? fadeOut(seconds, { stay: true }) : fadeIn(seconds));
    alive(run);
  }
  // To another room under black. Clicks wait until it's done.
  function changeRoom(id, { hold = 0.6, stay = false } = {}) {
    let arrived = false;
    const done = fadeOut(0.4, { hold, stay, onBlack: () => { arrived = true; world.location = id; return showRoom(); } });
    const mine = shield = done.then(() => {
      if (shield === mine) shield = null;
      if (!arrived) log(`Another fade stops the way to ${id} before the screen is black, so the game never gets there. Put a Wait_ or a line between them.`, ".bad");
    });
    return mine;
  }
  async function doFlash(white) {
    setFade(flash, { opacity: 0 });
    setFade(flash, { opacity: 1, color: white ? "#fff" : "#000" }, 0.1, OUT_SINE);
    await later(100);
    setFade(flash, { opacity: 0 }, 0.05, IN_SINE);
  }

  // A story scene's opening text, as the game's UI_CenterTypewriterText shows it: a strip across the middle opens, the text
  // types out, stays and fades, and the story goes on by itself. A press goes on at once, which the game doesn't do.
  async function showFullText(text, run) {
    const letters = [...text].map((ch) => h("span", { style: "visibility: hidden" }, ch));   // laid out in full, as in the game
    fullText.getAnimations().forEach((a) => a.cancel());   // the last one's fade
    fullText.replaceChildren(h("div", ...letters));
    fullText.hidden = false;
    let pressed = false;
    const skip = waitPress().then(() => { pressed = true; });
    const wait = async (ms) => { if (!pressed) await Promise.race([later(ms), skip]); alive(run); };
    await wait(1000);
    for (let i = 0; i < letters.length && !pressed; i++) {
      letters[i].style.visibility = "";
      const ch = letters[i].textContent;
      const another = /\p{P}/u.test(ch) && /\p{P}/u.test(letters[i + 1]?.textContent ?? "");   // only the last of several waits long
      await wait(!another && ";:)-，、,!?.。".includes(ch) ? 1000 : 125);
    }
    await wait(2000);
    if (!pressed) fullText.animate({ opacity: [1, 0] }, { duration: 500, easing: "cubic-bezier(0, 0.55, 0.45, 1)", fill: "forwards" });
    await wait(500);
    fullText.hidden = true;
    await wait(1000);
    advance = null;
  }

  // ---- Signals ----

  // What the running conversation asked for when it ends.
  let pending = {};
  // They all start at once, and nothing waits for a fade to end; only Wait_ holds the text back.
  async function signal(raw, run) {
    let wait = 0;
    let pictures = null;
    for (const s of (raw ?? "").split("%").map((x) => x.trim()).filter(Boolean)) {
      const [name, ...args] = s.split("_");
      const number = (i, d) => (args[i] && Number(args[i]) >= 0 ? Number(args[i]) : d);   // 0 counts
      const seconds = (i, d) => (Number(args[i]) > 0 ? Number(args[i]) : d);
      if ((name === "Go" || name === "GoBlack" || name === "GoBlackFor") && args[0]) {
        log(`→ ${args[0]}`);
        pending.moved = true;
        changeRoom(args[0], name === "GoBlack" ? { stay: true } : name === "GoBlackFor" ? { hold: number(1, 1) } : {});
      } else if (topdown && name === "GoStage" && args[0]) {
        await goStage(args[0], run, { startPoint: args.slice(1).join("_") || null });
        pending.moved = true;
      } else if (topdown && name === "WaitDone") {
        if (map.isBusy()) { box.hidden = true; log("Waits until they're done", ".dim"); }
        while (map.isBusy()) { await later(50); alive(run); }
      } else if (topdown && ["Emote", "Walk", "Act", "CamTo", "Follow", "StopFollow"].includes(name) && args[0]) {
        const missing = [args[0], ...(name === "Walk" ? [args[1]] : [])].find((id) => !map.at(id));
        if (missing) log(`${s}: ${missing} isn't on ${world.location ?? "this stage"}`, ".bad");
        else if (name === "Emote") { log(`${args[0]}: ${args[1]}`, ".dim"); map.emote(args[0], args[1]).catch(() => {}); }
        else if (name === "Follow") { log(`${args[0]} follows the player`, ".dim"); map.follow(args[0]); }
        else if (name === "StopFollow") { log(`${args[0]} stops following`, ".dim"); map.stopFollow(args[0]); }
        else if (name === "Act") map.act(args[0], args[1]) ? log(args[1] === "Idle" ? `${args[0]} stands normally` : `${args[0]}: ${args[1]}`, ".dim") : log(`${s}: ${args[0]} has no pictures for ${args[1]}`, ".bad");
        else if (name === "Walk") { log(`${args[0]} walks to ${args[1]}`, ".dim"); const to = map.at(args[1]); map.walk(args[0], to.x, to.y); }
        else { log(`Camera to ${args[0]}`, ".dim"); map.camTo(args[0], seconds(1, 0)); }
      } else if (topdown && name === "CamBack") {
        log("Camera back", ".dim");
        map.camBack(seconds(0, 0));
      } else if (name === "Next" && args[0]) {
        pending.next = args[0];
        pending.nextAt = performance.now() + number(1, 0) * 1000;
        log(`Next: ${args[0]}${args[1] ? ` after ${args[1]} s` : ""}`);
      } else if (name === "BlackOut") {
        log("Screen to black and back");
        fadeOut(0.4, { hold: number(0, 1) });
      } else if (name === "BlackOutStay") {
        log("Screen to black");
        fadeOut(number(0, 1), { stay: true });
      } else if (name === "BlackIn") {
        log("Screen from black");
        fadeInSignal(name, number(0, 1));
      } else if (name === "WhiteOut") {
        log("Screen to white and back");
        fadeOut(0.4, { hold: number(0, 1), white: true });
      } else if (name === "WhiteOutStay") {
        log("Screen to white");
        fadeOut(number(0, 1), { stay: true, white: true });
      } else if (name === "WhiteIn") {
        log("Screen from white");
        fadeInSignal(name, number(0, 1));
      } else if (name === "WhiteFlash" || name === "BlackFlash") {
        log(name === "WhiteFlash" ? "White flash" : "Black flash", ".dim");
        doFlash(name === "WhiteFlash");
      } else if (name === "ShowF" && args[0]) {
        const names = args[0].split("&").filter(Boolean);
        log(`🖼 ${names.join(", ")} (fullscreen)`, ".dim");
        const time = number(1, 1);
        if (names.length === 1) showPicture(full, names[0], time);
        else pictures = (async () => {     // one after another; the story waits
          for (const one of names) {
            showPicture(full, one, 0.3);
            await later((0.3 + time) * 1000);
          }
        })();
      } else if (name === "HideF") {
        log("Hides the fullscreen picture", ".dim");
        hidePicture(full, number(0, 1), number(1, 0));
      } else if (name === "HideImage") {
        hidePicture(cut);
      } else if (name === "HidePhoneChat") {
        if (!phone.hidden) log("Puts the phone away", ".dim");
        hidePhone();
      } else if (name === "HideIcon") {
        hidePicture(icon);
      } else if (name === "ClearPortraits") {
        clearPortraits();
      } else if (name === "StopSound" && args.length > 1) {
        const [sound, fade] = parseSignals(s, data.signals)[0].args;
        log(stopSound(sound, Number(fade) || 0) ? `♪ ${sound} stops` : `StopSound: ${sound} isn't playing`, ".dim");
      } else if (name === "Wait") {
        wait = number(0, 0);
      } else if (name === "FreeMove" || name === "Mission") {
        pending.freeMove = true;
        const mission = name === "Mission" ? strings[`mission${args.join("")}`.toLowerCase()] : null;
        log(name === "Mission" ? `Mission ${args[0] ?? ""}${mission ? `: ${mission[loc] || mission[src] || ""}` : ""}${topdown ? "" : ", free move"}` : "Free move after this conversation", ".dim");
      } else if (name === "GoStoryScene" && args[0]) {
        pending.goScene = args.join("_");
        log(`Story scene ${pending.goScene} after this conversation`, ".signal");
      } else if (name === "NextStoryScene") {
        pending.nextScene = true;
        log("Next story scene after this conversation", ".signal");
      } else {
        const game = p.miniGames.find((g) => g.startSignal === name);
        if (game) {
          pending.miniGame = game;
          log(`🎮 Starts mini game ${game.id}`, ".signal");
        } else {
          const known = p.signals.find((x) => x.name === name);
          log(`Signal ${s}${known && !GP_SOURCES.includes(known.source) ? " (the game's code)" : ""}`, ".signal");
        }
      }
    }
    if (wait) {
      box.hidden = true;
      portraits.style.visibility = "hidden";
      await later(wait * 1000 / (fast ? FAST : 1));
      portraits.style.visibility = "";
    }
    await pictures;
    alive(run);
  }

  // ---- Input ----

  let advance = null;
  const press = () => { if (shield) return; const a = advance; advance = null; a?.(); };
  stage.addEventListener("click", (e) => { if (!e.target.closest(".pl-choices, .pl-banner, .pl-hotspot, .pl-arrow, .pl-thing, .pl-ff")) press(); });
  dlg.addEventListener("keyup", (e) => map?.key(e));
  dlg.addEventListener("keydown", (e) => {
    const own = e.target.closest("select, .pl-head, .pl-side, .pl-banner") || (e.target.closest("button") && !e.code.startsWith("Arrow") && !/^Key[WASD]$/.test(e.code));
    if (story && idle && !own && map?.key(e)) { e.preventDefault(); return; }
    if (e.code === "KeyF" && talking && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest("select, input, textarea")) { e.preventDefault(); toggleFast(); return; }
    if ((e.key === " " || e.key === "Enter") && !e.target.closest("select, input, button")) { e.preventDefault(); press(); }
  });
  const waitPress = () => new Promise((ok) => (advance = ok));

  // ---- Fast-forward ----

  // As the game's DialogueUI does it: lines show at once and go on by themselves, Wait_ and phone chats run 4 times as
  // fast, fades and room changes keep their time. It ends at a choice and with the conversation. The game also stops at
  // a line the player has never read; here it doesn't, as in the game's Debug Mode.
  const FAST = 4;
  let fast = false;
  let talking = false;     // a conversation is running
  function setFast(on) {
    fast = on;
    ffButton.classList.toggle("on", on);
    ffButton.setAttribute("aria-pressed", String(on));
  }
  function setTalk(on) {
    talking = on;
    ffButton.hidden = !on;
    setFast(false);
  }
  function toggleFast() {
    if (fast) return setFast(false);
    if (!talking || shield || choices.childElementCount) return;
    setFast(true);
    press();     // what waits now
  }

  // ---- Lines ----

  let untranslatedCount = 0;
  let branch = "";   // the running conversation's branch path
  async function say(holder, run) {
    if (onPhone) return message(holder, run);
    const who = holder.speaker || "";
    showPortrait(holder.portrait, who, who);
    if (holder.sfx) play(holder.sfx);
    applyFlag(holder.flag);
    speaker.textContent = who ? nameOf(who) : "";
    speaker.hidden = !who;
    box.hidden = false;
    next.hidden = true;
    const { text, untranslated } = holder.variable != null ? { text: `⟨${holder.variable}⟩` } : textOf(holder.text);
    line.replaceChildren();
    line.classList.toggle("untranslated", !!untranslated);
    const delay = /[a-zA-Z]/.test(text) ? 22 : 45;   // slower for CJK, like the game's speeds
    let skip = fast;
    let cutWait = null;
    const finish = () => { skip = true; cutWait?.(); };     // a press shows the rest at once, also in a pause
    advance = finish;
    setTalking(who, true);
    let parent = line;
    let color;
    for (const s of steps(text)) {
      alive(run);
      if (s.cmd) {
        if (s.cmd === "wait" && !skip) { setTalking(who, false); await Promise.race([later(Number(s.arg) * 1000 || 0), new Promise((ok) => (cutWait = ok))]); setTalking(who, true); }
        else if (s.cmd === "play") play(s.arg);
        else if (s.cmd.startsWith("show")) pictureCommand(s.cmd, s.arg);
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
    alive(run);
    next.hidden = false;
    if (untranslated) untranslatedCount++;
    if (fast) await later(30);
    else await waitPress();
    alive(run);
  }

  function pick(options, run) {
    box.hidden = true;
    return new Promise((ok) => {
      choices.replaceChildren(...options.map((o) => {
        const { text, untranslated } = textOf(o.text);
        return h(`button.pl-choice${untranslated ? ".untranslated" : ""}`, { type: "button", onclick: () => { choices.replaceChildren(); ok(o); } }, text);
      }));
      choices.querySelector("button")?.focus();
    }).then((o) => { alive(run); return o; });
  }

  // ---- The tree ----

  // path: branch values from the top down. Returns "end" when the conversation ends early.
  async function runList(list, path, run, start = 0) {
    for (let i = start; i < list.length; i++) {
      if (shield) { await shield; alive(run); }     // a room change goes first
      if (await runNode(list[i], path, run) === "end") return "end";
    }
  }

  async function runNode(n, path, run) {
    if (n.kind === "line") {
      if (n.signal) await signal(n.signal, run);
      await say(n, run);
    } else if (n.kind === "action") {
      box.hidden = true;     // no text: the story goes on without the box until the next line
      if (!onPhone) showPortrait(n.portrait, "", null);
      applyFlag(n.flag);
      if (n.sfx) play(n.sfx);
      if (n.signal) await signal(n.signal, run);
    } else if (n.kind === "choice" || n.kind === "condition") {
      const head = n.header ?? {};
      if (head.signal) await signal(head.signal, run);
      if (n.kind === "choice") setFast(false);
      if (head.text) await say(head, run);
      else {
        if (!onPhone) showPortrait(head.portrait, head.speaker || "", null);
        if (head.sfx) play(head.sfx);
      }
      let option;
      if (n.kind === "choice") {
        setFast(false);     // turned on again at its text
        option = await pick(n.options, run);
        log(`Picked “${textOf(option.text).text}”`, ".pick");
      } else {
        option = n.options.find((o) => conditionMet(o.when));
        log(option ? `Condition: ${describeCondition(option.when)} → ${option.value}` : "Condition: nothing met", ".pick");
        if (!option) return;
      }
      applyFlag(option.flag);
      if (option.sfx) play(option.sfx);
      if (option.signal) await signal(option.signal, run);
      const inner = [...path, option.value];
      branch = inner.join(".");
      if (await runList(option.body ?? [], inner, run) === "end") return "end";
    } else if (n.kind === "branchOn") {
      const value = (branch || "").split(".")[path.length];
      const c = n.cases?.find((x) => x.value === value);
      if (c && await runList(c.body ?? [], path, run) === "end") return "end";
    }
    if (n.end) return "end";
  }

  function locate(list, target, chain = []) {
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n === target) return [...chain, { list, i }];
      for (const o of n.options ?? []) { const r = locate(o.body ?? [], target, [...chain, { list, i, option: o }]); if (r) return r; }
      for (const c of n.cases ?? []) { const r = locate(c.body ?? [], target, [...chain, { list, i }]); if (r) return r; }
    }
    return null;
  }

  // From a node in the middle: the rest of its list, then the rest of each enclosing list after its group.
  async function runFrom(chain, run) {
    const path = chain.filter((s) => s.option).map((s) => s.option.value);
    branch = path.join(".") || branch;
    for (let k = chain.length - 1; k >= 0; k--) {
      const here = path.slice(0, chain.slice(0, k).filter((s) => s.option).length);
      if (await runList(chain[k].list, here, run, k === chain.length - 1 ? chain[k].i : chain[k].i + 1) === "end") return;
    }
  }

  // Plays one conversation; returns what it asked for at its end ({ next, nextScene, miniGame, freeMove, moved }).
  async function runConversation(conv, run, fromNode = null, why = "") {
    pending = {};
    branch = story ? "" : world.startBranch;   // the game starts each conversation on no branch unless code sets one
    untranslatedCount = 0;
    choices.replaceChildren();
    box.hidden = true;
    log(`— ${conv.data.name}${fromNode ? " (from a line)" : ""}${why ? ` · ${why}` : ""} —`, ".head");
    setTalk(true);
    const chain = fromNode ? locate(conv.data.body, fromNode) : null;
    onPhone = !!conv.data.phone;
    if (onPhone) {
      phoneHeader = conv.data.phone.chatHeaderKey?.key ?? null;
      if (chain) { phoneLog.replaceChildren(); fillPhone(chain); }
      await openPhone(conv.data.phone, run);
    }
    if (chain) await runFrom(chain, run);
    else await runList(conv.data.body, [], run);
    alive(run);
    setTalk(false);
    if (untranslatedCount) log(`${untranslatedCount} line(s) not in ${localeName(loc)} (shown in ${localeName(src)})`, ".dim");
    world.read.add(conv.data.name);
    box.hidden = true;
    for (const id of onStage.keys()) setTalking(id, false);
    clearPortraits();
    // a fullscreen picture stays, for the next conversation too, and after a phone chat all of them do
    if (!onPhone) { hidePicture(cut); hidePicture(icon); }
    renderState();
    return pending;
  }

  // ---- One conversation ----

  async function conversationMode(run) {
    let conv = opts.entry;
    let fromNode = opts.from;
    title.textContent = `▶ ${conv.data.name}`;
    // the first story scene it plays in, not the one the last play ended in
    const scenesOf = topdown ? null : storyScenesOf(data);
    const sceneOf = (c) => [...(scenesOf?.get(c.data.name) ?? [])][0] ?? null;
    if (!topdown) world.scene = sceneOf(conv);
    let onBlack = false;     // the opening of a story scene that starts on black
    for (;;) {
      const before = fadeNumber;
      const asked = await runConversation(conv, run, fromNode);
      fromNode = null;
      const target = asked.next && byName.get(asked.next);
      const from = asked.nextScene && !topdown ? world.scene ?? sceneOf(conv) : null;
      const sceneId = target ? null : asked.goScene ?? (from ? sceneAfter(p, from)?.id : null);
      const scene = sceneId ? p.storyScenes.find((s) => s.id === sceneId) : null;
      if (onBlack && before === fadeNumber && !scene) fadeIn(3, 3);     // the game does it when nothing else has
      onBlack = false;
      if (linked && target) {
        await later(Math.max(0, asked.nextAt - performance.now()));
        alive(run);
      } else if (!linked || !scene) {
        await faded(run);     // the screen as the conversation leaves it
        log("— end —", ".head");
        const opening = scene && byName.get(scene.opening);
        const go = await endBanner([
          h("p", "The conversation ended."),
          asked.miniGame ? h("p.dim", `It starts the mini game ${asked.miniGame.id}.`) : null,
          target ? h("button.btn.primary", { type: "button", "data-v": "next" }, `Continue: ${asked.next}`) : null,
          scene ? h("button.btn.primary", { type: "button", "data-v": "next" }, `Continue: story scene ${scene.id}${opening ? ` (${scene.opening})` : ""}`) : null,
          asked.next && !target ? h("p.bad", `No conversation ${asked.next}`) : null,
          asked.goScene && !scene ? h("p.bad", `No story scene ${asked.goScene}`) : null,
          asked.nextScene && !scene && !target ? h("p.dim", from ? `No story scene comes after ${from}.` : "It goes to the next story scene, but nothing says which one this conversation plays in.") : null,
          h("button.btn", { type: "button", "data-v": "again" }, "Play again")], run, target || scene ? "next" : null);
        if (go !== "next") return restart();
      }
      if (target) conv = target;
      else {
        await coverForScene(run);
        onBlack = await enterScene(scene, run);
        conv = byName.get(scene.opening);
        if (!conv) {
          await endBanner([h("p", `${scene.id} has no opening conversation, so it goes on in its room.`),
            h("p.dim", "▶ Play the story plays rooms too."), h("button.btn", { type: "button", "data-v": "again" }, "Play again")], run);
          return restart();
        }
      }
      title.textContent = `▶ ${conv.data.name}`;
    }
  }

  // Shows the banner and resolves with the data-v of the button pressed (goOn: the one Link sections presses when it is
  // turned on meanwhile).
  let goOnNow = null;
  function endBanner(children, run, goOn = null) {
    banner.hidden = false;
    banner.replaceChildren(...children.filter(Boolean));
    return new Promise((ok) => {
      const done = (v) => { banner.hidden = true; banner.onclick = goOnNow = null; ok(v); };
      banner.onclick = (e) => { const v = e.target.closest("[data-v]")?.dataset.v; if (v) done(v); };
      goOnNow = goOn ? () => done(goOn) : null;
    }).then((v) => { alive(run); return v; });
  }

  // ---- The story ----

  let idle = false;   // free move, waiting for the player

  // A conversation and everything it leads to: Next_ chains, mini games and their follow-ups, a move's arrival, the
  // next story scene. Ends in free move, or in "stuck" when nothing gives the player control.
  async function storyRun(conv, run, why, freeAfter = false, onBlack = false) {
    idle = false;
    drawRoom();
    const before = fadeNumber;
    let asked = await runConversation(conv, run, null, why);
    if (freeAfter) asked.freeMove = true;
    if (onBlack && before === fadeNumber && !asked.nextScene && !asked.goScene) fadeIn(3, 3);     // the game does it when nothing else has
    for (;;) {
      if (asked.freeMove) world.freeMove = true;
      if (asked.next) {
        const target = byName.get(asked.next);
        if (!target) { log(`No conversation ${asked.next}`, ".bad"); asked = {}; continue; }
        await later(Math.max(0, asked.nextAt - performance.now()));
        alive(run);
        asked = await runConversation(target, run, null, "Next_");
        continue;
      }
      await faded(run);
      if (asked.miniGame) {
        const follow = await miniGame(asked.miniGame, run);
        if (follow) { asked = follow; continue; }
      }
      if (asked.goScene) {
        if (p.storyScenes.some((s) => s.id === asked.goScene)) return leaveFor(asked.goScene, run);
        log(`No story scene ${asked.goScene}`, ".bad");
      }
      if (asked.nextScene) return nextScene(run);
      if (asked.moved) {
        const rule = firstRule(locationOf(world.location)?.arrivalRules);
        if (rule && byName.get(rule.conversation)) { asked = await runConversation(byName.get(rule.conversation), run, null, `arrival in ${world.location}`); continue; }
      }
      return freeMoveOrStuck(run);
    }
  }

  // A mini game: the player finishes it with a button; then its follow-up for this story scene.
  async function miniGame(game, run) {
    if (game.playedAt && game.playedAt !== world.location) { await changeRoom(game.playedAt, { hold: 0.1 }); alive(run); }
    const go = await endBanner([h("p", `🎮 Mini game ${game.id}`), h("p.dim", "Played in Unity. Pretend it was finished:"),
      h("button.btn.primary", { type: "button", "data-v": "done" }, "Finish the mini game")], run);
    if (go !== "done") return null;
    log(`🎮 Finished ${game.id}`, ".pick");
    const f = (game.followUps ?? []).find((x) => !x.storyScene || x.storyScene === world.scene);
    if (!f?.conversation) return null;
    if (f.location && f.location !== world.location) { await changeRoom(f.location, { hold: 0.1 }); alive(run); }
    const target = byName.get(f.conversation);
    if (!target) { log(`No conversation ${f.conversation}`, ".bad"); return null; }
    world.freeMove = false;
    return runConversation(target, run, null, `after ${game.id}`);
  }

  function freeMoveOrStuck(run) {
    banner.hidden = true;
    renderState();
    if (world.freeMove) {
      idle = true;
      map?.camBack(0.4);
      drawRoom();
      return;
    }
    idle = false;
    drawRoom();
    endBanner([h("p", "The player has no control here: no free move, nothing playing."),
      h("p.dim", "In the game, code may take over (a mini game, a cutscene). Carry on with:"),
      h("button.btn", { type: "button", "data-v": "free" }, "Free move anyway"),
      h("button.btn", { type: "button", "data-v": "scene" }, "Next story scene")], run).then((v) => {
      if (v === "free") { world.freeMove = true; freeMoveOrStuck(run); } else nextScene(run).catch(fail);
    }, (e) => { if (e !== "stop") fail(e); });
  }

  // ---- A topdown game's stages ----

  // The player is put on a stage behind a short black. Its arrival rule plays when the caller says so.
  async function goStage(id, run, at) {
    log(`→ ${id}`);
    if (!locationOf(id)) { log(`No stage ${id}`, ".bad"); return; }
    await black(true, run, 0.25);
    world.location = world.scene = id;
    await showRoom(at);
    renderState();
    await black(false, run, 0.25);
  }

  async function arrive(run) {
    const rule = firstRule(locationOf(world.location)?.arrivalRules);
    if (rule && byName.get(rule.conversation)) return storyRun(byName.get(rule.conversation), run, `arrival in ${world.location}`);
    freeMoveOrStuck(run);
  }

  async function startStage(id) {
    const run = runId;
    idle = false;
    world.freeMove = true;     // a topdown game gives control back after every conversation
    title.textContent = `▶ ${p.game}`;
    try {
      await goStage(id, run);
      await arrive(run);
    } catch (e) { if (e !== "stop") throw e; }
  }

  // For its name on the map: what using it now does.
  function whatItDoes(o, place) {
    const pickUp = pickUpOf(o, place);
    if (place.kind === "Door") {
      if (whenMet(o?.when) && (o?.to || o?.toDoor)) return o.to ? `→ ${o.to}` : `→ door ${o.toDoor}`;
      return `closed${o?.locked ? ` · ${o.locked}` : ""}`;
    }
    const says = firstRule(o?.rules)?.conversation ?? o?.default;
    return [pickUp ? `gives ${nameOf(pickUp.item)}` : "", says ?? (pickUp ? "" : "nothing now")].filter(Boolean).join(" · ");
  }

  async function useThing(o, place) {
    const run = runId;
    idle = false;
    drawRoom();
    const s = locationOf(world.location);
    const door = place.kind === "Door";
    try {
      await later(map.approach(place.id) * 1000);
      alive(run);
      const pickUp = pickUpOf(o, place);
      log(`${door ? "Door" : place.kind === "Area" ? "Walks into" : "Uses"} ${place.id}`, ".dim");
      if (!o && !pickUp) {
        log(`Nothing is written here for ${place.id}`, ".dim");
        return freeMoveOrStuck(run);
      }
      if (o?.unity?.some((u) => u.includes("runs code"))) log(`${place.id} also runs code in the game`, ".dim");
      const open = !o?.when || whenMet(o.when);
      if (door) {
        if (open && o.toDoor) {
          await black(true, run, 0.25);
          map.arriveAt(o.toDoor);
          await black(false, run, 0.25);
          return freeMoveOrStuck(run);
        }
        if (open && o.to) {
          await goStage(o.to, run, { startPoint: o.startPoint ?? null });
          return await arrive(run);
        }
        log(`${place.id} is closed`, ".dim");
        if (o.locked && byName.get(o.locked)) return await storyRun(byName.get(o.locked), run, `${place.id} is closed`);
        return freeMoveOrStuck(run);
      }
      if (!open) {
        log(`${place.id}: its condition isn't met`, ".dim");
        return freeMoveOrStuck(run);
      }
      if (pickUp) {
        giveItem(pickUp.item, pickUp.amount || 1);
        world.picked.add(`${s.id}/${place.id}`);
        world.flags.add(`PickedUp_${s.id}_${place.id}`);
      }
      const rule = firstRule(o?.rules);
      const name = rule?.conversation ?? o?.default;
      if (name && byName.get(name)) return await storyRun(byName.get(name), run, place.kind === "Area" ? `area ${place.id}` : `use ${place.id}`);
      if (name) log(`No conversation ${name}`, ".bad");
      freeMoveOrStuck(run);
    } catch (e) { if (e !== "stop") throw e; }
  }

  async function clickHotspot(l, hs) {
    const run = runId;
    idle = false;
    log(`Click ${hs.id}`, ".dim");
    if (hs.unity?.includes("runs code when clicked")) log(`${hs.id} also runs code in the game`, ".dim");
    if (hs.sound) play(hs.sound);
    if (hs.pickUp?.item) {
      giveItem(hs.pickUp.item, hs.pickUp.amount || 1, { inventory: !!hs.pickUp.inventory, tempFlag: !!hs.pickUp.tempFlag, persistentFlag: !!hs.pickUp.persistentFlag });
      world.picked.add(`${l.id}/${hs.id}`);
    }
    const rule = firstRule(hs.rules);
    const name = rule?.conversation ?? hs.default;
    try {
      if (name && byName.get(name)) return await storyRun(byName.get(name), run, `click ${hs.id}`);
      if (hs.location) return await moveTo(hs.location, run);
      freeMoveOrStuck(run);
    } catch (e) { if (e !== "stop") throw e; }
  }

  async function moveTo(id, run) {
    idle = false;
    log(`→ ${id}`);
    const rule = firstRule(locationOf(id)?.arrivalRules);
    try {
      await changeRoom(id, { hold: 0.1 });
      alive(run);
      if (rule && byName.get(rule.conversation)) return await storyRun(byName.get(rule.conversation), run, `arrival in ${id}`);
      freeMoveOrStuck(run);
    } catch (e) { if (e !== "stop") throw e; }
  }

  async function nextScene(run) {
    const next = sceneAfter(p, world.scene);
    if (!next) {
      idle = false;
      await endBanner([h("p", "The end of the story so far."), h("button.btn", { type: "button", "data-v": "again" }, "Play again")], run);
      return restart(true);
    }
    return leaveFor(next.id, run);
  }

  // The black over everything between two story scenes (shorter than the game's, and without its transition). What the
  // scene left on the screen under it stays, as in the game.
  async function leaveFor(id, run) {
    idle = false;
    banner.hidden = true;
    await coverForScene(run);
    return startScene(id, true);
  }
  async function coverForScene(run) {
    setFade(over, { opacity: 1, color: "#000" }, 1, IN_SINE);
    await later(1400);
    alive(run);
  }

  // A story scene as LevelManager starts it: Temp_ flags cleared, the first room (under black with
  // Start on black), the opening text, the opening conversation, its mini game, then free move if the scene allows it.
  async function startScene(id, goesOn = false) {
    stopAll();
    const run = runId;
    if (!goesOn) {
      clearPictures();
      setCover(false);
      setFade(over, { opacity: 0 });
      setFade(over, { opacity: 1, color: "#000" });
    }
    const s = p.storyScenes.find((x) => x.id === id);
    if (!s) return;
    idle = false;
    banner.hidden = true;
    title.textContent = `▶ ${keyText(s.nameKey) || s.id}`;
    try {
      const onBlack = await enterScene(s, run);
      if (s.opening && byName.get(s.opening)) {
        const conv = byName.get(s.opening);
        if (s.openingMiniGame) {
          const before = fadeNumber;
          await runConversation(conv, run, null, "opening");
          if (onBlack && before === fadeNumber) fadeIn(3, 3);
          await faded(run);
          const game = p.miniGames.find((g) => g.id === s.openingMiniGame);
          const follow = game ? await miniGame(game, run) : null;
          if (follow?.freeMove) world.freeMove = true;
        } else {
          return await storyRun(conv, run, "opening", !!s.freeMoveAfterStart, onBlack);
        }
      }
      if (s.freeMoveAfterStart) world.freeMove = true;
      freeMoveOrStuck(run);
    } catch (e) {
      if (e !== "stop") fail(e);
    }
  }

  // The first room of a story scene, from under the black over everything, and its opening text. Returns whether it starts on black.
  async function enterScene(s, run) {
    clearPortraits();
    box.hidden = true;        // left in the middle of a line
    choices.replaceChildren();
    full.replaceChildren();   // a new story scene clears the picture the last one left up
    for (const f of [...world.flags]) if (f.startsWith("Temp_")) world.flags.delete(f);
    world.scene = s.id;
    world.freeMove = false;
    if (sceneSel) sceneSel.value = s.id;
    log(`══ ${keyText(s.nameKey) || s.id} ══`, ".head");
    renderState();
    world.location = s.firstLocation ?? world.location;
    const onBlack = !!s.startOnBlack && !!byName.get(s.opening);
    await showRoom();
    alive(run);
    if (onBlack) { setCover(true); setFade(over, { opacity: 0 }); }
    else { setFade(over, { opacity: 0 }, 1, OUT_SINE); await later(1000); }
    alive(run);
    const opening = keyText(s.openingTextKey);
    if (opening) await showFullText(opening, run);
    return onBlack;
  }

  // ---- Restart ----

  let startAt = null;   // one conversation: the place it starts at (src/places.js)

  function restart(clear = false) {
    stopAll();
    clearPortraits();
    clearPictures();
    setCover(false);
    for (const el of [over, flash]) setFade(el, { opacity: 0 });
    fullText.hidden = true;
    banner.hidden = true;
    logEl.replaceChildren();
    if (story) {
      if (clear) { clearWorld(); map?.forget(); }
      fillRooms();
      if (topdown) {
        if (p.stages.length) startStage((clear ? null : world.location ?? opts.stage) ?? opts.stage ?? p.stages[0].id).catch(fail);
        return;
      }
      startScene(sceneSel?.value || p.storyScenes[0]?.id);
      return;
    }
    if (startAt?.loc && world.location !== startAt.loc) {     // it may have gone on far from here
      world.location = startAt.loc;
      showRoom().catch(() => {});
    }
    renderState();
    if (startAt?.black) setCover(true, !!startAt.white);     // already on screen when it starts here
    if (startAt?.pic) showPicture(full, startAt.pic, 0);
    if (startAt?.cut) showPicture(cut, startAt.cut, 0);
    if (startAt?.icon) showPicture(icon, startAt.icon, 0);
    conversationMode(runId).catch((e) => { if (e !== "stop") fail(e); });
  }

  // ---- State panel ----

  let stateTimer = null;
  const renderStateSoon = () => { clearTimeout(stateTimer); stateTimer = setTimeout(renderState, 100); };
  function renderState() {
    const flagBox = (name) => h("label.pl-flag", h("input", { type: "checkbox", checked: world.flags.has(name),
      onchange: (e) => { if (e.target.checked) world.flags.add(name); else world.flags.delete(name); if (idle) drawRoom(); } }), name);
    const itemBox = (id) => h("label.pl-flag", h("input", { type: "checkbox", checked: (world.items.get(id) ?? 0) > 0, onchange: (e) => {
      if (e.target.checked) { world.items.set(id, 1); world.flags.add(`${id}_Got`); } else { world.items.delete(id); world.flags.delete(`${id}_Got`); }
      if (idle) drawRoom();
    } }), id);
    const flags = p.flags.map((f) => f.name);
    statePanel.replaceChildren(...[
      story ? h("p.dim", topdown ? world.location ?? "no stage" : `${world.scene ?? "—"} · ${world.location ?? "no room"}${world.freeMove ? " · free move" : ""}`) : null,
      h("details", { open: true }, h("summary", "States"), p.states.length ? p.states.map((s) => h("label.pl-flag", s.category, " ",
        h("select.input.small", { onchange: (e) => { if (e.target.value) world.states[s.category] = e.target.value; else delete world.states[s.category]; if (idle) drawRoom(); } },
          h("option", { value: "" }, "—"), s.values.map((v) => h("option", { value: v, selected: world.states[s.category] === v }, v))))) : h("p.dim", "None")),
      h("details", { open: flags.length < 20 }, h("summary", `Flags (${flags.filter((f) => world.flags.has(f)).length} on)`), flags.map(flagBox)),
      h("details", h("summary", `Items (${world.items.size})`), p.items.map((i) => itemBox(i.id))),
      h("details", h("summary", `Read (${world.read.size})`), [...world.read].sort().map((n) => h("div.dim", n))),
      story ? null : h("label.pl-flag", "Starting branch ", h("input.input.small", { value: world.startBranch, placeholder: "e.g. 1", size: 6, onchange: (e) => (world.startBranch = e.target.value.trim()) })),
      h("button.btn.small-btn", { type: "button", onclick: () => { clearWorld(); map?.forget(); renderState(); if (idle) drawRoom(); } }, "Clear state")].filter(Boolean));
  }

  // ---- Start ----

  if (story) {
    if (sceneSel && opts.scene) sceneSel.value = opts.scene;
    if (opts.stage) world.location = opts.stage;
    restart(!(opts.scene || opts.stage));
  } else {
    // The room the conversation is likely played in (src/places.js: what starts it, or the conversation chaining to it)
    let at;
    if (topdown) {
      const start = stageStarts(p).find((s) => s.name === opts.entry.data.name);
      world.location = world.scene = start?.stage ?? [...stagesOfConversation(data, opts.entry.data.name)][0] ?? world.location;
      at = { near: start?.object ?? null };
    } else {
      startAt = conversationStarts(data).get(opts.entry.data.name)?.place ?? null;
      if (opts.from) {
        const key = opts.from.kind === "line" ? opts.from.lineId : `h${opts.from.lineId}`;
        walkPlaces(data, opts.entry.data.body, startAt ?? { loc: null, pic: null, black: false }, (k, place, fresh, before) => { if (k === key) startAt = before; });
      }
      if (startAt?.loc) world.location = startAt.loc;
    }
    fillRooms();
    showRoom(at).catch(() => {});
    restart();
  }
}
