// Stages (topdown games): each map (changed in views/map-editor.js) and what the things on it say, and when. Doors, things
// to talk to and trigger areas are known by the Ids of their markers in Unity (FORMAT.md, stages).
import { h, fail, toast } from "../dom.js";
import { pick, menu, ask, confirm } from "../pickers.js";
import { parseSignals } from "../project.js";
import { walk } from "../lint.js";
import { placesOf, pickUpOf, positionsOf } from "../markers.js";
import { mapOf, showPicture } from "../maps.js";
import { stageProblems } from "../stage-checks.js";
import { mapEditor, isEditing, openEditor, stageFromPicture, placeObject, newObject } from "./map-editor.js";
import { playStage } from "./player.js";
import { ruleList, whenDialog, describeWhen } from "./world.js";
import { soundButton, chooseFile } from "./media-ui.js";
import { codeToggle, pickerButton, convLink, validId } from "./content.js";

const KINDS = {
  Object: { icon: "💬", label: "Things to talk to or use", one: "Thing", hint: "An NPC, a fridge, a sign…" },
  Door: { icon: "🚪", label: "Doors and ways out", one: "Door", hint: "Leads to another stage, or stays closed" },
  Area: { icon: "▦", label: "Areas", one: "Area", hint: "Something happens when the player walks in" },
};
const PLACE_ICONS = { StartPoint: "⚐", Spot: "＋" };

let selected = { stage: null, object: null };

export function stages(root, ctx) {
  const p = ctx.data.project;
  const list = (p.stages ??= []);
  if (ctx.item && ctx.item !== selected.from) {
    // opened by a link (#/p/<game>/stages/<id>)
    selected = { stage: ctx.item, object: null, from: ctx.item };
  }
  const stage = list.find((s) => s.id === selected.stage) ?? list[0] ?? null;
  const change = () => {
    ctx.session.projectChanged();
    ctx.redraw();
  };
  const select = (id, object = null) => {
    selected = { ...selected, stage: id, object };
    ctx.redraw();
  };

  async function addStage(anchor) {
    const how = await pick(anchor, { title: "New stage", items: [
      { value: "picture", icon: "🖼", label: "From a picture of the place…", hint: "The whole map as one drawing (PNG or JPEG); then draw its walls and place things" },
      { value: "empty", icon: "▢", label: "Empty", hint: "Draw the walls and place things on an empty floor" }] });
    if (!how) return;
    const file = how === "picture" ? await chooseFile("image/png,image/jpeg") : null;
    if (how === "picture" && !file) return;
    const id = await ask({ title: "New stage", label: "Id (letters and digits, kept for good once saves exist)", validate: validId(list.map((s) => s.id), "a stage") });
    if (!id) return;
    const made = { id, arrivalRules: [], objects: [] };
    if (file) await stageFromPicture(ctx, made, file);
    else made.map = { things: { Start: { kind: "StartPoint", x: 0, y: 0, faces: "Down" } } };
    list.push(made);
    openEditor(made);
    ctx.session.projectChanged();
    select(id);
  }

  root.append(
    h("div.section-head", h("p.hint", "The places the player walks in: their maps, and what the things on them say. A new game starts in the first stage."),
      list.length ? h("button.btn.primary.small-btn", { type: "button", title: "Play the game in the browser from a new game", onclick: () => playStage(ctx) }, "▶ Play from the start") : null,
      h("button.btn.small-btn", { type: "button", onclick: (e) => addStage(e.currentTarget).catch(fail) }, "＋ Stage")),
    h("div.stage-tabs", { role: "tablist" }, list.map((s, i) => h(`button.chip${s === stage ? ".on" : ""}`, { type: "button", role: "tab", "aria-selected": String(s === stage), onclick: () => select(s.id) },
      `${i + 1}. ${s.id}`, stageProblems(ctx.data, s).length ? h("span.warn", { title: stageProblems(ctx.data, s).map((x) => x.message).join("\n") }, " ⚠") : null))),
    stage ? stageEditor(ctx, stage, { change, select }) : h("p.dim", "No stages yet."));
}

