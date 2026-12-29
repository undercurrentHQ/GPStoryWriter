// The world: a map of the locations (rooms) with each room's background, ambience, move arrows and arrival rules,
// and the mini games. Every change saves itself; Unity's sync builds the assets (a new room gets an empty prefab).
import { h, fail, toast } from "../dom.js";
import { pick, menu, ask, confirm } from "../pickers.js";
import { describeCondition } from "../markup.js";
import { parseSignals, isTopdown, isOther } from "../project.js";
import { mediaUrl } from "../media.js";
import { roomOrder } from "../places.js";
import { imageSlot, soundButton } from "./media-ui.js";
import { textField, setText, toggle, codeToggle, pickerButton, convLink, validId } from "./content.js";
import { roomSection } from "./room.js";

const projectChanged = (ctx) => ctx.session.projectChanged();

const SIDES = [["left", "←"], ["right", "→"], ["up", "↑"], ["down", "↓"]];
const STEP = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const labelKey = (id) => "location_" + id.toLowerCase();

let selectedRoom = null;

// Opens the Locations page on this room (from a conversation's line).
export function openRoom(ctx, id) {
  selectedRoom = id;
  location.hash = `${ctx.base}/locations`;
}

// ---- Map layout -----------------------------------------------------------------------------------

// Grid places from the move arrows: going right from a room puts the next one right of it, and so on. Rooms not linked
// to the others start a new block below, in the order the story first shows them (order: every location's Id); a taken
// place pushes a room further the same way.
export function layoutMap(p, order) {
  const byId = new Map(p.locations.map((l) => [l.id, l]));
  const links = new Map(p.locations.map((l) => [l.id, []]));
  for (const l of p.locations) {
    for (const [side] of SIDES) {
      const to = l.neighbors?.[side];
      if (!to || !byId.has(to)) continue;
      const [dx, dy] = STEP[side];
      links.get(l.id).push([to, dx, dy]);
      links.get(to).push([l.id, -dx, -dy]);
    }
  }

  const pos = new Map();
  let taken = new Set();   // places taken in the block being laid out (its own coordinates)
  const place = (id, x, y, dx = 1, dy = 0) => {
    while (taken.has(`${x},${y}`)) {
      x += dx || 0;
      y += dy || (dx ? 0 : 1);
    }
    pos.set(id, { x, y });
    taken.add(`${x},${y}`);
  };

  let top = 0;
  for (const seed of order) {
    if (pos.has(seed)) continue;
    taken = new Set();
    place(seed, 0, 0);
    const queue = [seed];
    const block = [seed];
    while (queue.length) {
      const id = queue.shift();
      const { x, y } = pos.get(id);
      for (const [to, dx, dy] of links.get(id)) {
        if (pos.has(to)) continue;
        place(to, x + dx, y + dy, dx, dy);
        queue.push(to);
        block.push(to);
      }
    }
    // shift the block so it starts at column 0 and below the blocks before it
    const minX = Math.min(...block.map((id) => pos.get(id).x));
    const minY = Math.min(...block.map((id) => pos.get(id).y));
    for (const id of block) {
      const q = pos.get(id);
      q.x -= minX;
      q.y += top - minY;
    }
    top = Math.max(...block.map((id) => pos.get(id).y)) + 1;
  }
  return pos;
}

