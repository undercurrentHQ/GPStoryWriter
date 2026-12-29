// The conversation editor. Every line is a card you write in directly; who speaks, portraits, signals, flags and
// sounds are picked from the game's own lists; choices and conditions are branch columns. Changes save themselves.
//
// Writing: Enter starts the next line (the other speaker), Shift+Enter breaks the line, Backspace in an empty line
// removes it, Alt+↑/↓ moves it, Ctrl+C / Ctrl+V with nothing selected copies the line / pastes it below, Ctrl+1/2/3 colors the selection red/green/blue, Ctrl+0 makes it plain,
// Ctrl+Z / Ctrl+Y undo outside a text field.
import { playConversation } from "./player.js";
import { layersOf, portraitPreview, hoverPreview, cutInImage, showCutIn, playSound, isLoop } from "./media-ui.js";
import { whatFollows, conversationArgs, stageStarts } from "../storyflow.js";
import { ownActionNames, lookOfMarker, hasAction } from "../looks.js";
import { PLAYER, markersOf, emotesOf, knowsWalkers, stagesOfConversation } from "../markers.js";
import { conversationStarts, walkPlaces } from "../places.js";
import { mediaUrl, cutInPath } from "../media.js";
import { openRoom, askGameRoom } from "./world.js";
import { reveal as revealOnPage } from "../jump.js";
import { validId } from "./content.js";
import { h, hue, branchHue, toast, fail, modal } from "../dom.js";
import { renderText, describeCondition, parsePicture, pictureParam, pictureLabel, PICTURE_FADE } from "../markup.js";
import { parseSignals, isTopdown, isOther } from "../project.js";
import { richField, plainText } from "../richtext.js";
import { dragChip, chipDrops, takesChips, holdersIn, rawSignals, cannotTake } from "./chip-drag.js";
import { pick, menu, ask, confirm, closePopover } from "../pickers.js";
import { lintIndex, lintConversation, walk } from "../lint.js";
import { sourceHash } from "../hash.js";
import { replaceInPlace } from "../session.js";
import { localePicker } from "./project.js";
import { unityProblems } from "../unity.js";
import { renameConversation, deleteConversation, showHistory } from "../conversations.js";
import { chainOf, chainIndex } from "../chains.js";
import { choicesOf, entryOfConversation, speakerPicture } from "../game-lists.js";
import { choiceItems, openEntry, picture } from "./game-lists.js";
import { convHref as hrefOf, placeOf, numberOf, sceneTitle, sectionLabel, sceneHref, nextScenes, whyStarts, storyOutline } from "../outline.js";
import { setWholeScene, splitSection, addSection } from "../sections.js";

// DialogueManager.DialoguePortraitMode (GP VN): how a portrait appears.
export const PORTRAIT_MODES = [
  ["SlideFromLeft", "Slides in from the left"],
  ["SlideFromRight", "Slides in from the right"],
  ["FadeCenterSlideToLeft", "Fades in at the center, then slides left"],
  ["FadeCenterSlideToRight", "Fades in at the center, then slides right"],
  ["CenterOne", "Fades in at the center"],
  ["CenterThree", "Three portraits: center, then left, then right"],
  ["SideOneLeft", "One portrait on the left"],
  ["SideOneRight", "One portrait on the right"],
  ["SideTwoLeft", "Two portraits; a new speaker replaces the right one"],
  ["SideTwoRight", "Two portraits; a new speaker replaces the left one"],
  ["HeadIconLeft", "A small head icon beside the dialogue box"],
];

const COLOR_KEYS = { 1: "c1", 2: "c2", 3: "c3", 0: null };

// A line or action copied to be pasted in this or another conversation (as JSON). On the clipboard it is also its text.
const ROW_TYPE = "application/x-gpsw-row";
let copiedRow = null;

// The bar for the selected text. target(): the view being written in ({ applyColor, insertCommand, insertMenu }).
export function formatBar(project, target) {
  const keep = { onmousedown: (e) => e.preventDefault() };   // keep the text selection
  const run = (fn) => { const t = target(); if (t) fn(t); else toast("Click in a line first.", "bad"); };
  const colorButton = (color, label, cls) => h(`button.fmt${cls}`, { ...keep, type: "button", title: `${label} (Ctrl+${color ? color.slice(1) : 0})`, onclick: () => run((t) => t.applyColor(color)) }, label);
  const others = (project.inlineCommands ?? []).filter((c) => c.name !== "wait");
  return h("div.format-bar",
    h("span.fmt-label", "Selected text:"),
    colorButton("c1", "Red", ".red"), colorButton("c2", "Green", ".green"), colorButton("c3", "Blue", ".blue"), colorButton(null, "Plain", ""),
    h("span.fmt-sep"),
    h("span.fmt-label", "At the cursor:"),
    h("button.fmt", { ...keep, type: "button", title: "A pause while the text types", onclick: (e) => { const at = e.currentTarget; run((t) => t.insertCommand(at, "wait")); } }, "⏸ Pause"),
    others.length ? h("button.fmt", { ...keep, type: "button", title: "Show a picture or play a sound at this point in the text", onclick: (e) => { const at = e.currentTarget; run((t) => t.insertMenu(at)); } }, "🖼 Picture / ♪ sound") : null);
}

export const KEYS_HINT = "Enter: next line (the other speaker) · Ctrl+Enter: next line, same speaker · Alt+S: who says it · Shift+Enter: new row in the text · Backspace in an empty line: remove it · Alt+↑/↓: move · Ctrl+C / Ctrl+V with nothing selected: copy / paste the line · Ctrl+1/2/3: red/green/blue · Ctrl+0: plain · Ctrl+Z: undo";