function stageEditor(ctx, s, { change, select }) {
  const p = ctx.data.project;
  const places = placesOf(ctx.data, s);
  const objects = (s.objects ??= []);
  const index = p.stages.indexOf(s);
  const missing = places.filter((q) => KINDS[q.kind] && !objects.some((o) => o.id === q.id));

  async function deleteStage() {
    const blockers = [
      ...p.stages.filter((x) => x !== s).flatMap((x) => (x.objects ?? []).filter((o) => o.to === s.id).map((o) => `door ${o.id} in ${x.id}`)),
      ...[...signalUses(ctx.data, "Stage", s.id)].map((n) => `conversation ${n}`),
      ...p.signals.filter((x) => x.stage === s.id).map((x) => `signal ${x.name} is used in it`),
    ];
    if (blockers.length) return toast(`${s.id} is still used: ${blockers.join(", ")}.`, "bad", 6000);
    if (!(await confirm("Delete stage", `Delete ${s.id} and what its things say? Unity removes its asset; its map (the prefab) stays until you delete it.`, "Delete", true))) return;
    p.stages.splice(index, 1);
    ctx.session.projectChanged();
    select(null);
  }

  async function addObject(anchor) {
    const kind = await pick(anchor, { title: "Add to the stage", items: Object.entries(KINDS).map(([k, v]) => ({ value: k, label: v.one, hint: v.hint, icon: v.icon })) });
    if (!kind) return;
    const taken = [...objects, ...places].map((o) => o.id);
    const id = await ask({ title: `New ${KINDS[kind].one.toLowerCase()} in ${s.id}`, label: "Id (letters and digits, kept for good once saves exist)", validate: validId(taken, "something here") });
    if (!id) return;
    objects.push(newObject(id, kind));
    placeObject(ctx, s, objects.at(-1));
    openEditor(s);
    select(s.id, id);
  }

  const move = (by) => {
    p.stages.splice(index, 1);
    p.stages.splice(index + by, 0, s);
    change();
  };

  // what is picked on the map is shown right by it, not somewhere down the page
  const picked = objects.find((o) => o.id === selected.object) ?? null;
  const unwritten = missing.find((q) => q.id === selected.object) ?? null;
  const add = (q) => { objects.push(newObject(q.id, q.kind)); ctx.session.projectChanged(); select(s.id, q.id); };
  const close = () => select(s.id, null);

  const editing = isEditing(s);
  const problems = editing ? [] : stageProblems(ctx.data, s);
  const written = picked ? objectCard(ctx, s, picked, places, { change, close }) : null;
  return h("div",
    editing ? [mapEditor(ctx, s, { selected: selected.object, select: (id) => select(s.id, id), redraw: () => ctx.redraw() }), written] : null,
    editing ? null : h("div.me-open", h("button.btn.primary.small-btn", { type: "button", onclick: () => { openEditor(s); ctx.redraw(); } }, "✎ Edit the map"),
      h("span.hint", "walls, places, new things, characters' rounds, the picture and the camera")),
    problems.length ? h("ul.me-problems", problems.map((x) => h("li", "⚠ ", x.message))) : null,
    editing ? null : h("div.stage-top-room", h(`div.stage-top${picked || unwritten ? ".picked" : ""}${beside(mapOf(ctx.data, s.id)) ? ".beside" : ""}`,
      stageMap(ctx, s, places, (id) => select(s.id, id === selected.object ? null : id)),
      written,
      unwritten ? h("div.card.stage-object.on", h("div.card-head", h("h3", unwritten.id), h("span.spacer"), closeButton(close)),
        h("p.hint", "In Unity, not written for yet. Unity keeps what it has until you add it here."),
        h("button.btn", { type: "button", onclick: () => add(unwritten) }, `＋ Write for ${unwritten.id}`)) : null)),
    h("section.card",
      h("div.card-head", h("h2", s.id), index === 0 ? h("span.chip", "a new game starts here") : null, h("span.spacer"),
        h("button.btn.small-btn", { type: "button", title: "Play from this stage, with the flags and items of the last play", onclick: () => playStage(ctx, { stage: s.id }) }, "▶ Play from here"),
        h("button.mini", { type: "button", title: "More", "aria-label": `${s.id} menu`, onclick: (e) => menu(e.currentTarget, [
          index > 0 ? { icon: "↑", label: "Move earlier", run: () => move(-1) } : null,
          index < p.stages.length - 1 ? { icon: "↓", label: "Move later", run: () => move(1) } : null,
          { icon: "🗑", label: "Delete stage", danger: true, run: () => deleteStage() },
        ].filter(Boolean)).catch(fail) }, "⋯")),
      h("dl.facts.edit",
        h("dt", "Ambience"), h("dd",
          pickerButton(s.ambience, "none", (a) => pick(a, { title: "Ambience (loops while here)", items: [{ value: null, label: "None", icon: "∅" }, ...(p.sounds ?? []).map((x) => ({ value: x, label: x, icon: "♪" }))], current: s.ambience ?? null, search: true })
            .then((v) => { if (v === undefined) return; if (v) s.ambience = v; else delete s.ambience; change(); })),
          s.ambience ? [" ", soundButton(ctx, s.ambience)] : null),
        h("dt", "Code"), h("dd.toggles", codeToggle(s, change)),
        s.prefab ? [h("dt", "Map"), h("dd.dim.stage-path", s.prefab)] : null),
      h("h3", "On arrival"),
      h("p.hint", "Checked top to bottom each time the player arrives; the first that applies starts its conversation."),
      ruleList(ctx, (s.arrivalRules ??= []), () => ctx.session.projectChanged()),
      s.arrivalRules.length ? h("label.stage-delay", "after ", numberField(s.arrivalDelay ?? 0, (v) => { if (v) s.arrivalDelay = v; else delete s.arrivalDelay; ctx.session.projectChanged(); }, "Seconds before the arrival conversation"), " seconds (the player can't move meanwhile)") : null),
    h("div.section-head", h("h2", "On the map"), h("span.spacer"), h("button.btn.small-btn", { type: "button", onclick: (e) => addObject(e.currentTarget).catch(fail) }, "＋ Add")),
    Object.entries(KINDS).map(([kind, k]) => {
      const own = objects.filter((o) => (o.kind ?? "Object") === kind);
      const below = own.filter((o) => o !== picked);
      return below.length ? h("section", h("h3", `${k.icon} ${k.label}`), h("div.grid.stage-objects", below.map((o) => objectCard(ctx, s, o, places, { change, select })))) : null;
    }),
    missing.length ? h("section.card", h("h3", "In Unity, not written for yet"), h("p.hint", "Unity keeps what these have until you add them here."),
      h("div.stage-missing", missing.map((q) => h("button.chip.add", { type: "button", onclick: () => add(q) }, `＋ ${KINDS[q.kind].icon} ${q.id}`)))) : null);
}