function mapView(ctx, onPick) {
  const p = ctx.data.project;
  const pos = layoutMap(p, roomOrder(ctx.data));
  const W = 150, H = 96, GX = 46, GY = 40;
  const cols = Math.max(1, ...[...pos.values()].map((q) => q.x + 1));
  const rows = Math.max(1, ...[...pos.values()].map((q) => q.y + 1));
  const width = cols * (W + GX), height = rows * (H + GY);
  const center = (id) => {
    const q = pos.get(id);
    return [q.x * (W + GX) + W / 2 + GX / 2, q.y * (H + GY) + H / 2 + GY / 2];
  };

  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("width", width);
  svg.setAttribute("height", height);
  svg.classList.add("map-lines");
  svg.innerHTML = `<defs><marker id="arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="currentColor"/></marker></defs>`;
  const drawn = new Set();
  for (const l of p.locations) {
    for (const [side] of SIDES) {
      const to = l.neighbors?.[side];
      if (!to || !pos.has(to) || drawn.has(`${to}>${l.id}`)) continue;
      drawn.add(`${l.id}>${to}`);
      const back = Object.values(p.locations.find((x) => x.id === to)?.neighbors ?? {}).includes(l.id);
      const [x1, y1] = center(l.id);
      const [x2, y2] = center(to);
      // stop at the room's edge
      const t = (x, y, ox, oy) => {
        const dx = ox - x, dy = oy - y;
        const s = Math.min(Math.abs(dx) > 0 ? (W / 2 + 4) / Math.abs(dx) : Infinity, Math.abs(dy) > 0 ? (H / 2 + 4) / Math.abs(dy) : Infinity);
        return [x + dx * s, y + dy * s];
      };
      const [ax, ay] = t(x1, y1, x2, y2);
      const [bx, by] = t(x2, y2, x1, y1);
      const line = document.createElementNS(svgNs, "line");
      Object.entries({ x1: ax, y1: ay, x2: bx, y2: by }).forEach(([k, v]) => line.setAttribute(k, v));
      if (!back) {
        line.setAttribute("marker-end", "url(#arrowhead)");
        line.classList.add("one-way");
      }
      svg.append(line);
    }
  }

  const rooms = p.locations.map((l) => {
    const q = pos.get(l.id);
    const img = h("img", { alt: "", hidden: true });
    if (l.picture) mediaUrl(ctx.data, l.picture).then((url) => { if (url) { img.src = url; img.hidden = false; } }, () => {});
    const label = ctx.data.uiText.strings[labelKey(l.id)]?.[ctx.locale];
    return h(`button.room${selectedRoom === l.id ? ".on" : ""}`, {
      type: "button", title: label && label !== l.id ? `${l.id} (${label})` : l.id,
      style: { left: `${q.x * (W + GX) + GX / 2}px`, top: `${q.y * (H + GY) + GY / 2}px`, width: `${W}px`, height: `${H}px` },
      onclick: () => onPick(l.id),
    }, img, h("span.room-name", l.id),
    h("span.room-badges", l.ambience ? h("span", { title: `Ambience: ${l.ambience}` }, "♪") : null,
      l.arrivalRules?.length ? h("span", { title: `${l.arrivalRules.length} arrival rule(s)` }, `⚑${l.arrivalRules.length}`) : null,
      l.is2D ? h("span", { title: "A 2D scene" }, "2D") : null));
  });

  return h("div.world-map", h("div.map-canvas", { style: { width: `${width}px`, height: `${height}px` } }, svg, rooms));
}

// ---- Rules ------------------------------------------------------------------------------------------

const KINDS = [
  ["Flag", "flag or state"], ["ConversationRead", "read the conversation"], ["Item", "has the item"], ["StoryScene", "in the story scene"],
];

export function describeWhen(when) {
  const req = when?.requirements ?? [];
  if (!req.length) return "always";
  return req.map((q) => {
    const not = q.not ? "not " : "";
    switch (q.kind) {
      case "ConversationRead": return `${not}read ${q.value}`;
      case "StoryScene": return `${q.not ? "not " : ""}in ${q.value}`;
      case "Item": return `${q.not ? "doesn't have" : "has"} ${q.value}`;
      case "State": return `${not}${describeCondition(q.value)}`;
      default: return `${not}${q.value}`;
    }
  }).join(when.match === "Any" ? " or " : " and ");
}

function flagItems(p) {
  const items = p.flags.map((f) => ({ value: f.name, label: f.name, hint: f.note || "", group: "Flags", icon: "⚑" }));
  for (const s of p.states) for (const v of s.values) items.push({ value: `${s.category}.${v}`, label: `${s.category} → ${v}`, hint: s.note || "", group: "States", icon: "◆" });
  return items;
}