// part: this conversation is a section of a page of them (views/scene.js): { number, next (the section after it), last,
// scene (the story scene's id, or null), folded(), toggle(), active(api), activate(api), moves(), changed(typing), views() }.
export function conversationView(root, ctx, fileName, startLine = null, part = null) {
  const entry = ctx.data.conversations.find((c) => c.file.name === fileName);
  if (!entry) {
    root.append(h("p.bad", "No such conversation."));
    return;
  }
  const conv = entry.data;
  const { data, session } = ctx;
  const src = data.project.sourceLocale;
  const loc = ctx.locale;
  const translating = loc !== src;
  const localeName = (code) => data.project.locales.find((l) => l.code === code)?.name ?? code;

  const undoStack = [];
  const redoStack = [];
  const fields = new Map();          // key → rich field (key: the lineId of the line or option)
  const markEls = new Map();         // lineId → element that shows its problems
  let problems = [];
  let focusAfter = null;             // { key, at, then }
  let activeField = null;
  let typingBase = null;             // the conversation before the current typing run (for undo)
  let lintTimer = null;
  let ix = null;
  let showMap = localStorage.getItem("gpsw.map") === "1";

  // ---- Changes and undo -------------------------------------------------------------------

  const snapshot = () => JSON.stringify(conv);
  function pushUndo(state) {
    undoStack.push(state);
    if (undoStack.length > 200) undoStack.shift();
    redoStack.length = 0;
  }

  // A change to the structure (or a pick): remembered for undo, saved, drawn again.
  function edit(fn, focus) {
    pushUndo(snapshot());
    fn();
    session.changed(entry);
    part?.activate(api);
    if (focus) focusAfter = focus;
    render();
    part?.changed(false);
  }

  // Typing: one undo step per run of typing in a field.
  function typed() {
    if (typingBase) {
      pushUndo(typingBase);
      typingBase = null;
      root.querySelector(".undo-btn")?.removeAttribute("disabled");
    }
    session.changed(entry);
    part?.changed(true);
    clearTimeout(lintTimer);
    lintTimer = setTimeout(refreshLint, 500);
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    replaceInPlace(conv, JSON.parse(undoStack.pop()));
    session.changed(entry);
    render();
    part?.changed(false);
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    replaceInPlace(conv, JSON.parse(redoStack.pop()));
    session.changed(entry);
    render();
    part?.changed(false);
  }

  const onKey = (e) => {
    if (!root.isConnected) return document.removeEventListener("keydown", onKey);
    if (part && !part.active(api)) return;
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.target.closest?.(".rich, input, textarea, dialog")) return;
    const k = e.key.toLowerCase();
    if (k === "z" && !e.shiftKey) undo();
    else if (k === "y" || (k === "z" && e.shiftKey)) redo();
    else return;
    e.preventDefault();
  };
  document.addEventListener("keydown", onKey);
  const onReloaded = (e) => {
    if (!root.isConnected) return removeEventListener("gpsw:reloaded", onReloaded);
    if (e.detail === entry) render();
  };
  addEventListener("gpsw:reloaded", onReloaded);
  const onUnity = () => (root.isConnected ? refreshLint() : removeEventListener("gpsw:unity", onUnity));
  addEventListener("gpsw:unity", onUnity);
  // pictures in the text ([$show:name] chips) preview on hover
  root.addEventListener("pointerover", (e) => {
    const chip = e.target.closest?.(".inline-chip[data-cmd^='show']");
    if (!chip || chip.dataset.hover || !chip.dataset.param) return;
    chip.dataset.hover = "1";
    hoverPreview(chip, () => cutInImage(ctx, parsePicture(chip.dataset.param).name));
    chip.dispatchEvent(new PointerEvent("pointerenter"));
  });

  const chipView = { receive: receiveChip, release: (holder, what) => { let v; edit(() => { v = takeChip(holder, what); }); return v; } };
  if (!translating) chipDrops(root, chipView);

  // ---- Page -------------------------------------------------------------------------------

  function render() {
    closePopover();
    const y = scrollY;
    fields.clear();
    markEls.clear();
    activeField = null;
    ix = lintIndex(data);
    problems = [...lintConversation(conv, ix), ...unityProblems(data, entry)];
    carried = carriedPortraits(conv.body);
    start = isOther(data.project) ? null : conversationStarts(data).get(conv.name) ?? null;
    let leads = null;
    owner = entryOfConversation(data, conv.name, (n) => (leads ??= chainIndex(data)).get(n)?.before ?? []);
    if (part) {
      const folded = part.folded();
      root.replaceChildren(...[
        partHead(),
        problems.length ? lintPanel() : null,
        folded ? null : h(`div.script.editing${translating ? ".translating" : ""}`, list(conv.body, 0),
          conv.noteAfter && !translating ? noteEl(conv.noteAfter, () => edit(() => { delete conv.noteAfter; })) : null),
        followsPanel(),
      ].filter(Boolean));
    } else root.replaceChildren(...[
      head(),
      translating ? h("p.translate-note", `Translating into ${localeName(loc)}. The ${localeName(src)} text is shown above each line; only the text can change here.`) : null,
      lintPanel(),
      showMap ? mapPanel() : null,
      formatBar(data.project, () => api),
      h(`div.script.editing${translating ? ".translating" : ""}`, list(conv.body, 0),
        conv.noteAfter && !translating ? noteEl(conv.noteAfter, () => edit(() => { delete conv.noteAfter; })) : null),
      followsPanel(),
      translating ? null : h("p.hint.keys", KEYS_HINT),
    ].filter(Boolean));
    applyMarks();
    applyPlaces();
    scrollTo(0, y);
    if (focusAfter) {
      const { key, at, then } = focusAfter;
      focusAfter = null;
      const f = fields.get(key);
      if (f) {
        f.focus(at ?? "end");
        f.el.scrollIntoView({ block: "nearest" });
      }
      if (then) requestAnimationFrame(() => then(root.querySelector(`[data-line="${key}"]`)));
    }
  }

  function head() {
    const scene = data.sceneNames.get(conv.scene) ?? conv.scene;
    const button = (cls, label, title, onclick, disabled) => h(`button.btn.small-btn${cls}`, { type: "button", title, onclick, disabled }, label);
    const chain = chainOf(data, conv.name);
    return h("div.page-head",
      h("div",
        h("h1", translating ? conv.name : h("button.title-edit", { type: "button", title: "Rename", onclick: () => renameConversation(ctx, entry) }, conv.name, h("span.edit-icon", "✎"))),
        titleField(),
        h("p.muted", `${scene} · conversation ${conv.id}`, chain.length > 1 ? ` · section ${chain.indexOf(conv.name) + 1} of ${chain.length}` : "",
          phoneBadge(),
          conv.startsMiniGame ? h("span.badge", "🎮 starts a mini game") : null,
          startBadge())),
      h("div.head-actions",
        ctx.within || chain.length > 1 ? button("", "☰ Whole scene", ctx.within ? "Read and write its whole story scene on one page" : `Read and write ${chain[0]} to ${chain.at(-1)} on one page`, () => { setWholeScene(true); dispatchEvent(new HashChangeEvent("hashchange")); }) : null,
        button(".primary", "▶ Play", "Play the conversation as the game shows it", () => playConversation(ctx, entry)),
        button(".undo-btn", "↶", "Undo (Ctrl+Z)", undo, !undoStack.length),
        button("", "↷", "Redo (Ctrl+Y)", redo, !redoStack.length),
        button(showMap ? ".on" : "", "Map", "The shape of the conversation: its choices and branches", () => {
          showMap = !showMap;
          localStorage.setItem("gpsw.map", showMap ? "1" : "0");
          render();
        }),
        button("", "History", "Earlier versions", () => showHistory(ctx, entry, (old) => edit(() => replaceInPlace(conv, old)))),
        translating ? null : button("", "⋯", "More", (e) => menu(e.currentTarget, [
          { icon: "📱", label: conv.phone ? "Phone chat…" : "Make it a phone chat…", run: () => phoneChat(root.querySelector(".head-actions")).catch(fail) },
          { icon: "✎", label: "Rename…", run: () => renameConversation(ctx, entry) },
          { icon: "🗑", label: "Delete conversation…", danger: true, run: () => deleteConversation(ctx, entry) },
        ])),
        localePicker(ctx)));
  }

  const phoneBadge = () => (conv.phone ? h("button.badge", { type: "button", title: "Phone chat: change or turn off", onclick: (e) => phoneChat(e.currentTarget).catch(fail) },
    `📱 phone chat${conv.phone.chatHeaderKey?.key ? " · " + conv.phone.chatHeaderKey.key : ""}${conv.phone.position ? " · " + conv.phone.position : ""}`) : null);

  // What happens in it, in the writer's words: shown in lists and found by Jump, never in the game.
  function titleField() {
    if (translating) return conv.title ? h("p.section-title", conv.title) : null;
    const input = h("input.section-title", { type: "text", value: conv.title ?? "", placeholder: "Title: what happens here (for you only)", autocomplete: "off", "aria-label": "Title",
      onkeydown: (e) => { if (e.key === "Enter" && !e.isComposing) input.blur(); },
      onchange: () => {     // not drawn again: the change may come from a click on something else
        const v = input.value.trim();
        if (v === (conv.title ?? "")) return;
        pushUndo(snapshot());
        root.querySelector(".undo-btn")?.removeAttribute("disabled");
        if (v) conv.title = v;
        else delete conv.title;
        session.changed(entry);
        dispatchEvent(new CustomEvent("gpsw:titled", { detail: entry }));
      } });
    return input;
  }

  // The header of a section in a whole scene.
  function partHead() {
    const mini = (label, title, onclick, disabled, cls = "") => h(`button.mini${cls}`, { type: "button", title, onclick, disabled }, label);
    const folded = part.folded();
    return h("div.section-head-bar",
      h("div.section-row",
        mini(folded ? "▸" : "▾", folded ? "Unfold" : "Fold", () => { part.toggle(); render(); }, false, ".fold"),
        h("span.section-num", part.number), titleField(),
        h("div.section-tools",
          mini("▶", "Play from this section", () => playConversation(ctx, entry)),
          mini("↶", "Undo in this section (Ctrl+Z)", undo, !undoStack.length, ".undo-btn"),
          mini("↷", "Redo in this section (Ctrl+Y)", redo, !redoStack.length),
          translating ? null : mini("⋯", "More", (e) => menu(e.currentTarget, [
            ...part.moves(),
            { icon: "＋", label: "Add a section after it…", run: () => addSection(ctx, entry) },
            { icon: "▭", label: "Open on its own", run: () => { setWholeScene(false); openSelf(); } },
            { icon: "📱", label: conv.phone ? "Phone chat (this section)…" : "Make it a phone chat (this section)…", run: () => phoneChat(root.querySelector(".section-tools")).catch(fail) },
            { icon: "🕘", label: "History…", run: () => showHistory(ctx, entry, (old) => edit(() => replaceInPlace(conv, old))) },
            { icon: "✎", label: "Rename…", hint: "The name Unity uses", run: () => renameConversation(ctx, entry) },
            { icon: "🗑", label: "Delete section…", danger: true, run: () => deleteConversation(ctx, entry) },
          ])))),
      h("p.muted.section-info", h("span.section-name", conv.name), phoneBadge(), conv.startsMiniGame ? h("span.badge", "🎮 starts a mini game") : null, startBadge()));
  }

  function openSelf() {
    if (location.hash === convHref(conv.name)) dispatchEvent(new HashChangeEvent("hashchange"));
    else location.hash = convHref(conv.name);
  }

  // A phone chat shows its lines in the phone panel: a chat header (a UI text, e.g. the other person's name) and the
  // phone's place on screen.
  async function phoneChat(anchor) {
    const strings = data.uiText?.strings ?? {};
    const off = "\u0000off";
    const header = await pick(anchor, {
      title: "Phone chat: the chat header (UI text)", search: true, current: conv.phone?.chatHeaderKey?.key,
      items: [
        ...(conv.phone ? [{ value: off, label: "Not a phone chat", icon: "✕", danger: true }] : []),
        ...Object.keys(strings).sort((a, b) => a.localeCompare(b)).map((k) => ({ value: k, label: k, hint: strings[k]?.[loc] ?? strings[k]?.[data.project.sourceLocale] ?? "" })),
      ],
    });
    if (header == null) return;
    if (header === off) return edit(() => { conv.phone = null; });
    const position = await pick(anchor, { title: "Where the phone is", items: ["Left", "Right", "Center"].map((v) => ({ value: v, label: v })), current: conv.phone?.position ?? "Left" });
    if (position == null) return;
    edit(() => { conv.phone = { ...(conv.phone ?? {}), chatHeaderKey: { table: "UI_Text", key: header }, position }; });
  }

  // ---- Where each line happens: the room's background (or a fullscreen picture) behind its card ----------------

  let owner = null;     // whose conversation it is: an entry of one of the game's own lists (game-lists.js)
  let start = null;     // { place, why } from conversationStarts
  const noPlace = { loc: null, pic: null, black: false };

  function startBadge() {
    if (isTopdown(data.project)) {
      const s = stageStarts(data.project).find((x) => x.name === conv.name);
      if (s) return h("a.badge.place-badge", { href: `#/p/${ctx.folderId ?? data.folder.id}/stages/${s.stage}`, title: `Starts when ${s.how}. Click to open the stage.` }, `📍 ${s.how}`);
      return h("span.badge.place-unknown", { title: "Give it to a door, a thing or an area on the Stages page, or start it from another conversation (Next_)." }, start ? `📍 ${start.why}` : "📍 nothing starts it yet");
    }
    if (owner) return h("button.badge.place-badge", { type: "button", title: `${owner.entry.id} starts it. Click to open.`, onclick: () => openEntry(ctx, owner.list.key, owner.entry.id) }, owner.picture ? picture(owner.picture, ".small") : null, owner.how);
    if (isOther(data.project)) return null;
    if (!start) {
      return h("span.badge.place-unknown", { title: "Nothing says where it starts yet: make it a story scene's opening, a room's arrival rule or hotspot click, a mini game's follow-up, or start it from another conversation (Next_)." }, "📍 place unknown");
    }
    const { place, why } = start;
    if (!place.loc) return h("span.badge.start-badge", { title: why }, place.white ? "⬜ on white" : place.black ? "⬛ on black" : "📍 place unknown");
    return h("button.badge.place-badge", { type: "button", title: `Starts in ${place.loc}: ${why}. Click to open the location.`, onclick: () => openRoom(ctx, place.loc) },
      `📍 ${place.loc}${place.white ? " (on white)" : place.black ? " (on black)" : ""}`);
  }

  const placeUrls = new Map();
  function placeUrl(place) {     // a cut-in's picture: placeUrl({ pic: name })
    const key = place.pic ? "pic:" + place.pic : "loc:" + place.loc;
    if (!placeUrls.has(key)) {
      placeUrls.set(key, (async () => {
        const path = place.pic ? await cutInPath(data, place.pic) : data.project.locations.find((l) => l.id === place.loc)?.picture;
        return path ? await mediaUrl(data, path) : null;
      })().catch(() => null));
    }
    return placeUrls.get(key);
  }

  // The other pictures it may be, when it depends on the branch: " or X", " or none".
  const orOther = (place, kind) => {
    const others = [...new Set(Object.values(place.either?.[kind] ?? {}))].filter((x) => x !== place[kind]);
    return others.map((x) => ` or ${x ?? "none"}`).join("");
  };
  const byBranch = (other) => (other ? `, depending on the branch before` : "");

  function placeChip(place) {
    if (place.black) return h("span.place-chip.dim", { title: "A full-screen fade covers the room here" }, place.white ? "⬜ on white" : "⬛ on black");
    const other = orOther(place, "pic");
    if (place.pic) return h("button.place-chip", { type: "button", title: `Fullscreen picture ${place.pic}${other}${byBranch(other)} (shown until HideF_). Click to see it.`, onclick: () => showCutIn(ctx, place.pic) }, `🖼 ${place.pic}${other}`);
    return h("button.place-chip", { type: "button", title: `In ${place.loc}. Click to open the location.`, onclick: () => openRoom(ctx, place.loc) }, `📍 ${place.loc}`);
  }

  // The cut-in and the icon (kind: "cut" / "icon") on screen during a line, in small frames at the right of its card.
  function cutInFrame(kind, name, other = "") {
    const el = h(`button.cut-frame.${kind}`, { type: "button", title: `${kind === "icon" ? "Icon" : "Cut-in"} ${name}${other}${byBranch(other)} (shown until ${kind === "icon" ? "HideIcon" : "HideImage"} or the end of the conversation). Click to see it.`, onclick: () => showCutIn(ctx, name) },
      h("span.dim", `🖼 ${name}`));
    placeUrl({ pic: name }).then((url) => { if (url) el.replaceChildren(h("img", { src: url, alt: name })); });
    return el;
  }

  let placesDrawn = 0;
  function applyPlaces() {
    const drawn = ++placesDrawn;     // drawn again after typing: a picture may have been added or removed
    for (const el of root.querySelectorAll(".card.line .place-chip")) el.remove();
    const at = new Map();
    walkPlaces(data, conv.body, start?.place ?? noPlace, (key, place, fresh) => at.set(String(key), { place, fresh }));
    for (const card of root.querySelectorAll(".card.line[data-line]")) {
      const found = at.get(card.dataset.line);
      for (const kind of ["cut", "icon"]) {
        const frame = card.querySelector(`.cut-frame.${kind}`);
        const name = found?.place[kind] ?? "";
        const other = found ? orOther(found.place, kind) : "";
        if ((frame?.dataset.name ?? "") === name + other) continue;
        frame?.remove();
        if (!name) continue;
        const el = cutInFrame(kind, name, other);
        el.dataset.name = name + other;
        ((kind === "icon" && card.querySelector(".cut-frame.cut")) || card.querySelector(".line-body")).after(el);
      }
      const { place, fresh } = found ?? { place: noPlace };
      if (place.black || (!place.loc && !place.pic)) card.classList.remove("has-place");
      if (!place.loc && !place.pic) continue;
      if (fresh) {
        const head = card.querySelector(".line-head");
        head?.insertBefore(placeChip(place), head.querySelector(".more"));
      }
      if (place.black) continue;
      placeUrl(place).then((url) => {
        if (drawn !== placesDrawn) return;
        if (!url) return card.classList.remove("has-place");
        card.style.setProperty("--place-bg", `url("${url}")`);
        card.classList.add("has-place");
      });
    }
  }

  // ---- What comes next ---------------------------------------------------------------------

  const convHref = (name) => hrefOf(ctx.base, data, ctx.outline, name, ctx.within);

  // Buttons to what this one leads to: conversations (Next_ and other signals naming one, a mini game's follow-up) and
  // story scenes (NextStoryScene, GoStoryScene_). On its own, one that leads nowhere offers the next section in the
  // story's order; on a page of sections only what isn't simply the next section is shown.
  function followsPanel() {
    const outline = part || !ctx.outline ? ctx.outline : storyOutline(data);
    const within = part ? part.scene : ctx.within;
    let follows = whatFollows(data, conv, within);
    if (part && !within && !part.last) return null;
    if (part && within) {
      follows = follows.filter((f) => (f.kind === "conversation" || f.kind === "miniGame") && f.name !== part.next);
      if (!follows.length) return null;
    }
    const link = (href, title, text) => h("a.btn.small-btn", { href, title, onclick: (e) => { if (!e.ctrlKey && !e.metaKey && jumpTo(href)) e.preventDefault(); } }, text);
    const jumpTo = (href) => { const f = follows.find((x) => x.name && convHref(x.name) === href); return !!part && !!f && !!ctx.jump?.(f.name); };
    const named = (name) => {
      const c = data.byName.get(name).data;
      const at = placeOf(outline, name, within);
      return at && at.index >= 0 ? `${numberOf(at)} ${sectionLabel(c, loc, src)}` : c.title ? `${c.title} (${name})` : name;
    };
    const sceneName = (id) => { const s = outline?.scenes.find((x) => x.id === id); return s ? `${s.number} · ${sceneTitle(data, s, loc)}` : id; };
    const toScene = (id, title, lead = "") => {
      const has = outline?.scenes.find((s) => s.id === id)?.sections.length;
      return has ? link(sceneHref(ctx.base, id), title, `⏭ ${lead}${sceneName(id)}`) : h("span.btn.small-btn.disabled", { title: `${id} has no conversations yet` }, `⏭ ${lead}${sceneName(id)}`);
    };
    const scenes = follows.filter((f) => f.kind === "scene").length;
    const buttons = follows.map((f) => {
      if (f.kind === "conversation") return link(convHref(f.name), `${f.name}, started by ${f.signal}`, `→ ${named(f.name)}`);
      if (f.kind === "miniGame") return link(convHref(f.name), `${f.name}, after the mini game ${f.game} (its Afterwards settings)`, `🎮 ${f.game} → ${named(f.name)}`);
      if (f.kind === "goScene" && !f.known) return h("span.btn.small-btn.disabled", { title: `GoStoryScene_${f.scene}: there is no such story scene` }, `⏭ ${f.scene} (not found)`);
      if (!f.scene) return h("span.btn.small-btn.disabled", { title: f.from ? `${f.from} is the last story scene` : "It isn't in a story scene, so the next one isn't known" }, f.from ? "⏭ The end of the story" : "⏭ Next story scene (unknown)");
      if (f.kind === "goScene") return toScene(f.scene, `GoStoryScene_${f.scene}`);
      return toScene(f.scene, `NextStoryScene: ${f.from} → ${f.scene}`, scenes > 1 ? `after ${sceneName(f.from)}: ` : "");
    });
    // on its own: always a way on
    const at = part ? null : placeOf(outline, conv.name, within);
    if (at && at.index >= 0) {
      const next = at.scene.sections[at.index + 1];
      if (next && !follows.some((f) => f.name === next)) {
        const why = whyStarts(data, outline, { scene: at.scene, index: at.index + 1 }, next);
        buttons.push(link(convHref(next), `${next}: ${why.text}`, `Next here: ${named(next)}`));
      } else if (!next && !buttons.length) buttons.push(...nextScenes(data, outline, at.scene).map((s) => toScene(s.id, "The next story scene")));
      if (!buttons.length) buttons.push(h("span.btn.small-btn.disabled", "The end of the story"));
    }
    return buttons.length ? h("div.follows", h("span.follows-label", "Then"), buttons) : null;
  }

  // ---- Map: the conversation's shape, at a glance --------------------------------------------

  function mapPanel() {
    return h("div.map", h("div.map-flow", mapList(conv.body)));
  }

  // Runs of lines become one step ("4 lines · Mia, Theo"); choices and conditions fork into their branches.
  function mapList(nodes) {
    const out = [];
    let run = null;
    const flush = () => {
      if (!run) return;
      const who = [...run.speakers].map((s) => (s ? displayName(s) : "narration"));
      out.push(h("button.map-step", { type: "button", onclick: () => reveal(run.first) },
        h("b", `${run.count} line${run.count === 1 ? "" : "s"}`), who.length ? " · " + who.slice(0, 3).join(", ") + (who.length > 3 ? "…" : "") : "",
        run.end ? h("span.map-end", " ■ ends") : null));
      run = null;
    };
    for (const n of nodes ?? []) {
      if (n.kind === "line" || n.kind === "action") {
        run ??= { count: 0, speakers: new Set(), first: n.lineId };
        run.count++;
        if (n.kind === "line") run.speakers.add(n.speaker ?? "");
        if (n.end) { run.end = true; flush(); }
        continue;
      }
      flush();
      if (n.kind === "choice" || n.kind === "condition") {
        const isChoice = n.kind === "choice";
        out.push(h(`div.map-group.${n.kind}`,
          h("button.map-fork", { type: "button", onclick: () => reveal(n.lineId) }, isChoice ? "⑂ The player chooses" : "? The game checks"),
          h("div.map-branches", (n.options ?? []).map((o) => h("div.map-branch", { style: branchColor(o.value) },
            h("button.map-label", { type: "button", onclick: () => reveal(o.lineId) },
              isChoice ? (o.text?.[src] || "(no text)") : o.when?.trim() === "else" ? "Otherwise" : describeCondition(o.when) || "(no condition)"),
            mapList(o.body))))));
      } else if (n.kind === "branchOn") {
        out.push(h("div.map-group.branch-on",
          h("span.map-fork", "↳ Depends on an earlier pick"),
          h("div.map-branches", (n.cases ?? []).map((c) => h("div.map-branch", { style: branchColor(c.value) },
            h("span.map-label", caseLabel(nodes, nodes.indexOf(n), c.value)), mapList(c.body))))));
      }
    }
    flush();
    if (!out.length) out.push(h("span.map-empty", "nothing"));
    return out;
  }

  // ---- Problems ---------------------------------------------------------------------------

  function lintPanel() {
    const errors = problems.filter((p) => p.level === "error").length;
    const style = problems.filter((p) => p.level === "style").length;
    const warnings = problems.length - errors - style;
    if (!problems.length) return h("div.lint.ok", "✓ No problems");
    const summary = [errors && `${errors} problem${errors === 1 ? "" : "s"}`, warnings && `${warnings} warning${warnings === 1 ? "" : "s"}`,
      style && `${style} style note${style === 1 ? "" : "s"}`].filter(Boolean).join(", ");
    const order = { error: 0, warn: 1, style: 2 };
    return h(`details.lint${errors ? ".bad" : warnings ? ".warn" : ".style"}`, { open: errors > 0 && problems.length <= 6 },
      h("summary", summary),
      h("ul", [...problems].sort((a, b) => order[a.level] - order[b.level]).map((p) => h("li", h("button.link", { type: "button", onclick: () => reveal(p.lineId) },
        h(`span.${p.level === "error" ? "bad" : p.level === "warn" ? "warn" : "dim"}`, p.level === "error" ? "●" : p.level === "warn" ? "○" : "·"), " ", p.message)))));
  }

  function reveal(lineId) {
    const el = markEls.get(lineId) ?? root.querySelector(`[data-line="${lineId}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
  }

  function mark(el, lineId) {
    if (lineId != null) markEls.set(lineId, el);
    return el;
  }

  function applyMarks() {
    const byLine = new Map();
    for (const p of problems) if (p.lineId != null) (byLine.get(p.lineId) ?? byLine.set(p.lineId, []).get(p.lineId)).push(p);
    for (const [lineId, el] of markEls) {
      const found = byLine.get(lineId) ?? [];
      el.classList.toggle("has-error", found.some((p) => p.level === "error"));
      el.classList.toggle("has-warn", found.some((p) => p.level === "warn") && !found.some((p) => p.level === "error"));
      el.classList.toggle("has-style", found.length > 0 && found.every((p) => p.level === "style"));
      el.querySelector(":scope > .problem-note")?.remove();
      if (found.length) el.append(h("div.problem-note", found.map((p) => h("div", p.message))));
    }
  }

  function refreshLint() {
    if (!root.isConnected) return;
    problems = [...lintConversation(conv, ix), ...unityProblems(data, entry)];
    root.querySelector(".lint")?.replaceWith(lintPanel());
    applyMarks();
    applyPlaces();
  }

  // ---- Formatting (the bar's buttons) -------------------------------------------------------

  function applyColor(color) {
    if (!activeField) return toast("Click in a line first.", "bad");
    if (!activeField.color(color)) toast("Select some text first.", "bad");
  }

  async function insertMenu(anchor) {
    const f = activeField;
    if (!f) return toast("Click in a line first.", "bad");
    const cmds = (data.project.inlineCommands ?? []).filter((c) => c.name !== "wait");
    const name = await pick(anchor, { title: "Insert", items: cmds.map((c) => ({ value: c.name, label: c.name, hint: c.description, icon: c.args?.[0]?.kind === "Sound" ? "♪" : "🖼" })) });
    if (name) insertCommand(anchor, name, f);
  }

  async function insertCommand(anchor, name, f = activeField) {
    if (!f) return toast("Click in a line first.", "bad");
    const at = f.selection()?.start ?? f.atoms.length;
    const spec = (data.project.inlineCommands ?? []).find((c) => c.name === name);
    let param;
    if (name === "wait") {
      param = await ask({ title: "Pause", label: "Seconds", value: "0.5", validate: (v) => (/^\d+(\.\d+)?$/.test(v) ? "" : "Type a number of seconds, like 0.5.") });
      if (param == null) return;
    } else if (spec?.args?.[0]) {
      param = await chooseArg(anchor, spec.args[0]);
      if (param == null) return;
    }
    f.insertChip(name, param, at);
  }

  function chipLabel(cmd, param) {
    if (cmd === "wait") return `⏸ ${param ?? "?"}s`;
    if (cmd.startsWith("show")) return `🖼 ${pictureLabel(param)}`;
    if (cmd === "play") return `♪ ${param ?? ""}`;
    return `${cmd}${param ? ": " + param : ""}`;
  }

  async function chipClick(chipEl, index, f) {
    const atom = f.atoms[index];
    if (!atom?.cmd) return;
    const spec = (data.project.inlineCommands ?? []).find((c) => c.name === atom.cmd);
    await menu(chipEl, [
      atom.cmd.startsWith("show") && atom.param ? { icon: "👁", label: "Preview", run: () => showCutIn(ctx, parsePicture(atom.param).name) } : null,
      atom.cmd === "play" && atom.param ? { icon: "▶", label: "Play", run: () => playSound(ctx, atom.param).catch(fail) } : null,
      { icon: "✎", label: "Change…", run: async () => {
        let v;
        if (atom.cmd === "wait") v = await ask({ title: "Pause", label: "Seconds", value: atom.param ?? "0.5", validate: (x) => (/^\d+(\.\d+)?$/.test(x) ? "" : "Type a number of seconds.") });
        else if (["show", "showi", "showf"].includes(atom.cmd)) {
          const current = parsePicture(atom.param);
          const name = await choosePicture(chipEl, current.name);
          const chosen = name && (await pictureOptions(name, { ...current, cmd: atom.cmd }));
          if (chosen) f.setChip(index, chosen.param, chosen.cmd);
          return;
        }
        else if (spec?.args?.[0]) v = await chooseArg(chipEl, spec.args[0], atom.param);
        if (v != null) f.setChip(index, v);
      } },
      { icon: "🗑", label: "Remove", danger: true, run: () => f.setChip(index, null) },
    ], spec?.description);
  }

  // ---- Lists of nodes ---------------------------------------------------------------------

  function list(nodes, depth) {
    const out = [];
    nodes.forEach((n, i) => {
      if (!translating) out.push(insertBar(nodes, i, depth));
      if (n.note && !translating) out.push(noteEl(n.note, () => edit(() => { delete n.note; })));
      if (n.bookmark) out.push(bookmarkEl(n));
      const el = node(n, nodes, i);
      if (n.bookmark) el.classList.add("bookmarked");
      out.push(el);
    });
    if (!translating) out.push(insertBar(nodes, nodes.length, depth));
    return out;
  }

  function node(n, nodes, i) {
    switch (n.kind) {
      case "line": return lineCard(n, { nodes, i });
      case "action": return actionCard(n, nodes, i);
      case "choice":
      case "condition": return groupEl(n, nodes, i);
      case "branchOn": return branchOnEl(n, nodes, i);
      default: return h("div.card.bad", `Unknown node “${n.kind}”`);
    }
  }

  function insertBar(nodes, i, depth) {
    const empty = !nodes.length;
    return h(`div.insert${empty ? ".empty" : ""}`,
      h("button.insert-btn", { type: "button", title: "Add here", onclick: (e) => insertHere(e.currentTarget, nodes, i, depth) }, empty ? "＋ Add a line" : "＋"));
  }

  async function insertHere(anchor, nodes, i, depth) {
    const speaker = speakerBefore(nodes, i);
    await menu(anchor, [
      { icon: avatar(speaker), label: speaker ? `Line by ${displayName(speaker)}` : "Line", run: () => addLine(nodes, i, speaker) },
      speaker ? { icon: avatar(""), label: "Narration", run: () => addLine(nodes, i, "") } : null,
      { icon: "⚙", label: "Action", hint: "A signal, flag or sound, with no text box", run: () => addAction(nodes, i) },
      { icon: "⑂", label: "Choice", hint: depth ? "The player picks an option (inside this branch)" : "The player picks an option", run: () => addGroup(nodes, i, "choice") },
      { icon: "?", label: "Condition", hint: "The game checks flags or states and plays one branch", run: () => addGroup(nodes, i, "condition") },
      pasteItem(nodes, i, "Paste the copied one"),
    ]);
  }

  const speakerBefore = (nodes, i) => {
    for (let k = i - 1; k >= 0; k--) if (nodes[k].kind === "line") return nodes[k].speaker ?? "";
    return "";
  };

  // The line after line i goes to the last other character before it, so a two-person exchange alternates
  // (narration in between doesn't count). With nobody else yet, the same speaker goes on.
  function nextSpeaker(nodes, i) {
    const current = nodes[i]?.speaker ?? "";
    for (let k = i - 1; k >= 0; k--) {
      const n = nodes[k];
      if (n.kind === "line" && n.speaker && n.speaker !== current) return n.speaker;
    }
    return current;
  }

  function addLine(nodes, i, speaker) {
    const n = { kind: "line", lineId: session.newLineId(conv.scene), speaker, text: { [src]: "" } };
    edit(() => nodes.splice(i, 0, n), { key: n.lineId, at: "start" });
  }

  function addAction(nodes, i) {
    const n = { kind: "action", lineId: session.newLineId(conv.scene) };
    edit(() => nodes.splice(i, 0, n), { key: n.lineId, then: (el) => el?.querySelector(".chip-add")?.click() });
  }

  function addGroup(nodes, i, kind) {
    const id = () => session.newLineId(conv.scene);
    const n = kind === "choice"
      ? { kind, lineId: id(), header: {}, options: [1, 2].map((v) => ({ lineId: id(), value: String(v), text: { [src]: "" }, body: [] })) }
      : { kind, lineId: id(), header: {}, options: [{ lineId: id(), value: "1", when: "", body: [] }, { lineId: id(), value: "2", when: "else", body: [] }] };
    const first = n.options[0].lineId;
    edit(() => nodes.splice(i, 0, n), kind === "choice"
      ? { key: first, at: "start" }
      : { key: first, then: (el) => el?.querySelector(".condition-btn")?.click() });
  }

  function move(nodes, i, d, key) {
    const j = i + d;
    if (j < 0 || j >= nodes.length) return;
    edit(() => nodes.splice(j, 0, ...nodes.splice(i, 1)), key != null ? { key } : null);
  }

  // ---- Copying a line or action ---------------------------------------------------------------

  function putRow(clipboard, n) {
    clipboard.setData("text/plain", n.kind === "line" ? plainText(n.text?.[src] ?? "") : [n.signal, n.flag, n.sfx].filter(Boolean).join(" "));
    clipboard.setData(ROW_TYPE, JSON.stringify(n));
  }

  function copyRow(n) {
    copiedRow = JSON.stringify(n);
    const put = (e) => { e.preventDefault(); e.stopImmediatePropagation(); putRow(e.clipboardData, n); };
    addEventListener("copy", put, true);
    try { document.execCommand("copy"); } finally { removeEventListener("copy", put, true); }
    toast(n.kind === "line" ? "Line copied" : "Action copied");
  }

  // Pastes it at i, with a LineId of its own. instead: takes the place of the row there.
  function pasteRow(nodes, i, json, instead = false) {
    const copy = JSON.parse(json);
    if (copy.kind !== "line" && copy.kind !== "action") return;
    copy.lineId = session.newLineId(conv.scene);
    delete copy.bookmark;
    edit(() => nodes.splice(i, instead ? 1 : 0, copy), { key: copy.lineId });
  }

  const pasteItem = (nodes, i, label) => {
    if (!copiedRow) return null;
    const n = JSON.parse(copiedRow);
    const says = n.kind === "line" ? plainText(n.text?.[src] ?? "") || n.variable || "" : [n.signal, n.flag, n.sfx].filter(Boolean).join(" ");
    return { icon: "📋", label, hint: says.length > 60 ? says.slice(0, 60) + "…" : says, run: () => pasteRow(nodes, i, copiedRow) };
  };

  const isBlank = (n) => n.variable == null && !n.signal && !n.flag && !n.sfx && !n.note && !Object.values(n.text ?? {}).some(Boolean);

  async function remove(nodes, i) {
    const n = nodes[i];
    let inside = 0;
    walk([n], (x) => { if (x !== n && (x.kind === "line" || x.kind === "action")) inside++; });
    if (inside && !(await confirm("Delete", `This also deletes the ${inside} line${inside === 1 ? "" : "s"} inside its branches. (You can undo it.)`, "Delete", true))) return;
    edit(() => nodes.splice(i, 1));
  }

  function nodeMenu(anchor, n, nodes, i) {
    const isRow = n.kind === "line" || n.kind === "action";
    return menu(anchor, [
      { icon: "▶", label: "Play from here", run: () => playConversation(ctx, entry, { from: n }) },
      { icon: "↑", label: "Move up", hint: "Alt+↑", disabled: i === 0, run: () => move(nodes, i, -1) },
      { icon: "↓", label: "Move down", hint: "Alt+↓", disabled: i === nodes.length - 1, run: () => move(nodes, i, 1) },
      isRow ? { icon: "⎘", label: "Copy", hint: n.kind === "line" ? "Ctrl+C with no text selected" : "", run: () => copyRow(n) } : null,
      pasteItem(nodes, i + 1, "Paste below"),
      n.kind === "line" ? { icon: "⧉", label: "Duplicate", run: () => {
        const copy = structuredClone(n);
        copy.lineId = session.newLineId(conv.scene);
        edit(() => nodes.splice(i + 1, 0, copy), { key: copy.lineId });
      } } : null,
      n.kind === "line" && n.variable == null ? { icon: "⟨⟩", label: "Show a game value instead of text…", hint: "A dialogue variable such as BookTitle", run: async () => {
        const v = await ask({ title: "Game value", label: "Dialogue variable name", validate: (x) => (/^\w+$/.test(x) ? "" : "Letters, digits and _ only.") });
        if (v) edit(() => { n.variable = v; });
      } } : null,
      n.kind === "line" && n.variable != null ? { icon: "✎", label: "Write text instead of the game value", run: () => edit(() => { delete n.variable; n.text ??= { [src]: "" }; }, { key: n.lineId }) } : null,
      { icon: "✎", label: n.note ? "Edit the note…" : "Add a note…", hint: "For you only; the game never shows it", run: async () => {
        const v = await ask({ title: "Note", label: "Note (for you only)", value: n.note ?? "" });
        if (v != null) edit(() => { if (v.trim()) n.note = v.trim(); else delete n.note; });
      } },
      { icon: "🔖", label: n.bookmark ? "Edit the mark…" : "Mark to check later…", hint: "Alt+M · all marks are on the Marks page", run: () => editBookmark(n) },
      n.bookmark ? { icon: "✓", label: "Remove the mark", run: () => edit(() => { delete n.bookmark; }) } : null,
            isRow ? { icon: "?", label: "Only when…", hint: "Plays only when a flag or state is set: puts it in a condition branch", run: () => onlyWhen(anchor, nodes, i) } : null,
      ...(isRow ? joinBranchItems(nodes, i) : []),
            nodes === conv.body && i > 0 ? { icon: "✂", label: "Start a new section here…", hint: "The rows from here on become a conversation of their own, played right after this one", run: () => splitSection(ctx, entry, i, carried) } : null,
            isRow ? { icon: "■", label: n.end ? "Don't end the conversation here" : "End the conversation here", hint: "For the last line of a branch that should finish the conversation", run: () => edit(() => { if (n.end) delete n.end; else n.end = true; }) } : null,
      { icon: "🗑", label: "Delete", danger: true, run: () => remove(nodes, i) },
    ]);
  }

  // ---- A line on a state branch: "Only when…" / "Join branch" -----------------------------------

  const branchName = (o) => (o.when?.trim() === "else" ? "Otherwise" : describeCondition(o.when) || "(no condition)");

  // Moves the line into a branch of the condition right before it.
  function joinBranch(nodes, i, o) {
    const n = nodes[i];
    edit(() => { nodes.splice(i, 1); (o.body ??= []).push(n); }, { key: n.lineId });
  }

  function joinBranchItems(nodes, i) {
    const before = nodes[i - 1];
    if (before?.kind !== "condition") return [];
    return (before.options ?? []).slice(0, 6).map((o) => ({ icon: "↳", label: `Join branch: ${branchName(o)}`, hint: "The condition just above", run: () => joinBranch(nodes, i, o) }));
  }

  // Puts the line in a condition branch for the flag or state picked: the branch of the condition right before it that
  // checks just that, or a new condition around it.
  async function onlyWhen(anchor, nodes, i) {
    const n = nodes[i];
    const value = await pickFlag(anchor);
    if (!value) return;
    const before = nodes[i - 1];
    const same = before?.kind === "condition" ? before.options?.find((o) => o.when?.trim() === value) : null;
    if (same) return joinBranch(nodes, i, same);
    const id = () => session.newLineId(conv.scene);
    const group = { kind: "condition", lineId: id(), header: {}, options: [{ lineId: id(), value: "1", when: value, body: [n] }] };
    edit(() => nodes.splice(i, 1, group), { key: n.lineId });
  }

  // ---- Marks: lines to check later (all of them are listed on the Marks page) ----------------

  const today = () => new Date().toLocaleDateString("sv");  // local date, YYYY-MM-DD

  function toggleBookmark(n) {
    edit(() => { if (n.bookmark) delete n.bookmark; else n.bookmark = { at: today() }; }, { key: n.lineId });
    toast(n.bookmark ? "Marked to check later" : "Mark removed");
  }

  async function editBookmark(n) {
    const v = await ask({ title: n.bookmark ? "Mark" : "Mark to check later", label: "What to check (optional)", value: n.bookmark?.note ?? "", ok: "Mark" });
    if (v == null) return;
    edit(() => { n.bookmark = { ...(n.bookmark ?? {}), at: n.bookmark?.at ?? today(), ...(v.trim() ? { note: v.trim() } : {}) }; if (!v.trim()) delete n.bookmark.note; }, { key: n.lineId });
  }

  function bookmarkEl(n) {
    return h("div.bookmark-note", { title: "Marked to check later" },
      h("span.bookmark-text", n.bookmark.note || "Marked to check later", h("span.dim", ` · ${n.bookmark.at ?? ""}`)),
      h("button.mini", { type: "button", title: "Edit what to check", onclick: () => editBookmark(n).catch(fail) }, "✎"),
      h("button.mini", { type: "button", title: "Checked: remove the mark", onclick: () => edit(() => { delete n.bookmark; }) }, "✓"));
  }

  // A note from the draft (a Notion comment): for the writer only, never shown in the game.
  function noteEl(text, onDone) {
    return h("div.draft-note", { title: "A note from the draft. The game never shows it." },
      h("span.draft-note-text", text),
      h("button.mini", { type: "button", title: "Done: remove the note", onclick: onDone }, "✓"));
  }

    const moreButton = (onclick) => h("button.mini.more", { type: "button", title: "More", onclick }, "⋯");

  // ---- Lines ------------------------------------------------------------------------------

  const displayName = (id) => data.text(id, loc) ?? id;

  function avatar(id) {
    const seen = id ? speakerPicture(data, id, owner?.entry) : null;
    if (seen) return picture(seen, ".face");
    return id ? h("span.avatar", { style: { "--h": hue(id) } }, (displayName(id) || "?").slice(0, 1).toUpperCase()) : h("span.avatar.none", "—");
  }

  const characterItems = () => [...data.characters.values()].map((c) => ({ value: c.id, label: displayName(c.id), hint: displayName(c.id) !== c.id ? c.id : "", icon: avatar(c.id) }));

  // holder: the node (or a condition's header) with speaker / text / portrait. opts: { nodes, i, key, header }
  function lineCard(holder, opts) {
    const key = opts.key ?? holder.lineId;
    const narration = !holder.speaker;
    const card = h(`div.card.line.edit${narration ? ".narration" : ""}`, { dataset: { line: key } });
    const speakerButton = translating
      ? avatar(holder.speaker)
      : h("button.avatar-btn", { type: "button", title: "Who says it", onclick: (e) => pickSpeaker(e.currentTarget, holder, key) }, avatar(holder.speaker));
    card.append(speakerButton, h("div.line-body",
      h("div.line-head",
        translating
          ? h("span.speaker", narration ? "Narration" : displayName(holder.speaker))
          : h("button.speaker-btn", { type: "button", onclick: (e) => pickSpeaker(e.currentTarget, holder, key) }, narration ? "Narration" : displayName(holder.speaker)),
        portraitButton(holder, holder.speaker),
        modeButton(holder),
        holder.end ? h("span.end-badge", { title: "The conversation ends after this line" }, "■ ends here") : null,
        translating || opts.header ? null : moreButton((e) => nodeMenu(e.currentTarget, holder, opts.nodes, opts.i))),
      sourceRef(holder),
      holder.variable != null
        ? h("div.line-text", h("span.variable", "⟨", holder.variable, "⟩ filled in by the game"))
        : h("div.line-text", textField(key, holder, narration ? "Narration…" : "What they say…", opts.header ? null : lineKeys(holder, opts.nodes, opts.i), opts.header ? null : { nodes: opts.nodes, i: opts.i })),
      chips(holder)));
    return mark(takesChips(card, holder), key);
  }

  function textField(key, holder, placeholder, keys, row = null) {
    holder.text ??= {};
    const f = richField({
      lang: loc,
      value: holder.text[loc] ?? "",
      placeholder: translating ? `${localeName(loc)}…` : placeholder,
      chipLabel,
      onChipClick: chipClick,
      onCopy: row && !translating ? (e) => {
        copiedRow = JSON.stringify(holder);
        putRow(e.clipboardData, holder);
        toast("Line copied");
        return true;
      } : null,
      onPaste: row && !translating ? (e) => {
        const json = e.clipboardData.getData(ROW_TYPE);
        if (!json) return false;
        const blank = isBlank(holder);     // pasted into an empty line: it becomes that line
        pasteRow(row.nodes, blank ? row.i : row.i + 1, json, blank);
        return true;
      } : null,
      onInput: (v) => {
        setText(holder, v);
        typed();
      },
      onKey: (e, field) => {
        const k = e.key;
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && k in COLOR_KEYS) {
          if (!field.color(COLOR_KEYS[k])) toast("Select some text first.", "bad");
          return true;
        }
        if (keys?.(e, field)) return true;
        if (k === "Enter" && !e.shiftKey) {     // go on to the next field
          focusSibling(field, 1);
          return true;
        }
        return false;
      },
    });
    f.el.dataset.key = key;
    f.el.addEventListener("focus", () => {
      activeField = f;
      typingBase = snapshot();
    });
    fields.set(key, f);
    return f.el;
  }

  const keyOf = (el) => (/^\d+$/.test(el.dataset.key) ? Number(el.dataset.key) : el.dataset.key);

  function focusSibling(field, d) {
    const all = [...(part ? root.parentNode : root).querySelectorAll(".rich")];     // on into the next section
    const next = all[all.indexOf(field.el) + d];
    if (next) {
      const at = d > 0 ? "start" : "end";
      if (root.contains(next)) fields.get(keyOf(next))?.focus(at);
      else part.views().find((v) => v.root.contains(next))?.focusField(keyOf(next), at);
      next.scrollIntoView({ block: "nearest" });
    }
  }

  function setText(holder, value) {
    holder.text ??= {};
    if (value || !translating) holder.text[loc] = value;
    else delete holder.text[loc];
    if (!translating) return;
    holder.translatedFrom ??= {};
    if (value) holder.translatedFrom[loc] = sourceHash(holder.text[src] ?? "");
    else delete holder.translatedFrom[loc];
    if (!Object.keys(holder.translatedFrom).length) delete holder.translatedFrom;
  }

  // Keys that change the structure, in a line's text.
  function lineKeys(n, nodes, i) {
    const bookmarkKey = (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== "KeyM") return false;
      toggleBookmark(n);
      return true;
    };
    if (translating) return bookmarkKey;
    return (e, f) => {
      if (bookmarkKey(e)) return true;
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        addLine(nodes, i + 1, nextSpeaker(nodes, i));
        return true;
      }
      // Ctrl+Enter: the next line by the same speaker (a speech in several boxes)
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        addLine(nodes, i + 1, n.speaker ?? "");
        return true;
      }
      // Alt+S: who says it (a searchable list: type a name, Enter)
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyS") {
        const anchor = f.el.closest(".card")?.querySelector(".speaker-btn");
        if (anchor) pickSpeaker(anchor, n, n.lineId).catch(fail);
        return true;
      }
      if (e.key === "Backspace" && f.isEmpty() && !n.signal && !n.flag && !n.sfx && nodes.length > 1) {
        const all = [...root.querySelectorAll(".rich")];
        const prev = all[all.indexOf(f.el) - 1];
        edit(() => nodes.splice(i, 1), prev ? { key: keyOf(prev), at: "end" } : null);
        return true;
      }
      if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        move(nodes, i, e.key === "ArrowUp" ? -1 : 1, n.lineId);
        return true;
      }
      return false;
    };
  }

  function sourceRef(holder) {
    if (!translating) return null;
    const source = holder.text?.[src] ?? "";
    const done = holder.text?.[loc];
    const outdated = done && holder.translatedFrom?.[loc] && holder.translatedFrom[loc] !== sourceHash(source);
    return h("div.source-ref",
      renderText(source),
      outdated ? h("span.outdated", { title: "The source text changed after this was translated" }, "⚠ source changed") : null);
  }

  async function pickSpeaker(anchor, holder, key) {
    const v = await pick(anchor, { title: "Who says it", items: [{ value: "", label: "Narration", icon: avatar("") }, ...characterItems()], current: holder.speaker ?? "" });
    if (v === undefined || v === (holder.speaker ?? "")) return;
    edit(() => {
      holder.speaker = v;
      if (holder.portrait && !holder.portrait.startsWith(v + ".")) {
        delete holder.portrait;
        delete holder.portraitMode;
      }
    }, { key });
  }

  // Lines with no cue of their own show what the game carries over: the speaker's last expression in an earlier row
  // (in the order of the script; branches are not followed, as in the game when it plays straight through).
  let carried = new Map();
  function carriedPortraits(body) {
    const last = new Map();
    const out = new Map();
    const cues = (cue, speaker) => (cue ? cue.split("+").filter(Boolean).map((seg) => {
      const dot = seg.indexOf(".");
      return dot > 0 ? [seg.slice(0, dot), seg.slice(dot + 1)] : [speaker, seg];
    }) : []);
    const visit = (nodes) => {
      for (const n of nodes ?? []) {
        const holder = n.kind === "choice" || n.kind === "condition" ? n.header ?? {} : n;
        const own = cues(holder.portrait, holder.speaker);
        if (n.kind === "line" && n.speaker && !own.some(([c]) => c === n.speaker) && last.has(n.speaker)) out.set(n, last.get(n.speaker));
        for (const [c, e] of own) if (c) last.set(c, e);
        for (const o of n.options ?? []) visit(o.body);
        for (const c of n.cases ?? []) visit(c.body);
      }
    };
    visit(body);
    return out;
  }

  function expressionOf(cue) {
    const dot = cue.indexOf(".");
    return dot > 0 ? cue.slice(dot + 1) : cue;
  }

  // The portrait of a line: its speaker's expressions.
  function portraitButton(holder, speaker) {
    const c = data.characters.get(speaker);
    if (!holder.portrait && !c?.hasPortrait) return null;
    if (translating) return holder.portrait ? h("span.expr", "🙂 ", expressionOf(holder.portrait)) : null;
    const inherited = !holder.portrait ? carried.get(holder) : null;
    return portraitHover(h(`button.mini${holder.portrait ? "" : ".faint"}`, {
      type: "button", title: inherited ? `Portrait: ${inherited}, carried over from an earlier line (click to set this line's own)` : "Portrait",
      onclick: (e) => pickPortrait(e.currentTarget, holder, speaker),
    }, "🙂 ", holder.portrait ? (holder.portrait.startsWith(speaker + ".") ? expressionOf(holder.portrait) : holder.portrait) : inherited ? `(${inherited})` : "portrait"),
    () => holder.portrait || (inherited ? `${speaker}.${inherited}` : null), speaker);
  }

  // Hovering a portrait cue shows its pictures (each character of a "A.Smile+B.Normal" cue).
  function portraitHover(el, cueOf, speaker) {
    return hoverPreview(el, () => {
      const cue = cueOf();
      if (!cue) return null;
      const shown = cue.split("+").filter(Boolean).map((seg) => {
        const dot = seg.indexOf(".");
        const c = data.characters.get(dot > 0 ? seg.slice(0, dot) : speaker);
        const e = c?.expressions?.find((x) => x.id === (dot > 0 ? seg.slice(dot + 1) : seg));
        return e?.portrait ? h("div.hover-portrait", portraitPreview(ctx, layersOf(c, e), { size: "thumb" }), h("span.dim.small", seg)) : null;
      }).filter(Boolean);
      return shown.length ? h("div.hover-portraits", shown) : null;
    });
  }

  function modeButton(holder) {
    if (!holder.portrait && !holder.portraitMode) return null;
    const mode = holder.portraitMode && holder.portraitMode !== "None" ? holder.portraitMode : null;
    if (translating) return mode ? h("span.mode", mode) : null;
    return h(`button.mini${mode ? "" : ".faint"}`, { type: "button", title: "How the portrait appears", onclick: (e) => pickMode(e.currentTarget, holder) }, "↔ ", mode ?? "appears");
  }

  async function pickPortrait(anchor, holder, speaker) {
    let who = speaker && data.characters.get(speaker)?.hasPortrait ? speaker : null;
    if (!who) {
      who = await pick(anchor, { title: "Whose portrait", items: characterItems().filter((it) => data.characters.get(it.value).hasPortrait) });
      if (!who) return;
    }
    const c = data.characters.get(who);
    const expressions = [...new Set([c.defaultExpression, ...(c.expressions ?? []).map((e) => e.id)].filter(Boolean))];
    const v = await pick(anchor, {
      title: `${displayName(who)}: expression`,
      items: [...expressions.map((e) => {
        const x = (c.expressions ?? []).find((y) => y.id === e);
        const icon = x?.portrait ? portraitPreview(ctx, layersOf(c, x), { size: "pick", blink: false }) : "🙂";
        return { value: `${who}.${e}`, label: e, icon, hint: e === c.defaultExpression ? "default" : "" };
      }), { value: "", label: carried.get(holder) ? `No cue (keeps ${carried.get(holder)})` : "No portrait", icon: "✕" }],
      current: holder.portrait ?? "",
    });
    if (v === undefined) return;
    edit(() => {
      if (v) holder.portrait = v;
      else {
        delete holder.portrait;
        delete holder.portraitMode;
      }
    });
  }

  async function pickMode(anchor, holder) {
    const v = await pick(anchor, {
      title: "How the portrait appears",
      items: [{ value: "None", label: "As it is", hint: "No animation", icon: "·" }, ...PORTRAIT_MODES.map(([value, hint]) => ({ value, label: value, hint, icon: "↔" }))],
      current: holder.portraitMode ?? "None",
    });
    if (v === undefined) return;
    edit(() => {
      if (v === "None") delete holder.portraitMode;
      else holder.portraitMode = v;
    });
  }

  // ---- Signals, flags, sounds -------------------------------------------------------------

  const formatSignal = (s) => [s.name, ...s.args].join("_");
  function setSignals(holder, signals) {
    const v = signals.map(formatSignal).join("%");
    if (v) holder.signal = v;
    else delete holder.signal;
  }

  // Moving a signal, the flag or the sound to another line (what: see chip-drag.js).
  function takeChip(holder, what) {
    if (what.type !== "signal") {
      const v = holder[what.type];
      delete holder[what.type];
      dropEmptyAction(holder);
      return v;
    }
    const all = rawSignals(holder);
    const [v] = all.splice(what.index, 1);
    if (all.length) holder.signal = all.join("%");
    else delete holder.signal;
    dropEmptyAction(holder);
    return v;
  }
  function putChip(holder, what, value, index) {
    if (what.type !== "signal") return void (holder[what.type] = value);
    const all = rawSignals(holder);
    all.splice(index ?? all.length, 0, value);
    holder.signal = all.join("%");
  }

  // An action whose last chip was moved away does nothing any more.
  function dropEmptyAction(n) {
    if (n.kind !== "action" || Object.keys(n).some((k) => k !== "kind" && k !== "lineId" && n[k])) return;
    const visit = (nodes) => {
      const i = nodes.indexOf(n);
      if (i >= 0) return void (nodes !== conv.body || nodes.length > 1 ? nodes.splice(i, 1) : null);
      for (const x of nodes) for (const o of [...(x.options ?? []), ...(x.cases ?? [])]) visit(o.body ?? []);
    };
    visit(conv.body);
  }

  function receiveChip(from, to, index) {
    const { view, holder, what } = from;
    if (view !== chipView) {
      const value = view.release(holder, what);
      edit(() => putChip(to, what, value, index));
      return toast("Moved from another section. Undo works per section: undo it in both.", "ok", 6000);
    }
    edit(() => {
      if (to !== holder) return putChip(to, what, takeChip(holder, what), index);
      const all = rawSignals(to);     // only their order
      const [v] = all.splice(what.index, 1);
      all.splice(index > what.index ? index - 1 : index, 0, v);
      to.signal = all.join("%");
    });
  }

  // The same from a chip's menu: to the nearest row above or below that can take it.
  function chipMoves(holder, what) {
    if (translating) return [];
    const all = holdersIn(root);
    const at = all.indexOf(holder);
    const go = (to, index) => () => {
      receiveChip({ view: chipView, holder, what }, to, index);
      if (to.lineId != null) reveal(to.lineId);
    };
    const free = (x) => !cannotTake(x, what);
    const up = all.slice(0, at).findLast(free);
    const down = all.slice(at + 1).find(free);
    return [
      { icon: "↑", label: "Move to the line above", hint: "Or drag it to any line", disabled: !up, run: up && go(up, null) },
      { icon: "↓", label: "Move to the line below", disabled: !down, run: down && go(down, 0) },
    ];
  }

  function flagLabel(flag) {
    const dot = flag.indexOf(".");
    return dot > 0 ? h("span", flag.slice(0, dot), " ", h("span.arg", flag.slice(dot + 1))) : flag;
  }

  // Mission_3 → the UI text "mission3" (what the mission panel shows), in the language picked.
  function missionText(s) {
    if (!s.name.startsWith("Mission")) return null;
    for (const key of [s.name + s.args.join(""), [s.name, ...s.args].join("_")]) {
      const t = data.text(key.toLowerCase(), loc);
      if (t) return t;
    }
    return null;
  }

  const argsOfKind = (s, kind) => (s.spec?.args ?? []).flatMap((a, i) => (a.kind === kind && s.args[i] ? s.args[i].split("&") : []));
  const spriteArgs = (s) => argsOfKind(s, "Sprite");
  const soundArgs = (s) => argsOfKind(s, "Sound");

  // Hovering a signal that shows pictures previews them.
  function signalHover(s, el) {
    const names = spriteArgs(s);
    return names.length ? hoverPreview(el, async () => h("div.hover-cut-ins", await Promise.all(names.map((n) => cutInImage(ctx, n))))) : el;
  }

  // The chips under a line, option or header. withPortrait: actions and headers pick a portrait here too.
  function chips(holder, withPortrait = false) {
    const out = [];
    const drags = (el, type, index) => (translating ? el : dragChip(el, chipView, holder, { type, index }));
    const signals = parseSignals(holder.signal, data.signals);
    signals.forEach((s, k) => out.push(drags(signalHover(s, h(`button.chip.signal${s.spec ? "" : ".unknown"}`, {
      type: "button", title: s.spec?.description ?? "Not a declared signal",
      onclick: (e) => {
        const anchor = e.currentTarget;
        menu(anchor, [
          ...conversationArgs(s, data).map((name) => ({ icon: "→", label: `Open ${name}`, run: () => { location.hash = convHref(name); } })),
          ...spriteArgs(s).map((name) => ({ icon: "👁", label: `Preview ${name}`, run: () => showCutIn(ctx, name) })),
          ...soundArgs(s).map((name) => ({ icon: "▶", label: `Play ${name}`, run: () => playSound(ctx, name).catch(fail) })),
          gameOf(s.name) ? { icon: "🎮", label: `Open mini game ${gameOf(s.name).id}`, hint: "Its settings: where it's played, what comes afterwards", run: () => openMiniGame(gameOf(s.name).id) } : null,
          !translating && canBeGame(s) ? { icon: "🎮", label: "Make a mini game started by it…", hint: "A new mini game with this as its start signal; you choose where it is played", run: () => makeMiniGame(s.name, anchor).catch(fail) } : null,
          translating ? null : { icon: "✎", label: "Change…", run: async () => {
            const changed = await chooseSignal(anchor, s);
            if (changed) edit(() => setSignals(holder, signals.map((x, j) => (j === k ? changed : x))));
          } },
          k > 0 && !translating ? { icon: "←", label: "Run earlier", run: () => edit(() => setSignals(holder, signals.map((x, j) => (j === k - 1 ? signals[k] : j === k ? signals[k - 1] : x)))) } : null,
          ...chipMoves(holder, { type: "signal", index: k }),
          translating ? null : { icon: "🗑", label: "Remove", danger: true, run: () => edit(() => setSignals(holder, signals.filter((_, j) => j !== k))) },
        ], s.spec?.description);
      },
    }, "⚡ ", s.name, s.args.map((a, j) => h("span.arg", { title: s.spec?.args?.[j]?.name ?? "" }, a)),
    missionText(s) ? h("span.chip-note", missionText(s)) : null)), "signal", k)));

    if (holder.flag) out.push(drags(h("button.chip.flag", {
      type: "button", title: "Sets this flag or state", disabled: translating,
      onclick: (e) => {
        const anchor = e.currentTarget;
        menu(anchor, [
          { icon: "✎", label: "Change…", run: async () => { const v = await pickFlag(anchor, holder.flag); if (v) edit(() => { holder.flag = v; }); } },
          ...chipMoves(holder, { type: "flag" }),
          { icon: "🗑", label: "Remove", danger: true, run: () => edit(() => { delete holder.flag; }) },
        ]);
      },
    }, "⚑ ", flagLabel(holder.flag)), "flag"));

    if (holder.sfx) out.push(drags(h("span.chip.sfx.split",
      h("button.chip-play", { type: "button", title: "Play", onclick: () => playSound(ctx, holder.sfx).catch(fail) }, "▶"),
      h("button.chip-label", {
      type: "button", title: isLoop(holder.sfx) ? "Plays a sound that loops until StopSound_ or the game's code stops it" : "Plays a sound", disabled: translating,
      onclick: (e) => {
        const anchor = e.currentTarget;
        menu(anchor, [
          { icon: "✎", label: "Change…", run: async () => { const v = await pickSound(anchor, holder.sfx); if (v) edit(() => { holder.sfx = v; }); } },
          ...chipMoves(holder, { type: "sfx" }),
          { icon: "🗑", label: "Remove", danger: true, run: () => edit(() => { delete holder.sfx; }) },
        ]);
      },
    }, "♪ ", holder.sfx)), "sfx"));

    if (withPortrait && holder.portrait) {
      out.push(portraitHover(h("button.chip", { type: "button", disabled: translating, title: "Portrait", onclick: (e) => pickPortrait(e.currentTarget, holder, holder.portrait.split(".")[0]) }, "🙂 ", holder.portrait), () => holder.portrait, null));
      out.push(modeButton(holder));
    }

    if (!translating) {
      out.push(h("button.chip.chip-add", { type: "button", title: "Add a signal, flag or sound", onclick: (e) => {
        const anchor = e.currentTarget;
        menu(anchor, [
          { icon: "⚡", label: "Signal…", hint: "Tells the game to do something", run: async () => {
            const s = await chooseSignal(anchor);
            if (s) edit(() => setSignals(holder, [...signals, s]));
          } },
          { icon: "⚑", label: "Set a flag or state…", hint: holder.flag ? "Already sets one (one per line)" : "", disabled: !!holder.flag, run: async () => {
            const v = await pickFlag(anchor);
            if (v) edit(() => { holder.flag = v; });
          } },
          { icon: "♪", label: "Play a sound…", hint: holder.sfx ? "Already plays one" : "", disabled: !!holder.sfx, run: async () => {
            const v = await pickSound(anchor);
            if (v) edit(() => { holder.sfx = v; });
          } },
          withPortrait && !holder.portrait ? { icon: "🙂", label: "Show a portrait…", run: () => pickPortrait(anchor, holder, null) } : null,
          holder.kind === "line" && holder.variable == null ? { icon: "🖼", label: "Show a picture…", hint: "A cut-in, icon or fullscreen picture, where the cursor is in the text", run: async () => {
            const name = await choosePicture(anchor);
            const chosen = name && (await pictureOptions(name, { cmd: "show" }));
            if (!chosen) return;
            // at the caret in the line's text (where it last was); with none yet, at the end
            const f = fields.get(holder.lineId);
            if (f) f.insertChip(chosen.cmd, chosen.param, f.lastSelection()?.end ?? f.atoms.length);
            else edit(() => { holder.text ??= {}; holder.text[src] = (holder.text[src] ?? "") + `[$${chosen.cmd}:${chosen.param}]`; }, { key: holder.lineId, at: "end" });
          } } : null,
          { icon: "⏳", label: "Wait…", ...quickHint("Wait", "Wait_: hides the text box for some seconds before this line"), run: async () => {
            const s = await pickWait();
            if (s) edit(() => setSignals(holder, [...signals, s]));
          } },
          { icon: "🔇", label: "Stop a sound…", ...quickHint("StopSound", "StopSound_: fades out a sound that loops until it is stopped"), run: async () => {
            const s = await pickStopSound(anchor);
            if (s) edit(() => setSignals(holder, [...signals, s]));
          } },
          ...(isTopdown(data.project) ? STAGE_DIRECTIONS.map(([icon, label, name, hint]) => ({ icon, label, ...quickHint(name, `${name}${data.signals.get(name)?.args?.length ? "_" : ""}: ${hint}`), run: async () => {
            const s = await fillSignal(anchor, name);
            if (s) edit(() => setSignals(holder, [...signals, s]));
          } })) : isOther(data.project) ? [] : [{ icon: "📍", label: "Go to a location…", ...quickHint("Go", "Go_: the player moves there"), run: async () => {
            const s = await pickGoTo(anchor);
            if (s) edit(() => setSignals(holder, [...signals, s]));
          } }]),
          { icon: "→", label: "Start the next conversation…", ...quickHint("Next", "Next_: starts after this one ends"), run: async () => {
            const s = await pickNext(anchor);
            if (s) edit(() => setSignals(holder, [...signals, s]));
          } },
        ]);
      } }, "＋"));
    }
    return out.length ? h("div.chips", out) : null;
  }

  // ---- Mini games: a signal that starts one ----------------------------------------------------

  const gameOf = (signal) => (data.project.miniGames ?? []).find((g) => g.startSignal === signal);

  function openMiniGame(id) {
    location.hash = `${ctx.base}/minigames`;
    revealOnPage(id);   // scrolls to the game's card once the page has drawn
  }

  // A signal not declared yet (or made in the tool) whose name says it starts a game: StartDialGame, StartGameDial…
  const canBeGame = (s) => !gameOf(s.name) && /start/i.test(s.name) && /game/i.test(s.name) && !s.args.length &&
    (!s.spec || s.spec.source === "StoryWriter");

  async function makeMiniGame(signal, anchor) {
    const p = data.project;
    const guess = signal.replace(/start/i, "").replace(/game/i, "").replace(/^_+|_+$/g, "") || signal;
    const id = await ask({ title: "New mini game", label: `Id (letters and digits). ${signal} starts it. Next: the location it is played in.`, value: guess,
      validate: validId(p.miniGames.map((m) => m.id), "a mini game") });
    if (!id) return;
    const playedAt = await askGameRoom(anchor, p);
    if (!playedAt) return;
    p.miniGames.push({ id, startSignal: signal, playerControl: "FreeMove", playedAt, followUps: [], code: true });
    const declared = p.signals.find((x) => x.name === signal);
    if (declared) { declared.source = "MiniGame"; declared.description = `Start mini game ${id}.`; }
    else p.signals.push({ name: signal, description: `Start mini game ${id}.`, source: "MiniGame" });
    session.projectChanged();
    toast(`Mini game ${id} made: set what comes afterwards on its page.`);
    render();
  }

  // ---- Pictures in the text: [$show:Name,0.3,pop] / [$showi:Name] / [$showf:Name,0,shake] ---------

  function choosePicture(anchor, current = null) {
    const items = (data.project.sprites ?? []).map((s) => ({ value: s, label: s, icon: "🖼" }));
    return pick(anchor, { title: "Picture", items, current, search: true, emptyText: "No pictures yet: add one on the Cut-ins page." });
  }

  // Cut-in, icon (no options) or fullscreen, fade-in time, pop out / shake. Resolves to { cmd, param } or null.
  async function pictureOptions(name, { cmd = "show", fade = null, pop = false, shake = false } = {}) {
    let kind = ["showi", "showf"].includes(cmd) ? cmd : "show";
    let fadeTouched = fade != null;
    const fadeInput = h("input.input", { type: "number", min: "0", step: "0.1", value: String(fade ?? PICTURE_FADE[kind] ?? PICTURE_FADE.show), style: "width: 6em",
      oninput: () => { fadeTouched = true; } });
    const popBox = h("input", { type: "checkbox", checked: pop });
    const shakeBox = h("input", { type: "checkbox", checked: shake });
    const fadeRow = h("label", "Fade in ", fadeInput, " seconds (0 = at once)");
    const popRow = h("label.check", popBox, " Pop out");
    const shakeRow = h("label.check", shakeBox, " Screen shake");
    const draw = () => {
      if (!fadeTouched && PICTURE_FADE[kind] != null) fadeInput.value = String(PICTURE_FADE[kind]);
      fadeRow.hidden = kind === "showi";
      popRow.hidden = kind !== "show";
      shakeRow.hidden = kind !== "showf";
    };
    const radio = (value, label) => h("label.check", h("input", { type: "radio", name: "picture-kind", value, checked: kind === value,
      onchange: () => { kind = value; draw(); } }), " ", label);
    draw();
    const body = h("div.picture-options",
      await cutInImage(ctx, name),
      h("div", radio("show", "Cut-in (center)"), "  ", radio("showi", "Icon (right)"), "  ", radio("showf", "Fullscreen")),
      fadeRow,
      popRow, shakeRow);
    const ok = await modal({ title: `Show ${name}`, body, actions: [{ label: "Cancel", value: false }, { label: "Insert", kind: "primary", value: true }] });
    if (!ok) return null;
    if (kind === "showi") return { cmd: kind, param: name };
    const seconds = Number(fadeInput.value);
    const fadeOut = fadeInput.value.trim() !== "" && Number.isFinite(seconds) && seconds >= 0 && seconds !== PICTURE_FADE[kind] ? seconds : null;
    return { cmd: kind, param: pictureParam({ name, fade: fadeOut, pop: kind === "show" && popBox.checked, shake: kind === "showf" && shakeBox.checked }) };
  }

  // Quick signals of a topdown game: what people and the camera do.
  const STAGE_DIRECTIONS = [
    ["❕", "Show an emote…", "Emote", "pops up above someone's head"],
    ["🚶", "Someone walks…", "Walk", "to something on the map, while the story goes on"],
    ["🎭", "Someone acts…", "Act", "one of the actions made on a character's topdown look, e.g. waving"],
    ["🎥", "Move the camera…", "CamTo", "to something on the map, and stay there"],
    ["↩", "Camera back to the player…", "CamBack", "also happens by itself once the player can move again"],
    ["⏭", "Wait until they're done", "WaitDone", "the story goes on once the walks, actions, emotes and camera moves before it are done"],
    ["👣", "Someone follows the player…", "Follow", "from now on, to other stages too"],
    ["✋", "Someone stops following…", "StopFollow", "and stays where they are"],
    ["🗺", "Go to a stage…", "GoStage", "the player arrives at one of its start points"],
  ];

  // Quick signals: Go_<location> and Next_<conversation>_<seconds>, offered when the game declares them.
  const quickHint = (name, hint) => (data.signals.has(name) ? { hint } : { hint: `The game has no ${name} signal`, disabled: true });

  async function pickGoTo(anchor) {
    const items = (data.project.locations ?? []).map((l) => ({ value: l.id, label: l.id, icon: "📍" }));
    const id = await pick(anchor, { title: "Go to", items, emptyText: "No locations yet: add one on the Locations page." });
    if (!id) return null;
    const ways = [
      { value: "Go", label: "Through black and back", hint: "Go_", icon: "📍" },
      { value: "GoBlack", label: "Stay black", hint: "GoBlack_: until a BlackIn_ signal", icon: "⬛" },
      { value: "GoBlackFor", label: "Stay black for some seconds…", hint: "GoBlackFor_: then it fades in", icon: "⏱" },
    ].filter((w) => data.signals.has(w.value));
    const way = ways.length > 1 ? await pick(anchor, { title: `Go to ${id}`, items: ways }) : "Go";
    if (!way) return null;
    if (way !== "GoBlackFor") return { name: way, args: [id], spec: data.signals.get(way) };
    const seconds = await ask({ title: `Go to ${id}`, label: "Seconds the screen stays black", value: "2",
      validate: (x) => (/^\d+(\.\d+)?$/.test(x.trim()) ? "" : "A number of seconds, e.g. 2.") });
    return seconds == null ? null : { name: way, args: [id, seconds.trim()], spec: data.signals.get(way) };
  }

  async function pickStopSound(anchor) {
    const all = data.project.sounds ?? [];
    const name = await pick(anchor, { title: "Stop a sound", search: true, items: [...all.filter(isLoop), ...all.filter((s) => !isLoop(s))].map((s) => ({ value: s, label: s, icon: isLoop(s) ? "🔁" : "♪" })) });
    if (!name) return null;
    const seconds = await ask({ title: `Stop ${name}`, label: "Seconds to fade out (0 = at once)", value: "1",
      validate: (x) => (/^\d+(\.\d+)?$/.test(x.trim()) ? "" : "A number of seconds, e.g. 1.") });
    return seconds == null ? null : { name: "StopSound", args: [name, seconds.trim()], spec: data.signals.get("StopSound") };
  }

  async function pickWait() {
    const seconds = await ask({ title: "Wait", label: "Seconds the text box stays hidden", value: "1",
      validate: (x) => (/^\d+(\.\d+)?$/.test(x.trim()) ? "" : "A number of seconds, e.g. 1.") });
    return seconds == null ? null : { name: "Wait", args: [seconds.trim()], spec: data.signals.get("Wait") };
  }

  async function pickNext(anchor) {
    const group = (c) => data.sceneNames.get(c.scene) ?? String(c.scene);
    const items = data.conversations.map((c) => c.data).filter((c) => c.name !== conv.name)
      .map((c) => ({ value: c.name, label: c.name, group: group(c) }));
    const name = await pick(anchor, { title: "Start next", items, search: true });
    if (!name) return null;
    const delay = await ask({ title: "Start next", label: `Seconds before ${name} starts`, value: "2",
      validate: (x) => (/^\d+(\.\d+)?$/.test(x.trim()) ? "" : "A number of seconds, e.g. 2.") });
    return delay == null ? null : { name: "Next", args: [name, delay.trim()], spec: data.signals.get("Next") };
  }

  const sourceGroup = (source) => (source === "MiniGame" ? "Mini games" : (source ?? "Other").replace(/(Dialogue)?Commands$/, "") || "Other");

  async function chooseSignal(anchor, current) {
    const items = [...data.signals.values()]
      .map((s) => ({ value: s.name, label: s.name, hint: (s.description ?? "") + (s.args?.length ? `  (${s.args.map((a) => a.name).join(", ")})` : ""), group: sourceGroup(s.source), icon: "⚡" }))
      .sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
    const name = await pick(anchor, { title: "Signal", items, current: current?.name, search: true });
    return name ? fillSignal(anchor, name, current) : null;
  }

  // Asks for a signal's arguments, one after the other.
  async function fillSignal(anchor, name, current) {
    const spec = data.signals.get(name);
    const args = [];
    for (const [i, arg] of (spec.args ?? []).entries()) {
      const v = await chooseArg(anchor, arg, current?.name === name ? current.args[i] : undefined, `${name}: ${arg.name}`, args[i - 1]);
      if (v == null) return null;
      args.push(v);
    }
    return { name, args, spec };
  }

  // Someone or something on a stage's map, the stages this conversation plays in first. Signals are split at "_".
  const MARKER_ICONS = { Object: "💬", Door: "🚪", Area: "▦", StartPoint: "⚐", Spot: "＋" };
  function pickMarker(anchor, title, current, { player = true, only = () => true } = {}) {
    const here = stagesOfConversation(data, conv.name);
    const found = markersOf(data).filter(only);
    const items = [...found.filter((m) => here.has(m.stage)), ...found.filter((m) => !here.has(m.stage))].map((m) => ({
      value: m.id, label: m.id, icon: m.walks ? "🚶" : MARKER_ICONS[m.kind] ?? "•", group: here.has(m.stage) ? `${m.stage} (plays here)` : m.stage,
      hint: m.id.includes("_") ? "Signals can't name an Id with _ in it: change it in Unity" : m.name ?? "", disabled: m.id.includes("_") }));
    if (player) items.unshift({ value: PLAYER, label: PLAYER, icon: "🙂", hint: "The one being played" });
    return pick(anchor, { title, items, current, search: true, custom: (t) => (/[_%\s]/.test(t) ? undefined : t),
      placeholder: "Pick, or type an Id", emptyText: "Nothing here has that Id. Press Enter to use it anyway." });
  }

  async function chooseArg(anchor, arg, current, title = arg.name, before = undefined) {
    const fromList = (values, icon) => pick(anchor, { title, items: values.map((v) => ({ value: v, label: v, icon })), current, search: true });
    if (arg.values?.length) return fromList(arg.values, "•");
    switch (arg.kind) {
      case "Location": return fromList((data.project.locations ?? []).map((l) => l.id), "📍");
      case "StoryScene": return fromList((data.project.storyScenes ?? []).map((s) => s.id), "🎬");
      case "Stage": return fromList((data.project.stages ?? []).map((s) => s.id), "🗺");
      case "StartPoint": return pickMarker(anchor, title, current, { player: false, only: (m) => m.stage === before && m.kind === "StartPoint" });
      case "Marker": return pickMarker(anchor, title, current);
      case "Walker": return pickMarker(anchor, title, current, { only: (m) => (knowsWalkers(data) ? m.walks : m.kind === "Object") });
      case "Action": {
        const look = lookOfMarker(data, before);
        return pick(anchor, { title, current, search: true, items: [
          ...ownActionNames(data.project).map((v) => ({ value: v, label: v, icon: "🎭", hint: look && !hasAction(look, v) ? `${before} has no pictures for it yet` : "" })),
          { value: "Idle", label: "Idle", icon: "🧍", hint: "Stops the action: stands normally again" },
        ] });
      }
      case "Choice": return pick(anchor, { title, items: choiceItems(data, arg.from).map((c) => ({ ...c, value: String(c.value) })), current, search: true, emptyText: "Unity hasn't sent any yet.",
        custom: choicesOf(data, arg.from) ? undefined : (t) => (/[_%]/.test(t) ? undefined : t) });
      case "Emote": return fromList(emotesOf(data), "❕");
      case "Sound": return fromList(data.project.sounds ?? [], "♪");
      case "Sprite": return fromList(data.project.sprites ?? [], "🖼");
      case "Conversation": {
        const prefix = arg.prefix ?? "";
        const names = data.conversations.map((c) => c.data.name).filter((n) => n.startsWith(prefix)).sort();
        return pick(anchor, { title, items: names.map((n) => ({ value: n.slice(prefix.length), label: n, icon: "💬" })), current, search: true });
      }
      case "Number":
      case "WholeNumber": {
        const re = arg.kind === "Number" ? /^-?\d+(\.\d+)?$/ : /^-?\d+$/;
        return pick(anchor, { title: `${title} (${arg.kind === "Number" ? "a number" : "a whole number"})`, items: [], current, custom: (t) => (re.test(t) ? t : undefined), placeholder: "Type a number, then Enter", emptyText: "Type a number, then Enter." });
      }
      default:
        return pick(anchor, { title, items: [], current, custom: (t) => (/[_%]/.test(t) ? undefined : t), placeholder: "Type, then Enter", emptyText: "Type, then Enter." });
    }
  }

  function flagItems() {
    const items = data.project.flags.map((f) => ({ value: f.name, label: f.name, hint: f.note || "", group: "Flags", icon: "⚑" }));
    for (const s of data.project.states) for (const v of s.values) items.push({ value: `${s.category}.${v}`, label: `${s.category} → ${v}`, hint: s.note || "", group: "States", icon: "◆" });
    return items;
  }

  const pickFlag = (anchor, current) => pick(anchor, { title: "Flag or state", items: flagItems(), current, search: true });
  const pickSound = (anchor, current) => pick(anchor, { title: "Sound", items: (data.project.sounds ?? []).map((s) => ({ value: s, label: s, icon: "♪" })), current, search: true });

  // ---- Actions ----------------------------------------------------------------------------

  function actionCard(n, nodes, i) {
    const el = h(`div.action.edit${translating ? ".faint" : ""}`, { dataset: { line: n.lineId } },
      h("span.action-icon", { title: "An action: no text box" }, "⚙"),
      chips(n, true) ?? h("span.dim", "(nothing)"),
      n.end ? h("span.end-badge", "■ ends here") : null,
      translating ? null : moreButton((e) => nodeMenu(e.currentTarget, n, nodes, i)));
    return mark(takesChips(el, n), n.lineId);
  }

  // ---- Choices and conditions -------------------------------------------------------------

  const branchColor = (value) => ({ "--h": branchHue(value) });

  function groupEl(n, nodes, i) {
    const isChoice = n.kind === "choice";
    n.header ??= {};
    n.options ??= [];
    const headRow = h("div.group-head",
      h("span.group-icon", isChoice ? "⑂" : "?"),
      h("span", isChoice ? "The player chooses" : "The game checks these in order and plays the first that's true"),
      chips(n.header, true),
      translating ? null : moreButton((e) => nodeMenu(e.currentTarget, n, nodes, i)));
    mark(takesChips(headRow, n.header), n.lineId);
    return h(`div.group.${isChoice ? "choice" : "condition"}`, { dataset: { line: n.lineId } },
      n.header.text ? lineCard(n.header, { key: `h${n.lineId}`, header: true }) : null,
      headRow,
      h("div.branches",
        n.options.map((o, k) => optionColumn(n, o, k, isChoice)),
        translating ? null : h("button.branch-add", { type: "button", onclick: () => addOption(n) }, isChoice ? "＋ Option" : "＋ Branch")),
      h("div.join", "↓ then the conversation continues here"));
  }

  function optionColumn(n, o, k, isChoice) {
    const headBits = isChoice
      ? h("div.option-edit",
          h("span.option-num", k + 1),
          h("div.option-field", sourceRef(o), textField(o.lineId, o, "What the player picks…", null)),
          o.speaker ? h("span.said-by", { title: "Shown in the log as said by" }, displayName(o.speaker)) : null)
      : h("button.condition-btn", { type: "button", disabled: translating, title: o.when ?? "", onclick: () => editCondition(n, o, k) },
          o.when?.trim() ? (o.when.trim() === "else" ? "Otherwise" : "If " + describeCondition(o.when)) : "Pick a condition…");
    const head = h("div.branch-head",
      h("div.branch-head-row", headBits, translating ? null : moreButton((e) => optionMenu(e.currentTarget, n, o, k, isChoice))),
      chips(o));
    takesChips(head, o);
    return mark(h("div.branch", { style: branchColor(o.value), dataset: { line: o.lineId } },
      head,
      h("div.branch-body", list(o.body ??= [], 1))), o.lineId);
  }

  function addOption(n) {
    const isChoice = n.kind === "choice";
    const value = String(Math.max(0, ...n.options.map((o) => parseInt(o.value, 10) || 0)) + 1);
    const o = isChoice
      ? { lineId: session.newLineId(conv.scene), value, text: { [src]: "" }, body: [] }
      : { lineId: session.newLineId(conv.scene), value, when: "", body: [] };
    const at = !isChoice && n.options.at(-1)?.when?.trim() === "else" ? n.options.length - 1 : n.options.length;
    edit(() => n.options.splice(at, 0, o), isChoice
      ? { key: o.lineId, at: "start" }
      : { key: o.lineId, then: (el) => el?.querySelector(".condition-btn")?.click() });
  }

  function optionMenu(anchor, n, o, k, isChoice) {
    const swap = (d) => edit(() => n.options.splice(k + d, 0, ...n.options.splice(k, 1)));
    return menu(anchor, [
      { icon: "←", label: "Move left", disabled: k === 0, run: () => swap(-1) },
      { icon: "→", label: "Move right", disabled: k === n.options.length - 1, run: () => swap(1) },
      isChoice ? { icon: "👤", label: o.speaker ? `Said by ${displayName(o.speaker)}…` : "Who says it…", hint: "Shown in the log", run: async () => {
        const v = await pick(anchor, { title: "In the log, the option is said by", items: [{ value: "", label: "Nobody", icon: avatar("") }, ...characterItems()], current: o.speaker ?? "" });
        if (v !== undefined) edit(() => { if (v) o.speaker = v; else delete o.speaker; });
      } } : null,
      { icon: "🗑", label: isChoice ? "Delete option" : "Delete branch", danger: true, disabled: n.options.length <= 1, run: async () => {
        const inside = o.body?.length ?? 0;
        if (inside && !(await confirm("Delete", `This also deletes the ${inside} line${inside === 1 ? "" : "s"} in it. (You can undo it.)`, "Delete", true))) return;
        edit(() => n.options.splice(k, 1));
      } },
    ]);
  }

  async function editCondition(n, o, k) {
    const v = await conditionDialog(o.when, k === n.options.length - 1);
    if (v != null && v !== o.when) edit(() => { o.when = v; });
  }

  // A condition built from rows: [is / is not] [flag or state], all or any of them; or "Otherwise".
  function conditionDialog(when, isLast) {
    return new Promise((resolve) => {
      const c = (when ?? "").trim();
      const mixed = c.includes("|") && c.includes("%");
      let otherwise = c === "else";
      let any = c.includes("|");
      const rows = !c || otherwise || mixed ? [] : c.split(any ? "|" : "%").map((p) => {
        const t = p.trim();
        return t.startsWith("!") ? { not: true, value: t.slice(1).trim() } : { not: false, value: t };
      });
      if (!rows.length) rows.push({ not: false, value: "" });
      let raw = mixed ? c : null;

      const error = h("p.bad.small");
      const body = h("div.cond");
      const draw = () => {
        body.replaceChildren(
          h("label.radio", h("input", { type: "radio", name: "cmode", checked: !otherwise, onchange: () => { otherwise = false; draw(); } }), " When…"),
          otherwise ? null : raw != null
            ? h("div.cond-raw", h("p.hint", "This condition mixes “all” and “any”; edit it as text: ! = not, % = and, | = or."),
                h("input.input", { value: raw, oninput: (e) => (raw = e.target.value) }))
            : h("div.cond-rows",
                rows.length > 1 ? h("div.cond-match", "Play this branch when ",
                  h("select.input", { onchange: (e) => (any = e.target.value === "any") },
                    h("option", { value: "all", selected: !any }, "all of these are true"),
                    h("option", { value: "any", selected: any }, "any of these is true"))) : null,
                rows.map((r, i) => h("div.cond-row",
                  h("select.input", { onchange: (e) => (r.not = e.target.value === "not") },
                    h("option", { value: "is", selected: !r.not }, "is"), h("option", { value: "not", selected: r.not }, "is not")),
                  h(`button.btn.cond-value${r.value ? "" : ".faint"}`, { type: "button", onclick: async (e) => {
                    const v = await pickFlag(e.currentTarget, r.value);
                    if (v) { r.value = v; draw(); }
                  } }, r.value ? flagLabel(r.value) : "Pick a flag or state…"),
                  rows.length > 1 ? h("button.mini", { type: "button", title: "Remove", onclick: () => { rows.splice(i, 1); draw(); } }, "✕") : null)),
                h("button.btn.small-btn", { type: "button", onclick: () => { rows.push({ not: false, value: "" }); draw(); } }, "＋ Another")),
          h("label.radio", h("input", { type: "radio", name: "cmode", checked: otherwise, onchange: () => { otherwise = true; draw(); } }),
            " Otherwise", h("span.hint", isLast ? " (when no branch before this one played)" : " (should be the last branch)")),
          error);
      };
      const finish = (v) => {
        d.close();
        d.remove();
        resolve(v);
      };
      const save = () => {
        if (otherwise) return finish("else");
        if (raw != null) return finish(raw.trim());
        const filled = rows.filter((r) => r.value);
        if (!filled.length) {
          error.textContent = "Pick a flag or state, or choose Otherwise.";
          return;
        }
        finish(filled.map((r) => (r.not ? "!" : "") + r.value).join(any ? "|" : "%"));
      };
      const d = h("dialog.modal", h("h2", "Condition"), body,
        h("div.modal-actions", h("button.btn", { type: "button", onclick: () => finish(null) }, "Cancel"), h("button.btn.primary", { type: "button", onclick: save }, "OK")));
      d.addEventListener("cancel", (e) => { e.preventDefault(); finish(null); });
      draw();
      document.body.append(d);
      d.showModal();
    });
  }

  // ---- Lines that depend on an earlier branch ---------------------------------------------

  // What a case of a "branch on" means: the option of the choice or condition before it with that value.
  function caseLabel(nodes, i, value) {
    for (let k = i - 1; k >= 0; k--) {
      const g = nodes[k];
      if (g.kind !== "choice" && g.kind !== "condition") continue;
      const o = g.options?.find((x) => x.value === value);
      if (!o) break;
      if (g.kind === "choice") return `If “${o.text?.[loc] || o.text?.[src] || `option ${value}`}” was picked`;
      return o.when?.trim() === "else" ? "Otherwise (none of the conditions before)" : `If ${describeCondition(o.when) || `branch ${value}`}`;
    }
    return `If branch ${value} (set by what started this conversation)`;
  }

  function branchOnEl(n, nodes, i) {
    return h("div.group.branch-on",
      h("div.group-head", h("span.group-icon", "↳"), h("span", "Depends on the option or branch picked earlier"),
        translating ? null : moreButton((e) => nodeMenu(e.currentTarget, n, nodes, i))),
      h("div.branches", (n.cases ?? []).map((c) => h("div.branch", { style: branchColor(c.value) },
        h("div.branch-head", h("span.condition", caseLabel(nodes, i, c.value))),
        h("div.branch-body", list(c.body ??= [], 1))))),
      h("div.join", "↓ then the conversation continues here"));
  }

  // a new conversation: start writing straight away
  const first = conv.body[0];
  if (!translating && conv.body.length === 1 && first?.kind === "line" && !first.text?.[src]) focusAfter = { key: first.lineId };
  const api = {
    root, entry, applyColor, insertCommand, insertMenu, render,
    focusField: (key, at) => fields.get(key)?.focus(at),
    // an earlier section changed: where this one starts may have too
    placed(starts) {
      start = starts.get(conv.name) ?? null;
      const badge = root.querySelector(".section-info .place-badge, .section-info .place-unknown, .section-info .start-badge");
      const now = startBadge();
      if (badge && now) badge.replaceWith(now);
      applyPlaces();
    },
  };
  if (part) for (const type of ["pointerdown", "focusin"]) root.addEventListener(type, () => part.activate(api), true);
  render();
  if (startLine) setTimeout(() => reveal(startLine), 50);
  return api;
}