const beside = (map) => !!map && map.w / map.h < 1.5;     // a wide map leaves no room next to it
const closeButton = (close) => h("button.mini", { type: "button", title: "Close", "aria-label": "Close", onclick: close }, "✕");

// ---- The map: dots where Unity has things -------------------------------------------------------------

function stageMap(ctx, s, places, onPick) {
  const map = mapOf(ctx.data, s.id);
  if (!places.length && !map) return h("p.hint", "No map yet: make it here with “Edit the map”, or in Unity (its next sync shows it here).");
  const waiting = !map && !ctx.data.sample && !Object.keys(ctx.data.maps?.stages ?? {}).length;
  const chosen = places.find((q) => q.id === selected.object);
  const goesTo = new Set(chosen ? positionsOf((s.objects ?? []).find((o) => o.id === chosen.id), chosen).map((r) => r.at) : []);
  const xs = places.map((q) => q.x), ys = places.map((q) => q.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const w = Math.max(maxX - minX, 1), ht = Math.max(maxY - minY, 1);
  // the map's own proportions, within limits so a long corridor stays readable
  const ratio = map ? map.w / map.h : Math.min(4, Math.max(1.2, w / ht));
  const inside = (v) => Math.min(98, Math.max(2, v));
  const at = (q) => (map ? { left: `${inside(((q.x - map.x) / map.w) * 100)}%`, top: `${inside((1 - (q.y - map.y) / map.h) * 100)}%` }
    : { left: `${6 + ((q.x - minX) / w) * 88}%`, top: `${10 + ((maxY - q.y) / ht) * 78}%` });
  const box = (q, t) => ({ left: `${((q.x + t.x - map.x) / map.w) * 100}%`, bottom: `${((q.y + t.y - map.y) / map.h) * 100}%`, width: `${(t.w / map.w) * 100}%`, height: `${(t.h / map.h) * 100}%` });
  const drawn = h(`div.stage-map${map ? ".pictured" : ""}`, { style: map ? { aspectRatio: String(ratio), "--ratio": String(ratio) } : { aspectRatio: String(ratio) }, role: "group", "aria-label": `Map of ${s.id}` },
    map ? [map.image || map.path ? showPicture(ctx.data, h("img.stage-picture", { alt: "" }), map) : null, places.map((q) => map.things?.[q.id] && showPicture(ctx.data, h("img.stage-thing", { alt: "", style: box(q, map.things[q.id]) }), map.things[q.id]))] : null,
    places.map((q) => {
      const o = (s.objects ?? []).find((x) => x.id === q.id);
      // a thing's name goes under its own picture, not over it
      const style = at(map?.things?.[q.id] ? { x: q.x, y: q.y + Math.min(0, map.things[q.id].y) } : q);
      const kind = KINDS[q.kind];
      if (!kind) return h(`span.stage-dot.point${goesTo.has(q.id) ? ".goes" : ""}`, { style, title: q.kind === "StartPoint" ? `Start point ${q.id}: the player arrives here, facing ${(q.facing ?? "down").toLowerCase()}` : `Spot ${q.id}: for walks, the camera and positions by story` }, PLACE_ICONS[q.kind] ?? "·", h("span.stage-dot-name", q.id));
      const says = (o && (o.rules?.length || o.default || o.locked || o.to || o.toDoor)) || pickUpOf(o, q);
      return h(`button.stage-dot${goesTo.has(q.id) ? ".goes" : ""}${selected.object === q.id ? ".on" : ""}${says ? "" : ".silent"}`, { type: "button", style, title: `${kind.one} ${q.id}${q.name ? ` (${q.name})` : ""}`, onclick: () => onPick(q.id) },
        kind.icon, h("span.stage-dot-name", q.id));
    }));
  if (map) spreadNames(drawn);
  return waiting ? [h("p.hint", "The map's picture comes from Unity: switch to the Unity editor for a moment, then back here."), drawn] : drawn;
}

// The names stand below their things, moved apart where they would cover each other (a line shows whose it is).
function spreadNames(el) {
  const spread = () => {
    const w = el.clientWidth, ht = el.clientHeight;
    if (!w) return;
    const dots = [...el.querySelectorAll("button.stage-dot")].map((b) => ({ b, x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight }));
    const placed = [];
    for (const d of dots.sort((a, b) => a.y - b.y)) {
      const inside = (v, size, room) => Math.min(Math.max(v, size), room - size);
      let best = null;
      for (let row = -4; row <= 5; row++) for (const col of [0, -0.6, 0.6, -1.1, 1.1]) {
        const x = inside(d.x + col * d.w, d.w / 2 + 2, w), y = Math.min(Math.max(d.y + 3 + row * (d.h + 2), 2), ht - d.h - 2);
        if (placed.some((q) => Math.abs(q.x - x) < (q.w + d.w) / 2 + 1 && y < q.y + q.h + 1 && q.y < y + d.h + 1)) continue;
        const far = Math.hypot(x - d.x, y - d.y - 3);
        if (!best || far < best.far) best = { x, y, far };
      }
      best ??= { x: d.x, y: d.y + 3, far: 0 };
      placed.push({ x: best.x, y: best.y, w: d.w, h: d.h });
      const dx = best.x - d.x, dy = best.y - d.y;
      d.b.style.translate = `${dx}px ${dy}px`;
      const to = dy < -d.h / 2 ? d.h : 0;     // from the near edge of the name
      d.b.style.setProperty("--line", best.far > 12 ? `${Math.max(0, Math.hypot(dx, dy + to) - 1)}px` : "0px");
      d.b.style.setProperty("--turn", `${Math.atan2(-(dy + to), -dx)}rad`);
      d.b.style.setProperty("--from", `${to}px`);
    }
  };
  new ResizeObserver((_, o) => (el.isConnected ? spread() : o.disconnect())).observe(el);
}

// ---- One thing on the map -----------------------------------------------------------------------------

const always = (when) => !when?.requirements?.length;

function objectCard(ctx, s, o, places, { change, close = null }) {
  const p = ctx.data.project;
  const kind = o.kind ?? "Object";
  const place = places.find((q) => q.id === o.id);
  const isDoor = kind === "Door";
  const whenButton = (key, empty) => h("button.btn.cond-value", { type: "button", onclick: async () => {
    const v = await whenDialog(ctx, o[key]);
    if (!v) return;
    if (always(v)) delete o[key];
    else o[key] = v;
    change();
  } }, always(o[key]) ? empty : describeWhen(o[key]));
  const conversations = (none) => [{ value: null, label: none, icon: "∅" }, ...[...ctx.data.byName.keys()].sort().map((n) => ({ value: n, label: n, icon: "💬" }))];
  const conversation = (key, empty, title) => [
    pickerButton(o[key], empty, (a) => pick(a, { title, items: conversations("None"), current: o[key] ?? null, search: true })
      .then((v) => { if (v === undefined) return; if (v) o[key] = v; else delete o[key]; change(); })),
    o[key] ? [" ", convLink(ctx, o[key])] : null];

  const card = h(`div.card.stage-object${selected.object === o.id ? ".on" : ""}`,
    h("div.card-head", h("h3", o.id), place?.name ? h("span.dim", place.name) : null, h("span.spacer"),
      h("button.mini", { type: "button", title: "More", "aria-label": `${o.id} menu`, onclick: (e) => menu(e.currentTarget, [
        { icon: "✕", label: place ? "Stop writing for it here" : "Remove", hint: place ? "It stays on the map" : undefined, danger: true, run: () => { s.objects.splice(s.objects.indexOf(o), 1); change(); } },
      ]).catch(fail) }, "⋯"), close ? closeButton(close) : null),
    place || !places.length ? null : h("p.warn.small", "Not on the map yet. ", h("button.link-btn", { type: "button", onclick: () => { placeObject(ctx, s, o); openEditor(s); selected = { ...selected, stage: s.id, object: o.id }; ctx.redraw(); } }, "Place it")),
    h("dl.facts.edit",
      isDoor ? [
        h("dt", "Leads to"), h("dd", o.toDoor ? h("span", `door ${o.toDoor}`, h("span.dim", " (set in Unity)")) : destination(ctx, o, change)),
        o.to || o.toDoor ? [h("dt", "Can go through"), h("dd", whenButton("when", "always"))] : null,
        h("dt", "When closed"), h("dd", conversation("locked", "nothing is said", "Conversation when they can't go through")),
      ] : [
        kind === "Object" ? [h("dt", "There"), h("dd", whenButton("visibleWhen", "always"))] : null,
        h("dt", kind === "Area" ? "Triggers" : "Can be used"), h("dd", whenButton("when", "always")),
        kind === "Object" ? [h("dt", "Gives"), h("dd", gives(ctx, o, place, change)), h("dt", "Stands"), h("dd", stands(ctx, o, place, places, change))] : null,
      ],
      o.unity?.length ? [h("dt", "In Unity"), h("dd.dim", o.unity.join(", "))] : null),
    isDoor ? null : [
      h("div.side-head", kind === "Area" ? "When the player walks in" : "When used"),
      ruleList(ctx, (o.rules ??= []), () => ctx.session.projectChanged()),
      h("p.stage-default", h("span.dim", "otherwise "), conversation("default", "nothing", "When no rule applies"))]);
  if (close && selected.scrolled !== o.id) {
    selected.scrolled = o.id;
    requestAnimationFrame(() => card.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }
  return card;
}

// The item it gives, once. Not written here: Unity's.
function gives(ctx, o, place, change) {
  const p = ctx.data.project;
  const now = pickUpOf(o, place);
  const set = (v) => {
    if (v) o.pickUp = { amount: 1, ...now, ...v };
    else if (place?.pickUp?.item) o.pickUp = {};    // takes Unity's away
    else delete o.pickUp;
    change();
  };
  return [
    pickerButton(now?.item, "nothing", (a) => pick(a, {
      title: "Gives (once, then it's gone)", items: [{ value: null, label: "Nothing", icon: "∅" }, ...p.items.map((i) => ({ value: i.id, label: i.id, hint: ctx.data.text(i.id, ctx.locale) || "", icon: "◇" }))],
      current: now?.item ?? null, search: true, emptyText: "Add items on the Items page first.",
    }).then((v) => { if (v !== undefined) set(v ? { item: v } : null); })),
    now ? [" × ", numberField(now.amount ?? 1, (v) => set({ amount: Math.max(1, Math.round(v)) }), "How many"),
      h("label.check", { title: "On: taken by walking over it (let the player walk over it: Edit the map). Off: by using it." },
        h("input", { type: "checkbox", checked: !!now.onTouch, onchange: (e) => set({ onTouch: e.target.checked }) }), " by walking over it"),
      p.items.some((i) => i.id === now.item) ? null : h("span.bad", ` no item called ${now.item}`)] : null];
}

// Where it is, by condition: the first met, else where Unity has it.
function stands(ctx, o, place, places, change) {
  const rules = positionsOf(o, place);
  const edit = (fn) => {
    const next = rules.map((r) => ({ ...r }));
    fn(next);
    if (next.length || place?.positions?.length) o.positions = next;
    else delete o.positions;
    change();
  };
  const spots = places.filter((q) => q.id !== o.id).sort((a, b) => (b.kind === "Spot") - (a.kind === "Spot"));
  const pickSpot = (a, current) => pick(a, {
    title: `Where ${o.id} stands`, items: spots.map((q) => ({ value: q.id, label: q.id, hint: q.kind === "Spot" ? "a spot" : q.kind === "StartPoint" ? "a start point" : q.kind.toLowerCase(), icon: PLACE_ICONS[q.kind] ?? KINDS[q.kind]?.icon })),
    current, search: true, emptyText: "Add a Spot to the map first.",
  });
  return h("div.stage-stands",
    rules.length ? h("ol.rules.edit", rules.map((r, i) => h("li.rule-row",
      h("button.btn.cond-value", { type: "button", onclick: async () => { const v = await whenDialog(ctx, r.when); if (v) edit((n) => (n[i].when = v)); } }, `${i ? "else if" : "if"} ${describeWhen(r.when)}`),
      h("span.dim", "at"), pickerButton(r.at, "pick a place…", (a) => pickSpot(a, r.at).then((v) => { if (v) edit((n) => (n[i].at = v)); })),
      places.length && !places.some((q) => q.id === r.at) ? h("span.bad", "not on its map") : null,
      h("span.spacer"),
      i > 0 ? h("button.mini", { type: "button", title: "Check earlier", "aria-label": "Check earlier", onclick: () => edit((n) => n.splice(i - 1, 0, ...n.splice(i, 1))) }, "↑") : null,
      h("button.mini", { type: "button", title: "Remove", "aria-label": "Remove", onclick: () => edit((n) => n.splice(i, 1)) }, "✕")))) : null,
    h("span.dim", rules.length ? "otherwise where it is on the map " : "where it is on the map "),
    h("button.btn.small-btn", { type: "button", onclick: async (e) => {
      const spot = await pickSpot(e.currentTarget, null);
      if (!spot) return;
      const when = await whenDialog(ctx, null);
      if (when) edit((n) => n.push({ when, at: spot }));
    } }, "＋ Place by story"));
}

function destination(ctx, o, change) {
  const p = ctx.data.project;
  const target = p.stages.find((x) => x.id === o.to);
  const points = target ? placesOf(ctx.data, target).filter((q) => q.kind === "StartPoint") : [];
  return [
    pickerButton(o.to, "nowhere (always closed)", (a) => pick(a, { title: "Leads to", items: [{ value: null, label: "Nowhere (always closed)", icon: "∅" }, ...p.stages.map((x) => ({ value: x.id, label: x.id, icon: "🗺" }))], current: o.to ?? null })
      .then((v) => { if (v === undefined || v === (o.to ?? null)) return; if (v) o.to = v; else delete o.to; delete o.startPoint; change(); })),
    o.to && !target ? h("span.bad", ` no stage called ${o.to}`) : null,
    target ? [" at ", pickerButton(o.startPoint, "its first start point", (a) => pick(a, {
      title: `Where in ${o.to}`, items: [{ value: null, label: "Its first start point", icon: "∅" }, ...points.map((q) => ({ value: q.id, label: q.id, hint: `facing ${(q.facing ?? "down").toLowerCase()}`, icon: "⚐" }))], current: o.startPoint ?? null,
      emptyText: "Add a start point to its map first.",
    }).then((v) => { if (v === undefined) return; if (v) o.startPoint = v; else delete o.startPoint; change(); })),
    o.startPoint && points.length && !points.some((q) => q.id === o.startPoint) ? h("span.bad", " not on its map") : null] : null];
}

function numberField(value, onCommit, title) {
  const el = h("input.input.number", { type: "number", min: 0, step: 0.5, title, onchange: () => onCommit(Math.max(0, Number(el.value) || 0)) });
  el.value = value;
  return el;
}

// Conversations with a signal whose argument of this kind names the id.
function signalUses(data, kind, id) {
  const found = new Set();
  for (const c of data.conversations) {
    walk(c.data.body, (n) => {
      for (const holder of [n, n.header].filter(Boolean)) {
        for (const s of parseSignals(holder.signal, data.signals)) (s.spec?.args ?? []).forEach((a, i) => { if (a.kind === kind && s.args[i] === id) found.add(c.data.name); });
      }
    });
  }
  return found;
}