const kindsOf = (ctx) => (isTopdown(ctx.data.project) ? KINDS.map(([k, label]) => [k, k === "StoryScene" ? "in the stage" : label]) : isOther(ctx.data.project) ? KINDS.filter(([k]) => k !== "StoryScene") : KINDS);

function valueItems(ctx, kind) {
  const p = ctx.data.project;
  switch (kind) {
    case "ConversationRead": return [...ctx.data.byName.keys()].sort().map((n) => ({ value: n, label: n, icon: "💬" }));
    case "Item": return p.items.map((i) => ({ value: i.id, label: i.id, icon: "◇" }));
    case "StoryScene": return isTopdown(p) ? p.stages.map((s) => ({ value: s.id, label: s.id, icon: "🗺" })) : p.storyScenes.map((s) => ({ value: s.id, label: s.id, icon: "🎬" }));
    default: return flagItems(p);
  }
}

// When a rule applies: rows of [is / is not] [kind] [value], all or any of them. Resolves with the condition or null.
export function whenDialog(ctx, when) {
  return new Promise((resolve) => {
    const rows = (when?.requirements ?? []).map((r) => ({ ...r, kind: r.kind === "State" ? "Flag" : r.kind }));
    let any = when?.match === "Any";
    const body = h("div.cond");
    const draw = () => {
      body.replaceChildren(h("div",
        rows.length ? null : h("p.hint", "No requirements: the rule always applies."),
        rows.length > 1 ? h("div.cond-match", "When ",
          h("select.input", { onchange: (e) => (any = e.target.value === "any") },
            h("option", { value: "all", selected: !any }, "all of these are true"),
            h("option", { value: "any", selected: any }, "any of these is true"))) : null,
        rows.map((r, i) => h("div.cond-row",
          h("select.input", { onchange: (e) => (r.not = e.target.value === "not") },
            h("option", { value: "is", selected: !r.not }, "is"), h("option", { value: "not", selected: r.not }, "is not")),
          h("select.input", { onchange: (e) => { r.kind = e.target.value; r.value = ""; draw(); } },
            kindsOf(ctx).map(([k, label]) => h("option", { value: k, selected: r.kind === k }, label))),
          h(`button.btn.cond-value${r.value ? "" : ".faint"}`, { type: "button", onclick: async (e) => {
            const v = await pick(e.currentTarget, { title: kindsOf(ctx).find(([k]) => k === r.kind)[1], items: valueItems(ctx, r.kind), current: r.value, search: true });
            if (v) { r.value = v; draw(); }
          } }, r.value || "Pick…"),
          h("button.mini", { type: "button", title: "Remove", onclick: () => { rows.splice(i, 1); draw(); } }, "✕"))),
        h("button.btn.small-btn", { type: "button", onclick: () => { rows.push({ kind: "Flag", not: false, value: "" }); draw(); } }, "＋ Requirement")));
    };
    const finish = (v) => {
      d.close();
      d.remove();
      resolve(v);
    };
    const save = () => finish({
      match: any ? "Any" : "All",
      requirements: rows.filter((r) => r.value).map((r) => ({ kind: r.kind === "Flag" && r.value.includes(".") ? "State" : r.kind, not: !!r.not, value: r.value })),
    });
    const d = h("dialog.modal", h("h2", "When"), body,
      h("div.modal-actions", h("button.btn", { type: "button", onclick: () => finish(null) }, "Cancel"), h("button.btn.primary", { type: "button", onclick: save }, "OK")));
    d.addEventListener("cancel", (e) => { e.preventDefault(); finish(null); });
    draw();
    document.body.append(d);
    d.showModal();
  });
}

// An editable first-match rule list (arrival rules). onChange() after every edit. extra(rule): more fields for a rule;
// keep(rules): writes the list where it belongs before onChange; presentation: false where no script stages them.
export function ruleList(ctx, rules, onChange, { extra = () => null, keep = null, presentation = true } = {}) {
  const conversations = () => [...ctx.data.byName.keys()].sort().map((n) => ({ value: n, label: n }));
  const change = () => {
    keep?.(rules);
    onChange();
    ctx.redraw();
  };
  return h("div.rule-list",
    rules.length ? h("ol.rules.edit", rules.map((r, i) => h("li.rule-row",
      h("button.btn.cond-value", { type: "button", title: "When this rule applies", onclick: async () => {
        const v = await whenDialog(ctx, r.when);
        if (v) { r.when = v; change(); }
      } }, r.when?.requirements?.length ? `${i ? "else if" : "if"} ${describeWhen(r.when)}` : i ? "otherwise" : "always"),
      extra(r),
      h("span.dim", "→"),
      pickerButton(r.conversation, "pick a conversation…", (a) => pick(a, { title: "Conversation", items: conversations(), current: r.conversation, search: true })
        .then((v) => { if (v) { r.conversation = v; change(); } })),
      r.conversation && ctx.data.byName.has(r.conversation) ? convLink(ctx, r.conversation) : null,
      toggle("once", r.once !== false, (v) => { r.once = v; change(); }, "Only while the conversation is unread"),
      toggle("log", r.addToLog !== false, (v) => { r.addToLog = v; change(); }, "Its lines go to the dialogue log"),
      r.presentation ? h("span.chip", { title: `Staged by the ${isTopdown(ctx.data.project) ? "stage" : "location"}'s script` }, "🎭 ", r.presentation) : null,
      h("span.spacer"),
      h("button.mini", { type: "button", title: "More", onclick: (e) => menu(e.currentTarget, [
        i > 0 ? { icon: "↑", label: "Check earlier", run: () => { [rules[i - 1], rules[i]] = [rules[i], rules[i - 1]]; change(); } } : null,
        i < rules.length - 1 ? { icon: "↓", label: "Check later", run: () => { [rules[i + 1], rules[i]] = [rules[i], rules[i + 1]]; change(); } } : null,
        !presentation ? null : { icon: "🎭", label: r.presentation ? "Change the presentation key…" : "Presentation key…", run: async () => {
          const v = await ask({ title: "Presentation key", label: `Staged by the ${isTopdown(ctx.data.project) ? "stage" : "location"}'s script (PresentConversation). Empty: none.`, value: r.presentation ?? "" });
          if (v == null) return;
          if (v.trim()) r.presentation = v.trim();
          else delete r.presentation;
          change();
        } },
        { icon: "🗑", label: "Remove rule", danger: true, run: () => { rules.splice(i, 1); change(); } },
      ]).catch(fail) }, "⋯")))) : h("p.dim", "None."),
    h("button.btn.small-btn", { type: "button", onclick: async (e) => {
      const v = await pick(e.currentTarget, { title: "Conversation to start", items: conversations(), search: true });
      if (!v) return;
      rules.push({ when: { match: "All", requirements: [] }, conversation: v, once: true, addToLog: true });
      change();
    } }, "＋ Rule"));
}

// ---- Locations ---------------------------------------------------------------------------------------

// Conversations whose signals name a location (Go_Id and other Location arguments).
function locationUses(ctx, id) {
  const found = new Set();
  const check = (value, name) => {
    for (const s of parseSignals(value, ctx.data.signals)) {
      (s.spec?.args ?? []).forEach((a, i) => { if (a.kind === "Location" && s.args[i] === id) found.add(name); });
    }
  };
  const walk = (list, name) => {
    for (const n of list ?? []) {
      check(n.signal, name);
      if (n.header) check(n.header.signal, name);
      for (const o of n.options ?? []) {
        check(o.signal, name);
        walk(o.body, name);
      }
      for (const c of n.cases ?? []) walk(c.body, name);
    }
  };
  for (const c of ctx.data.conversations) walk(c.data.body, c.data.name);
  return found;
}

export function locations(root, ctx) {
  const p = ctx.data.project;
  if (!p.locations.some((l) => l.id === selectedRoom)) selectedRoom = p.storyScenes[0]?.firstLocation ?? p.locations[0]?.id ?? null;
  const select = (id) => {
    selectedRoom = id;
    ctx.redraw();
  };

  async function addLocation(anchor) {
    const kind = await pick(anchor, { title: "New location", items: [
      { value: "room", label: "Room", hint: "A background picture with clickable things, edited here", icon: "🖼" },
      { value: "2d", label: "2D scene", hint: "A world built in Unity (walking, a street…); its picture here is only for the Story Writer", icon: "🎮" },
    ] });
    if (!kind) return;
    const id = await ask({ title: kind === "2d" ? "New 2D scene" : "New room", label: "Id (letters and digits, kept for good once saves exist)", validate: validId(p.locations.map((l) => l.id), "a location") });
    if (!id) return;
    p.locations.push({ id, is2D: kind === "2d", neighbors: {}, arrivalRules: [] });
    setText(ctx, labelKey(id), p.sourceLocale, id);
    projectChanged(ctx);
    select(id);
  }

  async function deleteLocation(l) {
    const blockers = [
      ...p.storyScenes.filter((s) => s.firstLocation === l.id).map((s) => `story scene ${s.id} starts there`),
      ...p.miniGames.filter((m) => m.playedAt === l.id || (m.followUps ?? []).some((f) => f.location === l.id)).map((m) => `mini game ${m.id}`),
      ...[...locationUses(ctx, l.id)].map((n) => `conversation ${n}`),
      ...p.signals.filter((s) => s.location === l.id).map((s) => `signal ${s.name} is used in it`),
    ];
    if (blockers.length) return toast(`${l.id} is still used: ${blockers.join(", ")}.`, "bad", 6000);
    const into = p.locations.filter((x) => Object.values(x.neighbors ?? {}).includes(l.id));
    if (!(await confirm("Delete location", `Delete ${l.id}?${into.length ? ` The arrows from ${into.map((x) => x.id).join(", ")} go too.` : ""} Unity removes its asset; its prefab stays until you delete it.`, "Delete", true))) return;
    for (const x of into) for (const [side] of SIDES) if (x.neighbors[side] === l.id) delete x.neighbors[side];
    p.locations.splice(p.locations.indexOf(l), 1);
    projectChanged(ctx);
    select(null);
  }

  const room = p.locations.find((l) => l.id === selectedRoom);
  root.append(
    h("div.section-head", h("p.hint", "Rooms linked by their move arrows. Click a room to edit it."),
      h("button.btn.small-btn", { type: "button", onclick: (e) => addLocation(e.currentTarget).catch(fail) }, "＋ Location")),
    mapView(ctx, select),
    ...(room ? [roomEditor(ctx, room, () => deleteLocation(room).catch(fail))] : []));
}

function roomEditor(ctx, l, remove) {
  const p = ctx.data.project;
  const set = (key, value) => {
    if (value == null) delete l[key];
    else l[key] = value;
    projectChanged(ctx);
    ctx.redraw();
  };
  const key = labelKey(l.id);
  const hasLabel = !!ctx.data.uiText.strings[key];
  const others = p.locations.filter((x) => x !== l).map((x) => ({ value: x.id, label: x.id, icon: "📍" }));
  const startsHere = p.storyScenes.filter((s) => s.firstLocation === l.id).map((s) => s.id);
  const gamesHere = p.miniGames.filter((m) => m.playedAt === l.id).map((m) => m.id);

  return h("section.card.room-editor",
    h("div.card-head", h("h2", l.id), l.is2D ? h("span.chip", "2D scene") : null, h("span.spacer"),
      h("button.mini", { type: "button", title: "More", onclick: (e) => menu(e.currentTarget, [
        hasLabel ? { icon: "✕", label: "Remove the arrow label", run: () => { delete ctx.data.uiText.strings[key]; ctx.session.uiTextChanged(key); ctx.redraw(); } } : null,
        { icon: "🗑", label: "Delete location", danger: true, run: remove },
      ]).catch(fail) }, "⋯")),
    h("dl.facts.edit",
      h("dt", "Arrow label"), h("dd", hasLabel
        ? textField(ctx, key, { placeholder: "Shown on arrows that lead here" })
        : h("button.pick-btn.empty", { type: "button", onclick: () => { setText(ctx, key, p.sourceLocale, l.id); ctx.redraw(); } }, "add"),
        h("span.hint", " shown on move arrows that lead here")),
      h("dt", l.is2D ? "Picture" : "Background"), h("dd", imageSlot(ctx, { path: l.picture, folder: "media/backgrounds", size: "cover", onChange: (v) => set("picture", v) }),
        !l.picture && l.background && !p.media ? h("span.dim", ` ${l.background} (in Unity)`) : null,
        l.is2D ? h("p.hint", "Only for the Story Writer: shown behind this place's lines and in ▶ Play. The game draws the 2D scene itself, and Unity's sync leaves it alone.") : null,
        !l.is2D && (l.picture || l.pictureToolOnly) ? h("div.toggles", toggle("Only for the Story Writer", !!l.pictureToolOnly, (v) => set("pictureToolOnly", v || null),
          "On: the picture shows here, behind this place's lines, in the room editor and in ▶ Play, but the location in Unity gets no background.")) : null,
        !l.is2D && l.pictureToolOnly ? h("p.hint", "The game shows no background here: only what is in the location's prefab.") : null),
      h("dt", "Ambience"), h("dd",
        pickerButton(l.ambience, "none", (a) => pick(a, { title: "Ambience (loops while here)", items: [{ value: null, label: "None", icon: "∅" }, ...(p.sounds ?? []).map((s) => ({ value: s, label: s, icon: "♪" }))], current: l.ambience ?? null, search: true })
          .then((v) => { if (v !== undefined) set("ambience", v); })),
        l.ambience ? [" ", soundButton(ctx, l.ambience)] : null),
      h("dt", "Move arrows"), h("dd.arrows", SIDES.map(([side, arrow]) => h("span.arrow-pick", h("span.arrow", arrow),
        pickerButton(l.neighbors?.[side], "—", (a) => pick(a, { title: `${arrow} goes to`, items: [{ value: null, label: "No arrow", icon: "∅" }, ...others], current: l.neighbors?.[side] ?? null, search: true })
          .then((v) => {
            if (v === undefined) return;
            l.neighbors ??= {};
            if (v) l.neighbors[side] = v;
            else delete l.neighbors[side];
            projectChanged(ctx);
            ctx.redraw();
          }))))),
      startsHere.length || gamesHere.length ? [h("dt", "Used by"), h("dd.muted", [
        startsHere.length ? `story scene ${startsHere.join(", ")} starts here` : null,
        gamesHere.length ? `mini game ${gamesHere.join(", ")} is played here` : null].filter(Boolean).join(" · "))] : null,
      h("dt", "Code"), h("dd.toggles", codeToggle(l, () => set("code", l.code)),
        toggle("Own script", !!l.script, (v) => set("script", v || null), "Unity creates a script for this location (named after it, e.g. " + l.id + "Location) and adds it to the location's prefab. Its code is written in Unity.")),
      l.prefab ? [h("dt", "Prefab"), h("dd.dim", l.prefab)] : null),
    h("h3", "On arrival"),
    h("p.hint", "Checked top to bottom each time the player arrives; the first that applies starts its conversation."),
    ruleList(ctx, l.arrivalRules ??= [], () => projectChanged(ctx)),
    roomSection(ctx, l));
}

// ---- Mini games -------------------------------------------------------------------------------------

const CONTROLS = [
  ["FreeMove", "Clicks in the room (free move)"],
  ["UI", "A button or panel"],
  ["Custom", "Its own input (not checked by tests)"],
];

// Asks for the room a mini game is played in (every game has one). null: closed without choosing.
export async function askGameRoom(anchor, p, current = null) {
  if (!p.locations.length) {
    toast("Make a location first: a mini game is played in one.", "bad");
    return null;
  }
  const items = p.locations.map((l) => ({ value: l.id, label: l.id, icon: "📍" }));
  return (await pick(anchor, { title: "Played at", items, current, search: true })) ?? null;
}

export function miniGames(root, ctx) {
  const p = ctx.data.project;
  const signalUses = (name) => {
    const found = new Set();
    const walk = (list, conv) => {
      for (const n of list ?? []) {
        for (const v of [n.signal, n.header?.signal]) if (parseSignals(v, ctx.data.signals).some((s) => s.name === name)) found.add(conv);
        for (const o of n.options ?? []) {
          if (parseSignals(o.signal, ctx.data.signals).some((s) => s.name === name)) found.add(conv);
          walk(o.body, conv);
        }
        for (const c of n.cases ?? []) walk(c.body, conv);
      }
    };
    for (const c of ctx.data.conversations) walk(c.data.body, c.data.name);
    return found;
  };
  const change = () => {
    projectChanged(ctx);
    ctx.redraw();
  };

  async function addGame(anchor) {
    const id = await ask({ title: "New mini game", label: "Id (letters and digits). Next: the location it is played in.", validate: validId(p.miniGames.map((m) => m.id), "a mini game") });
    if (!id) return;
    const signal = `Start${id}Game`;
    if (ctx.data.signals.has(signal)) return toast(`There is already a signal ${signal}.`, "bad");
    const playedAt = await askGameRoom(anchor, p);
    if (!playedAt) return;
    p.miniGames.push({ id, startSignal: signal, playerControl: "FreeMove", playedAt, followUps: [], code: true });
    p.signals.push({ name: signal, description: `Start mini game ${id}.`, source: "MiniGame" });
    change();
  }

  async function renameSignal(m, value) {
    const old = m.startSignal;
    if (!value || value === old) return ctx.redraw();
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(value)) return toast("Letters and digits only.", "bad");
    if (ctx.data.signals.has(value)) return toast(`There is already a signal ${value}.`, "bad");
    const uses = old ? signalUses(old) : new Set();
    if (uses.size) {
      toast(`${old} is used in ${[...uses].join(", ")}: change those lines first.`, "bad", 6000);
      return ctx.redraw();
    }
    const s = p.signals.find((x) => x.name === old && x.source === "MiniGame");
    if (s) s.name = value;
    else p.signals.push({ name: value, description: `Start mini game ${m.id}.`, source: "MiniGame" });
    m.startSignal = value;
    change();
  }

  async function deleteGame(m) {
    const uses = [
      ...p.storyScenes.filter((s) => s.openingMiniGame === m.id).map((s) => `story scene ${s.id}`),
      ...[...(m.startSignal ? signalUses(m.startSignal) : [])].map((n) => `conversation ${n}`),
    ];
    if (uses.length) return toast(`${m.id} is still used: ${uses.join(", ")}.`, "bad", 6000);
    if (!(await confirm("Delete mini game", `Delete ${m.id}? Unity removes its asset; its game code stays.`, "Delete", true))) return;
    p.miniGames.splice(p.miniGames.indexOf(m), 1);
    const i = p.signals.findIndex((x) => x.name === m.startSignal && x.source === "MiniGame");
    if (i >= 0) p.signals.splice(i, 1);
    change();
  }

  const locationItems = (none) => [{ value: null, label: none, icon: "∅" }, ...p.locations.map((l) => ({ value: l.id, label: l.id, icon: "📍" }))];
  const conversationItems = () => [{ value: null, label: "None", icon: "∅" }, ...[...ctx.data.byName.keys()].sort().map((n) => ({ value: n, label: n }))];

  const card = (m) => h("div.card.minigame",
    h("div.card-head", h("h3", m.id), h("span.spacer"),
      h("button.mini", { type: "button", title: "More", onclick: (e) => menu(e.currentTarget, [
        m.instructionKey ? { icon: "✕", label: "Remove the instruction", run: () => { delete m.instructionKey; change(); } } : null,
        { icon: "🗑", label: "Delete mini game", danger: true, run: () => deleteGame(m) },
      ]).catch(fail) }, "⋯")),
    h("dl.facts.edit",
      h("dt", "Start signal"), h("dd", (() => {
        const el = h("input.input.text-field", { spellcheck: false, onchange: () => renameSignal(m, el.value.trim()).catch(fail) });
        el.value = m.startSignal ?? "";
        return el;
      })()),
      h("dt", "Code"), h("dd.toggles", codeToggle(m, change)),
      h("dt", "Played with"), h("dd", h("select.input", { onchange: (e) => { m.playerControl = e.target.value; change(); } },
        CONTROLS.map(([v, label]) => h("option", { value: v, selected: (m.playerControl ?? "FreeMove") === v }, label)))),
      h("dt", "Instruction"), h("dd", m.instructionKey
        ? textField(ctx, m.instructionKey, { placeholder: "Shown at the top when it starts" })
        : h("button.pick-btn.empty", { type: "button", onclick: () => {
          m.instructionKey = `${m.id.toLowerCase()}_instruction`;
          if (!ctx.data.uiText.strings[m.instructionKey]) setText(ctx, m.instructionKey, p.sourceLocale, "");
          change();
        } }, "add")),
      h("dt", "Played at"), h("dd", pickerButton(m.playedAt, "choose a location", (a) => askGameRoom(a, p, m.playedAt ?? null)
        .then((v) => { if (!v) return; m.playedAt = v; change(); })),
        m.playedAt ? null : h("span.bad", " needed: the game starts there"))),
    h("div.side-head", "Afterwards"),
    h("ol.rules.edit", (m.followUps ??= []).map((f, i) => h("li.rule-row",
      pickerButton(f.storyScene ? `in ${f.storyScene}` : null, "in any story scene", (a) => pick(a, {
        title: "Only in this story scene", items: [{ value: null, label: "Any story scene", icon: "∅" }, ...p.storyScenes.map((s) => ({ value: s.id, label: s.id, icon: "🎬" }))], current: f.storyScene ?? null,
      }).then((v) => { if (v === undefined) return; if (v) f.storyScene = v; else delete f.storyScene; change(); })),
      h("span.dim", "→"),
      pickerButton(f.conversation, "no conversation", (a) => pick(a, { title: "Conversation", items: conversationItems(), current: f.conversation ?? null, search: true })
        .then((v) => { if (v === undefined) return; if (v) f.conversation = v; else delete f.conversation; change(); })),
      pickerButton(f.location ? `go to ${f.location}` : null, "stay", (a) => pick(a, { title: "Then go to", items: locationItems("Stay"), current: f.location ?? null, search: true })
        .then((v) => { if (v === undefined) return; if (v) f.location = v; else delete f.location; change(); })),
      h("span.spacer"),
      h("button.mini", { type: "button", title: "Remove", onclick: () => { m.followUps.splice(i, 1); change(); } }, "✕")))),
    h("button.btn.small-btn", { type: "button", onclick: () => { m.followUps.push({}); change(); } }, "＋ Afterwards"),
    m.followUps.length > 1 ? h("p.hint", "The story scene's own entry wins; “any story scene” is the fallback.") : null);

  root.append(
    h("div.section-head", h("p.hint", "A conversation starts one with its start signal. Unity makes a script for its location with a place for the game; until it is written, the story skips it."),
      h("button.btn.small-btn", { type: "button", onclick: (e) => addGame(e.currentTarget).catch(fail) }, "＋ Mini game")),
    h("div.grid", p.miniGames.map(card)));
}
