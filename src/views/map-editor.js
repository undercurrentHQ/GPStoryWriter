// The map editor on the Stages page: walls, what is solid of a thing, where things are, new things, characters' rounds, the
// ground's picture, the camera and footsteps. All of it is project.json's stages[].map (FORMAT.md); Unity builds the stage
// from it. Everything is in the stage's units, y up; the drawing is an SVG with y turned around.
import { h, fail, toast } from "../dom.js";
import { pick, menu, ask, confirm } from "../pickers.js";
import { mapOf, frameOf, unityMapOf, boxOf, isThrough, canChangeWalls, showPicture, PERSON_BOX, THING_BOX } from "../maps.js";
import { placesOf, unityPlacesOf, positionsOf } from "../markers.js";
import { mediaUrl, uploadMedia } from "../media.js";
import { loadImage, imageOfFile, hasPictures, personOf, playerLook, ARROWS } from "../looks.js";
import { signalsIn } from "../storyflow.js";
import { FOOT } from "../ground.js";
import { stageProblems } from "../stage-checks.js";
import { chooseFile, imageSlot, soundButton } from "./media-ui.js";
import { pickerButton, validId } from "./content.js";
import { playStage } from "./player.js";

const GRID = 0.25;
const PIXEL = 1 / 16;        // a picture's pixel in units, as GP's own people
const PICTURES = "media/stages";
const ICONS = { Object: "💬", Door: "🚪", Area: "▦", StartPoint: "⚐", Spot: "＋" };
const KIND_NAMES = { Object: "Thing", Door: "Door", Area: "Area", StartPoint: "Start point", Spot: "Spot" };
const WAYS = ["Up", "Down", "Left", "Right"];
const ARROW_KEYS = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

// Kept while the page is drawn anew.
const ed = { stage: null, isOpen: false, mode: "things", view: null, wall: null, camera: false, route: null, undo: [], redo: [], alike: true, hasFocus: false, pictures: new Map(), people: new Map() };
export const isEditing = (s) => ed.isOpen && ed.stage === s.id;
export function openEditor(s, on = true) {
  if (ed.stage !== s.id) Object.assign(ed, { stage: s.id, view: null, wall: null, camera: false, route: null, mode: "things" });
  ed.isOpen = on;
  ed.route = null;
}

const r2 = (v) => Math.round(v * 100) / 100 || 0;
const snap = (v, isFree) => (isFree ? r2(v) : Math.round(v / GRID) * GRID);
const isObject = (kind) => ["Object", "Door", "Area"].includes(kind);
export const newObject = (id, kind) => (kind === "Door" ? { id, kind } : { id, kind, rules: [] });

function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, v);
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

// ---- Changing stages[].map ----------------------------------------------------------------------------

// Takes away what says nothing.
function tidy(s) {
  const m = s.map;
  if (!m) return;
  for (const [id, e] of Object.entries(m.things ?? {})) if (!Object.keys(e).length) delete m.things[id];
  if (m.things && !Object.keys(m.things).length) delete m.things;
  if (!Object.keys(m).length) delete s.map;
}
const thingOf = (s, id) => (((s.map ??= {}).things ??= {})[id] ??= {});

const mapsOf = (p) => Object.fromEntries(p.stages.map((s) => [s.id, s.map ? structuredClone(s.map) : null]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Every change goes through here: undo, saving. added / removed: [{ stage, object }] of stages[].objects.
function edit(ctx, fn, { added = [], removed = [] } = {}, before = mapsOf(ctx.data.project)) {
  fn();
  const p = ctx.data.project;
  p.stages.forEach(tidy);
  const after = mapsOf(p);
  if (same(before, after) && !added.length && !removed.length) return;
  ed.undo.push({ before, after, added, removed });
  if (ed.undo.length > 100) ed.undo.shift();
  ed.redo = [];
  ctx.session.projectChanged();
}
function setMaps(p, maps) {
  for (const s of p.stages) if (s.id in maps) { if (maps[s.id]) s.map = structuredClone(maps[s.id]); else delete s.map; }
}
function putObjects(p, list) {
  for (const { stage, object } of list) {
    const s = p.stages.find((x) => x.id === stage);
    if (s && !(s.objects ??= []).some((o) => o.id === object.id)) s.objects.push(object);
  }
}
// What was written for it since stays: it is only not on the map.
function dropObjects(p, list) {
  for (const { stage, object } of list) {
    const s = p.stages.find((x) => x.id === stage), i = s?.objects?.findIndex((o) => o.id === object.id && same(o, newObject(o.id, o.kind))) ?? -1;
    if (i >= 0) s.objects.splice(i, 1);
  }
}
function goBack(ctx, isRedo) {
  const step = (isRedo ? ed.redo : ed.undo).pop();
  if (!step) return false;
  const p = ctx.data.project;
  setMaps(p, isRedo ? step.after : step.before);
  if (isRedo) { putObjects(p, step.added); dropObjects(p, step.removed); } else { putObjects(p, step.removed); dropObjects(p, step.added); }
  (isRedo ? ed.undo : ed.redo).push(step);
  ed.wall = null;
  ctx.session.projectChanged();
  return true;
}

// ---- Pictures ------------------------------------------------------------------------------------------

const imageAt = async (data, path) => loadImage(await mediaUrl(data, path));

// Where a picture isn't see-through: [left, top, width, height], as parts of its size.
function opaquePart(img) {
  const w = img.naturalWidth, ht = img.naturalHeight, scale = Math.min(1, 512 / Math.max(w, ht));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(ht * scale)) });
  const c = canvas.getContext("2d", { willReadFrequently: true });
  c.drawImage(img, 0, 0, canvas.width, canvas.height);
  const { data } = c.getImageData(0, 0, canvas.width, canvas.height);
  let x0 = canvas.width, y0 = canvas.height, x1 = -1, y1 = -1;
  for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
    if (data[(y * canvas.width + x) * 4 + 3] < 40) continue;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (x1 < 0) return [0, 0, 1, 1];
  return [x0 / canvas.width, y0 / canvas.height, (x1 - x0 + 1) / canvas.width, (y1 - y0 + 1) / canvas.height];
}

// The first guess: as wide as what one sees, and its lower half, so the player can stand behind it.
function guessBox(img, w, ht) {
  const [x, y, pw, ph] = opaquePart(img);
  return [r2((x - 0.5) * w), r2((0.5 - y - ph) * ht), r2(pw * w), r2((ph * ht) / 2)];
}

// Things on any stage that look the same as this one and whose shape can be changed: [{ stage, q, scale }].
function alikeOf(data, s, q) {
  const own = mapOf(data, s.id)?.things?.[q.id], look = own?.path ?? own?.image;
  if (!look) return [];
  return data.project.stages.flatMap((x) => {
    const map = mapOf(data, x.id);
    return placesOf(data, x).filter((o) => o.kind === q.kind && !(x === s && o.id === q.id) && (map?.things?.[o.id]?.path ?? map?.things?.[o.id]?.image) === look && boxOf(data, x, o))
      .map((o) => ({ stage: x, q: o, scale: map.things[o.id].w / own.w }));
  });
}
const scaled = (box, k) => box.map((v) => r2(v * k));

function setShape(data, s, q, { box, through }) {
  const all = ed.alike ? alikeOf(data, s, q) : [];
  for (const { stage, q: o, scale } of [{ stage: s, q, scale: 1 }, ...all]) {
    const e = thingOf(stage, o.id);
    if (box) e.box = scaled(box, scale);
    if (through != null) e.through = through;
  }
}

// Walls just outside a frame, so nobody walks out of the picture.
const WALL = 1;
export const edgeWalls = ({ x, y, w, h: ht }) => [[x - WALL, y - WALL, w + WALL * 2, WALL], [x - WALL, y + ht, w + WALL * 2, WALL], [x - WALL, y, WALL, ht], [x + w, y, WALL, ht]].map((b) => b.map(r2));

// A new stage from a picture of it.
export async function stageFromPicture(ctx, s, file) {
  const img = await imageOfFile(file);
  const path = await uploadMedia(ctx.data, PICTURES, file);
  const w = img.naturalWidth <= 2400 ? r2(img.naturalWidth * PIXEL) : 60, ht = r2((w * img.naturalHeight) / img.naturalWidth);
  const frame = { x: r2(-w / 2), y: r2(-ht / 2), w, h: ht };
  s.map = { picture: { path, ...frame }, walls: edgeWalls(frame), camera: { area: [frame.x, frame.y, w, ht] }, things: { Start: { kind: "StartPoint", x: 0, y: snap(-ht / 4), faces: "Down" } } };
}

// Puts something written for but not placed yet on the map.
export function placeObject(ctx, s, o) {
  const map = frameOf(ctx.data, s);
  edit(ctx, () => Object.assign(thingOf(s, o.id), { kind: o.kind ?? "Object", x: snap(map.x + map.w / 2), y: snap(map.y + map.h / 2), box: [...THING_BOX], ...(o.kind === "Door" ? { enter: "Up" } : {}) }));
}

// ---- The editor ----------------------------------------------------------------------------------------

// selected: the Id of the thing chosen on the page; select(id): chooses one (draws the page anew); redraw(): the same.
export function mapEditor(ctx, s, { selected, select, redraw }) {
  const { data } = ctx, p = data.project;
  if (ed.data !== data) {      // another game
    Object.assign(ed, { data, undo: [], redo: [], view: null, wall: null, camera: false, route: null });
    ed.pictures.clear();
    ed.people.clear();
  }
  const board = svg("svg", { class: "me-board", tabindex: 0, role: "application", "aria-label": `Map of ${s.id}: arrow keys move what is chosen` });
  const side = h("div.me-side");
  let map, places, unit = 0.05;      // unit: units per pixel on the screen
  const read = () => { map = mapOf(data, s.id) ?? { ...frameOf(data, s), walls: [], things: {}, solids: {}, zones: {}, doors: {} }; places = placesOf(data, s); };
  read();
  const chosen = () => (ed.mode === "things" && !ed.camera ? places.find((q) => q.id === selected) ?? null : null);
  const change = (fn, more, before) => { edit(ctx, fn, more, before); ed.hasFocus = true; redraw(); };
  const canWalls = canChangeWalls(data, s.id);
  const ownWalls = () => s.map?.walls ?? unityMapOf(data, s.id)?.walls ?? [];
  const bringWalls = () => ((s.map ??= {}).walls ??= structuredClone(ownWalls()));

  const ratio = 9 / 16;
  function fit() {
    const w = Math.max(map.w, map.h / ratio) * 1.12;
    ed.view = { x: map.x + map.w / 2, y: map.y + map.h / 2, w };
  }
  if (!ed.view) fit();
  const aim = () => { const { x, y, w } = ed.view; board.setAttribute("viewBox", `${x - w / 2} ${-y - (w * ratio) / 2} ${w} ${w * ratio}`); };
  const pointAt = (e) => { const r = board.getBoundingClientRect(); return { x: ed.view.x + ((e.clientX - r.left) / r.width - 0.5) * ed.view.w, y: ed.view.y - ((e.clientY - r.top) / r.height - 0.5) * ed.view.w * ratio }; };
  function zoom(k, at = ed.view) {
    const w = Math.min(600, Math.max(4, ed.view.w * k)), f = w / ed.view.w;
    ed.view = { x: at.x + (ed.view.x - at.x) * f, y: at.y + (ed.view.y - at.y) * f, w };
    draw();
  }

  // ---- Drawing ----

  const rect = ([x, y, w, ht], attrs) => svg("rect", { x, y: -(y + ht), width: Math.max(0, w), height: Math.max(0, ht), ...attrs });
  function picture(key, pic, box, attrs = {}) {
    const id = `${s.id}/${key}/${pic.path ?? pic.image.length + pic.image.slice(-40)}`;
    let el = ed.pictures.get(id);
    if (!el) ed.pictures.set(id, (el = showPicture(data, svg("image", { preserveAspectRatio: "none", class: "me-picture" }), pic, "href")));
    for (const [k, v] of Object.entries({ x: box[0], y: -(box[1] + box[3]), width: box[2], height: box[3], opacity: 1, ...attrs })) el.setAttribute(k, v);
    return el;
  }
  // Someone's standing picture, facing a way; null until it is loaded.
  let waiting = 0;
  function person(key, look, facing, standing = null) {
    if (!look) return null;
    if (!ed.people.has(key)) ed.people.set(key, { look, who: personOf(data, look, standing, data.unityLooks?.player?.foot ?? FOOT) });
    const { who } = ed.people.get(key), box = who.box(), img = who.imageAt(who.still, facing ?? "Down", 0);
    if (box && img) return { image: img.src, box: [box.x, box.y, box.w, box.h] };
    if (waiting++ < 40) setTimeout(() => board.isConnected && draw(), 150);
    return null;
  }

  function draw() {
    aim();
    unit = ed.view.w / (board.clientWidth || 900);
    const u = unit, layers = [];
    if (map.image || map.path) layers.push(picture("map", map, [map.x, map.y, map.w, map.h]));
    else layers.push(rect([map.x, map.y, map.w, map.h], { class: "me-blank" }));
    // a square is a unit; seen when they are big enough to help
    if (u < 0.09) layers.push(rect([ed.view.x - ed.view.w, ed.view.y - ed.view.w, ed.view.w * 2, ed.view.w * 2], { fill: "url(#me-grid)", class: "me-grid" }));

    const q0 = chosen();
    const base = (q) => q.y + ((boxOf(data, s, q) ?? [0, 0])[1] ?? 0);
    for (const q of [...places].sort((a, b) => base(b) - base(a))) {
      const e = s.map?.things?.[q.id], pic = map.things?.[q.id];
      const at = (b) => [q.x + b[0], q.y + b[1], b[2], b[3]];
      const who = e?.character ? person(`c:${e.character}`, p.characters.find((c) => c.id === e.character && hasPictures(c.topdown))?.topdown, q.facing)
        : q.kind === "StartPoint" ? person("player", playerLook(data), q.facing, data.unityLooks?.player) : null;
      const el = pic ? picture(q.id, pic, at([pic.x, pic.y, pic.w, pic.h])) : who ? picture(`${q.id}`, who, at(who.box), { opacity: q.kind === "StartPoint" ? 0.55 : 1 })
        : e?.character || q.kind === "StartPoint" ? rect(at([-0.5, -1, 1, 2.1]), { rx: 0.4, class: "me-someone" }) : null;
      if (el) { el.dataset.id = q.id; layers.push(el); }
      const box = boxOf(data, s, q);
      if (box) layers.push(rect(at(box), { class: `me-box ${isThrough(data, s, q) ? "zone" : "solid"}${q === q0 ? " on" : ""}`, "data-id": q.id, "stroke-width": u * (q === q0 ? 2 : 1) }));
    }

    const inWalls = ed.mode === "walls";
    for (const b of unityMapOf(data, s.id)?.fixed ?? []) layers.push(rect(b, { class: "me-wall fixed" }));
    ownWalls().forEach((b, i) => layers.push(rect(b, { class: `me-wall${inWalls ? " live" : ""}${inWalls && ed.wall === i ? " on" : ""}`, "data-wall": inWalls ? i : null, "stroke-width": u })));
    if (map.camera) layers.push(rect(map.camera, { class: `me-camera${ed.camera ? " on" : ""}`, "stroke-width": u * 2, "stroke-dasharray": `${u * 8} ${u * 5}` }));

    // whose round this is
    for (const q of places) {
      const route = (s.map?.things?.[q.id]?.route ?? []).map((id) => places.find((x) => x.id === id)).filter(Boolean);
      if (route.length) layers.push(svg("polyline", { points: [q, ...route].map((x) => `${x.x},${-x.y}`).join(" "), class: `me-route${q === q0 ? " on" : ""}`, "stroke-width": u * 2, "stroke-dasharray": `${u * 6} ${u * 4}` }));
    }
    for (const problem of stageProblems(data, s)) if (problem.at) layers.push(svg("circle", { cx: problem.at.x, cy: -problem.at.y, r: u * 16, class: "me-problem", "stroke-width": u * 3 }, svg("title", {}, problem.message)));

    // names, always the same size on the screen
    if (!inWalls) for (const q of places) {
      const b = boxOf(data, s, q), isIn = q === q0 || ed.route;
      const low = q.y + Math.min(0, b?.[1] ?? 0, map.things?.[q.id]?.y ?? 0);
      const text = svg("text", { x: q.x, y: -low + u * 13, "font-size": u * 11, class: "me-name" }, isIn || q.kind !== "Spot" ? `${ICONS[q.kind] ?? ""} ${q.id}` : "＋");
      const w = ((isIn || q.kind !== "Spot" ? q.id.length * 6.4 + 22 : 16)) * u;
      layers.push(svg("g", { class: `me-label${q === q0 ? " on" : ""}`, "data-id": q.id }, svg("rect", { x: q.x - w / 2, y: -low + u * 2, width: w, height: u * 15, rx: u * 4 }), text));
      if (["StartPoint", "Spot"].includes(q.kind)) layers.push(svg("circle", { cx: q.x, cy: -q.y, r: u * 4, class: "me-dot", "data-id": q.id }));
    }

    const box = shapeOnHand();
    if (box) for (const [hx, hy] of [[0, 0], [0.5, 0], [1, 0], [0, 0.5], [1, 0.5], [0, 1], [0.5, 1], [1, 1]]) {
      const size = u * 9;
      layers.push(svg("rect", { x: box[0] + box[2] * hx - size / 2, y: -(box[1] + box[3] * hy) - size / 2, width: size, height: size, class: "me-handle", "data-handle": `${hx} ${hy}`, "stroke-width": u,
        style: `cursor: ${hx === 0.5 ? "ns" : hy === 0.5 ? "ew" : hx === hy ? "nesw" : "nwse"}-resize` }));
    }
    board.replaceChildren(svg("defs", {}, svg("pattern", { id: "me-grid", width: 1, height: 1, patternUnits: "userSpaceOnUse" }, svg("path", { d: "M1 0H0V1", class: "me-grid-line", "stroke-width": u }))), ...layers);
  }

  // ---- What has handles: the chosen wall, the shape of the chosen thing, the camera's area ----

  function shapeOnHand() {
    if (ed.camera) return s.map?.camera?.area ?? null;
    if (ed.mode === "walls") return ownWalls()[ed.wall] ?? null;
    const q = chosen(), b = q && !ed.route ? boxOf(data, s, q) : null;
    return b && [q.x + b[0], q.y + b[1], b[2], b[3]];
  }
  function setShapeOnHand(box) {
    if (ed.camera) s.map.camera.area = box.map(r2);
    else if (ed.mode === "walls") bringWalls()[ed.wall] = box.map(r2);
    else { const q = chosen(); setShape(data, s, q, { box: [r2(box[0] - q.x), r2(box[1] - q.y), r2(box[2]), r2(box[3])] }); }
  }

  // Onto the squares, or an edge of another wall or of the map when one is near.
  function edge(v, isX, isFree) {
    if (isFree) return r2(v);
    const near = unit * 7, i = isX ? 0 : 1;
    const lines = [[map.x, map.y, map.w, map.h], ...ownWalls().filter((_, k) => k !== ed.wall), ...(unityMapOf(data, s.id)?.fixed ?? [])].flatMap((b) => [b[i], b[i] + b[i + 2]]);
    const best = lines.reduce((m, l) => (Math.abs(l - v) < Math.abs(m - v) ? l : m), Infinity);
    return Math.abs(best - v) < near ? best : snap(v);
  }
  const between = (a, b) => [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y)];

  // ---- By hand ----

  board.addEventListener("pointerdown", (e) => {
    if (e.button > 1) return;
    e.preventDefault();
    board.focus({ preventScroll: true });
    try { board.setPointerCapture(e.pointerId); } catch { /* not an active pointer */ }
    const from = pointAt(e), before = mapsOf(p), start = { ...ed.view }, sx = e.clientX, sy = e.clientY;
    const handle = e.target.dataset.handle?.split(" ").map(Number), wall = e.target.dataset.wall, id = e.target.closest("[data-id]")?.dataset.id;
    let isMoved = false, move = null, up = null;
    const pan = (_, x) => { ed.view = { ...start, x: start.x - ((x.clientX - sx) * unit), y: start.y + ((x.clientY - sy) * unit) }; aim(); };

    if (e.button === 1 || spaceHeld) move = pan;
    else if (handle) {
      const box = [...shapeOnHand()], [hx, hy] = handle;
      move = (at, x) => {
        let [x0, y0, w, ht] = box, x1 = x0 + w, y1 = y0 + ht;
        if (hx === 0) x0 = Math.min(edge(at.x, true, x.altKey), x1 - 0.1); else if (hx === 1) x1 = Math.max(edge(at.x, true, x.altKey), x0 + 0.1);
        if (hy === 0) y0 = Math.min(edge(at.y, false, x.altKey), y1 - 0.1); else if (hy === 1) y1 = Math.max(edge(at.y, false, x.altKey), y0 + 0.1);
        setShapeOnHand([x0, y0, x1 - x0, y1 - y0]);
      };
    } else if (ed.route) {
      up = () => { if (!isMoved) routeTo(id && id !== ed.route ? id : null, from); else draw(); };
      move = pan;
    } else if (ed.mode === "walls" && wall != null) {
      const i = Number(wall), box = [...ownWalls()[i]];
      ed.wall = i;
      move = (at, x) => {
        const nx = edge(box[0] + at.x - from.x, true, x.altKey), ny = edge(box[1] + at.y - from.y, false, x.altKey);
        bringWalls()[i] = [r2(nx), r2(ny), box[2], box[3]];
      };
    } else if (ed.mode === "walls") {
      if (!canWalls) { toast("The walls come with Unity's next sync: switch to the Unity editor for a moment, then back here.", "bad", 6000); return; }
      ed.wall = null;
      const a = { x: edge(from.x, true, e.altKey), y: edge(from.y, false, e.altKey) };
      let isNew = false;
      move = (at, x) => {
        const walls = bringWalls();
        if (!isNew) { walls.push([]); ed.wall = walls.length - 1; isNew = true; }
        walls[ed.wall] = between(a, { x: edge(at.x, true, x.altKey), y: edge(at.y, false, x.altKey) }).map(r2);
      };
      up = () => { const b = isNew && s.map.walls[ed.wall]; if (b && (b[2] < 0.1 || b[3] < 0.1)) { s.map.walls.splice(ed.wall, 1); ed.wall = null; } };
    } else if (id && !ed.camera) {
      const q = places.find((x) => x.id === id);
      move = (at, x) => { Object.assign(thingOf(s, id), { x: snap(q.x + at.x - from.x, x.altKey), y: snap(q.y + at.y - from.y, x.altKey) }); read(); };
      up = () => { if (!isMoved) { ed.hasFocus = true; select(id); } };
      if (selected !== id) { const then = up; up = () => { selected = id; then(); if (isMoved) { select(id); } }; }
    } else {
      move = pan;
      up = () => { if (!isMoved && (selected || ed.camera)) { ed.camera = false; ed.hasFocus = true; select(null); } else draw(); };
    }

    const onMove = (x) => {
      if (!isMoved && Math.hypot(x.clientX - sx, x.clientY - sy) < 4) return;
      isMoved = true;
      move?.(pointAt(x), x);
      if (move !== pan) { read(); draw(); }
    };
    const onUp = (x) => {
      for (const [n, f] of [["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onUp]]) board.removeEventListener(n, f);
      const isPan = move === pan;
      if (isMoved && !isPan) edit(ctx, () => {}, {}, before);
      up?.(x);
      if (isMoved && !isPan) { ed.hasFocus = true; redraw(); }
      else if (board.isConnected) { draw(); drawSide(); }
    };
    for (const [n, f] of [["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onUp]]) board.addEventListener(n, f);
  });
  board.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return;      // the page scrolls
    e.preventDefault();
    zoom(Math.exp(e.deltaY * 0.01), pointAt(e));
  }, { passive: false });

  let spaceHeld = false;
  board.addEventListener("keyup", (e) => { if (e.code === "Space") spaceHeld = false; });
  board.addEventListener("keydown", (e) => {
    const cmd = e.ctrlKey || e.metaKey, by = ARROW_KEYS[e.key];
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.code === "Space") { spaceHeld = true; return done(); }
    if (cmd && e.key.toLowerCase() === "z") { done(); ed.hasFocus = true; if (goBack(ctx, e.shiftKey)) redraw(); return; }
    if (cmd && e.key.toLowerCase() === "y") { done(); ed.hasFocus = true; if (goBack(ctx, true)) redraw(); return; }
    if (cmd && e.key.toLowerCase() === "d") { done(); return void duplicate().catch(fail); }
    if (cmd || e.altKey) return;
    if (by) {
      const step = e.shiftKey ? 1 : GRID;
      if (ed.mode === "walls" && ownWalls()[ed.wall]) { done(); return change(() => { const b = bringWalls()[ed.wall]; b[0] = r2(b[0] + by[0] * step); b[1] = r2(b[1] + by[1] * step); }); }
      const q = chosen();
      if (q) { done(); return change(() => Object.assign(thingOf(s, q.id), { x: r2(q.x + by[0] * step), y: r2(q.y + by[1] * step) })); }
    }
    if (e.key === "Delete" || e.key === "Backspace") { done(); return void remove().catch(fail); }
    if (e.key === "Escape") {
      if (ed.route) { done(); ed.route = null; ed.hasFocus = true; redraw(); }
      else if (ed.wall != null || selected || ed.camera) { done(); ed.wall = null; ed.camera = false; ed.hasFocus = true; select(null); }
    }
  });

  // ---- Adding ----

  const taken = () => [...new Set([...places.map((q) => q.id), ...unityPlacesOf(data, s).map((q) => q.id), ...(s.objects ?? []).map((o) => o.id)])];
  function freeId(name) {
    const base = name.replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ?? "").toUpperCase()).replace(/^[^A-Za-z]+/, "").replace(/^./, (c) => c.toUpperCase()) || "Thing";
    const all = taken();
    if (!all.includes(base)) return base;
    for (let n = 2; ; n++) if (!all.includes(base + n)) return base + n;
  }
  const askId = (what, name) => ask({ title: `New ${what.toLowerCase()} in ${s.id}`, label: "Id (letters and digits, kept for good once saves exist)", value: freeId(name), validate: validId(taken(), "something here") });
  const middle = () => ({ x: snap(ed.view.x), y: snap(ed.view.y) });

  function put(id, entry) {
    const object = isObject(entry.kind) && !(s.objects ?? []).some((o) => o.id === id) ? newObject(id, entry.kind) : null;
    if (object) (s.objects ??= []).push(object);
    ed.mode = "things";
    ed.camera = false;
    edit(ctx, () => { thingOf(s, id); s.map.things[id] = entry; }, { added: object ? [{ stage: s.id, object }] : [] });
    ed.hasFocus = true;
    select(id);
  }

  async function addPictured(path, name) {
    const img = await imageAt(data, path);
    // one already on a stage has a size and a shape
    let entry = null;
    for (const x of p.stages) for (const e of Object.values(x.map?.things ?? {})) if (e.picture?.path === path) entry ??= { picture: { ...e.picture }, box: e.box && [...e.box], through: e.through };
    if (!entry) {
      const w = r2(Math.min(20, Math.max(0.5, img.naturalWidth * PIXEL))), ht = r2((w * img.naturalHeight) / img.naturalWidth);
      entry = { picture: { path, w, h: ht }, box: guessBox(img, w, ht) };
    }
    const id = await askId("Thing", name);
    if (id) put(id, { kind: "Object", ...middle(), ...JSON.parse(JSON.stringify(entry)) });
  }

  async function add(anchor) {
    const used = [...new Set(p.stages.flatMap((x) => Object.values(x.map?.things ?? {}).map((e) => e.picture?.path).filter(Boolean)))];
    const what = await pick(anchor, { title: "Put on the map", search: false, items: [
      { value: "picture", icon: "🖼", label: "Thing with a picture…", hint: "A table, a sign, a tree: PNG with a see-through background" },
      used.length ? { value: "again", icon: "🖼", label: "Thing with a picture used before…", hint: "With the same size and shape" } : null,
      { value: "character", icon: "🧍", label: "Character…", hint: "Someone from the Characters page: to talk to, walking around if you like" },
      { value: "hidden", icon: "▢", label: "Thing the map already shows", hint: "Drawn in the map's picture: only its place and shape" },
      { value: "Door", icon: "🚪", label: "Door or way out", hint: "Leads to another stage" },
      { value: "Area", icon: "▦", label: "Area", hint: "Something happens when the player walks in" },
      { value: "StartPoint", icon: "⚐", label: "Start point", hint: "Where the player arrives" },
      { value: "Spot", icon: "＋", label: "Spot", hint: "A place for walks, the camera and positions by story" },
    ].filter(Boolean) });
    if (!what) return;
    if (what === "picture") {
      const file = await chooseFile("image/png,image/jpeg");
      if (!file) return;
      await imageOfFile(file);
      return addPictured(await uploadMedia(data, PICTURES, file), file.name);
    }
    if (what === "again") {
      const path = await pick(anchor, { title: "Which picture", items: used.map((x) => ({ value: x, label: x.split("/").pop(), icon: "🖼" })) });
      return path ? addPictured(path, path.split("/").pop()) : null;
    }
    if (what === "character") {
      const who = await pick(anchor, { title: "Who", items: p.characters.map((c) => ({ value: c.id, label: c.id, icon: "🧍", hint: hasPictures(c.topdown) ? "" : "no pictures for the map yet: a plain stand-in" })), emptyText: "Add characters on the Characters page first." });
      const id = who && await askId("Character", who);
      return id ? put(id, { kind: "Object", ...middle(), character: who, faces: "Down" }) : null;
    }
    if (what === "hidden") { const id = await askId("Thing", "Thing"); return id ? put(id, { kind: "Object", ...middle(), box: [...THING_BOX] }) : null; }
    const id = await askId(KIND_NAMES[what], { Door: "Door", Area: "Area", StartPoint: places.some((q) => q.kind === "StartPoint") ? "From" : "Start", Spot: "Spot" }[what]);
    if (!id) return;
    put(id, { kind: what, ...middle(), ...(isObject(what) ? { box: [...THING_BOX] } : {}), ...(what === "Door" ? { enter: "Up" } : {}), ...(what === "StartPoint" ? { faces: "Down" } : {}) });
  }

  async function duplicate() {
    if (ed.mode === "walls") {
      const b = ownWalls()[ed.wall];
      if (b) change(() => { const walls = bringWalls(); walls.push([r2(b[0] + 0.5), r2(b[1] - 0.5), b[2], b[3]]); ed.wall = walls.length - 1; });
      return;
    }
    const q = chosen(), e = q && s.map?.things?.[q.id];
    if (!e?.kind) return q && toast("Made in Unity: only what is made here can be doubled.", "bad");
    put(freeId(q.id.replace(/\d+$/, "")), { ...structuredClone(e), x: r2(q.x + 1), y: r2(q.y - 1) });
  }

  // Who names a marker of this stage.
  function usesOf(id) {
    const found = new Set();
    for (const c of data.conversations) for (const x of signalsIn(c.data.body, data.signals)) if ((x.spec?.args ?? []).some((a, i) => ["Marker", "Walker", "StartPoint"].includes(a.kind) && x.args[i] === id)) found.add(`the conversation ${c.data.name}`);
    for (const x of p.stages) for (const o of x.objects ?? []) {
      if (o.to === s.id && o.startPoint === id) found.add(`door ${o.id} in ${x.id}`);
      if (x === s && (o.positions ?? []).some((r) => r.at === id)) found.add(`where ${o.id} stands`);
    }
    for (const [other, e] of Object.entries(s.map?.things ?? {})) if (e.route?.includes(id)) found.add(`${other}'s round`);
    return [...found];
  }

  async function remove() {
    if (ed.mode === "walls") {
      if (ownWalls()[ed.wall]) change(() => { bringWalls().splice(ed.wall, 1); ed.wall = null; });
      return;
    }
    const q = chosen();
    if (!q) return;
    if (!q.made) return toast(`${q.id} was made in Unity: it can be moved here, but only Unity can delete it.`, "bad", 5000);
    const uses = usesOf(q.id), object = (s.objects ?? []).find((o) => o.id === q.id), isWritten = object && !same(object, newObject(object.id, object.kind));
    if ((uses.length || isWritten) && !(await confirm(`Remove ${q.id}`, [uses.length ? `${uses.join(", ")} still use${uses.length === 1 ? "s" : ""} it.` : "", isWritten ? "What it says goes too." : "", "Undo brings it back."].filter(Boolean).join(" "), "Remove", true))) return;
    if (object) s.objects.splice(s.objects.indexOf(object), 1);
    edit(ctx, () => {
      delete s.map.things[q.id];
      for (const e of Object.values(s.map.things)) if (e.route) e.route = e.route.filter((x) => x !== q.id);
    }, { removed: object ? [{ stage: s.id, object }] : [] });
    ed.hasFocus = true;
    select(null);
  }

  // ---- Rounds ----

  function routeTo(id, at) {
    const who = ed.route;
    change(() => {
      const e = thingOf(s, who);
      let spot = id;
      if (!spot) {
        spot = freeId(`${who}Spot`);
        thingOf(s, spot);
        s.map.things[spot] = { kind: "Spot", x: snap(at.x), y: snap(at.y) };
      }
      e.route = [...(e.route ?? []), spot];
    });
  }

  // ---- Beside the map ----

  const number = (value, onSet, { title, min = null, step = GRID } = {}) => {
    const el = h("input.input.number", { type: "number", step, min, title, "aria-label": title, onchange: () => { const v = Number(el.value); if (Number.isFinite(v) && (min == null || v >= min)) onSet(r2(v)); else el.value = value; } });
    el.value = value;
    return el;
  };
  const ways = (now, onSet, label) => h("span.me-ways", { role: "group", "aria-label": label }, WAYS.map((w) => h(`button.mini${now === w ? ".on" : ""}`, { type: "button", title: w, "aria-label": w, "aria-pressed": String(now === w), onclick: () => onSet(w) }, ARROWS[w])));
  const row = (name, ...what) => [h("dt", name), h("dd", what)];
  const boxFields = (b, onSet) => h("span.me-numbers", number(b[2], (v) => onSet([b[0], b[1], v, b[3]]), { title: "Width", min: 0.1 }), " × ", number(b[3], (v) => onSet([b[0], b[1], b[2], v]), { title: "Height", min: 0.1 }));

  function aboutThing(q) {
    const e = s.map?.things?.[q.id] ?? {}, isMade = !!q.made, box = boxOf(data, s, q), alike = box ? alikeOf(data, s, q) : [];
    const set = (key, v) => change(() => { const t = thingOf(s, q.id); if (v == null) delete t[key]; else t[key] = v; });
    const walks = q.walks || !!e.character;
    const theirs = unityPlacesOf(data, s).find((x) => x.id === q.id);
    const isChanged = !isMade && Object.keys(e).length > 0;
    return [
      h("div.card-head", h("h3", `${ICONS[q.kind] ?? ""} ${q.id}`), h("span.dim", e.character ? `character ${e.character}` : KIND_NAMES[q.kind], isMade ? "" : " made in Unity"), h("span.spacer"),
        h("button.mini", { type: "button", title: "More", "aria-label": `${q.id} on the map: more`, onclick: (x) => menu(x.currentTarget, [
          isMade ? { icon: "⧉", label: "Make another", hint: "Ctrl+D", run: () => duplicate() } : null,
          isMade ? { icon: "✎", label: "Change its Id…", run: () => rename(q) } : null,
          isChanged && theirs ? { icon: "↺", label: "As it is in Unity", hint: "Forgets the place and shape given here", run: () => change(() => { delete s.map.things[q.id]; }) } : null,
          { icon: "🗑", label: "Remove from the map", hint: isMade ? "Delete" : "Only Unity can: it was made there", disabled: !isMade, danger: true, run: () => remove() },
        ].filter(Boolean)).catch(fail) }, "⋯")),
      h("dl.facts.edit",
        row("Place", h("span.me-numbers", number(q.x, (v) => change(() => Object.assign(thingOf(s, q.id), { x: v, y: q.y })), { title: "x" }), " , ", number(q.y, (v) => change(() => Object.assign(thingOf(s, q.id), { x: q.x, y: v })), { title: "y" }))),
        isMade && q.kind === "Object" && !e.character ? row("Picture", h("div.me-picture-row", imageSlot(ctx, { path: e.picture?.path, folder: PICTURES, onChange: (path) => setPicture(q, path).catch(fail) }),
          e.picture ? [" ", number(e.picture.w, (v) => change(() => resize(q, v)), { title: "Width on the map", min: 0.1 }), h("span.dim", " wide")] : h("span.dim", " none: the map already shows it"))) : null,
        q.kind === "StartPoint" || walks ? row("Faces", ways(q.facing ?? (walks ? data.unityLooks?.people?.[s.id]?.[q.id]?.facing : null) ?? "Down", (w) => set("faces", w), "Faces")) : null,
        q.kind === "Door" ? row("Walked into", ways(map.doors?.[q.id] ?? "Up", (w) => set("enter", w), "The way one walks into it")) : null,
        box ? row(q.kind === "Object" ? "Shape" : q.kind === "Door" ? "Way through" : "Area", boxFields(box, (b) => change(() => setShape(data, s, q, { box: b }))),
          map.things?.[q.id] ? [" ", h("button.btn.small-btn", { type: "button", title: "As wide as its picture, and the lower half of it", onclick: () => guess(q).catch(fail) }, "Guess from the picture")] : null)
          : isObject(q.kind) ? row("Shape", h("span.dim", unityMapOf(data, s.id)?.boxes ? "more than a box: set in Unity" : "comes with Unity's next sync")) : null,
        q.kind === "Object" && box ? row("", h("label.check", h("input", { type: "checkbox", checked: isThrough(data, s, q), onchange: (x) => change(() => setShape(data, s, q, { through: x.target.checked })) }), " the player can walk over it")) : null,
        alike.length ? row("", h("label.check", h("input", { type: "checkbox", checked: ed.alike, onchange: (x) => { ed.alike = x.target.checked; } }), ` the same shape for ${alike.length} more that look${alike.length === 1 ? "s" : ""} like it`,
          h("span.dim", ` (${[...new Set(alike.map((a) => a.stage.id))].join(", ")})`))) : null,
        walks ? row("Walks around", rounds(q, e, set)) : null)];
  }

  function rounds(q, e, set) {
    const route = e.route ?? [];
    if (ed.route === q.id) return [h("p.hint", "Click on the map: each click is the next place they walk to."), h("button.btn.primary.small-btn", { type: "button", onclick: () => { ed.route = null; ed.hasFocus = true; redraw(); } }, "Done")];
    return [
      route.length ? h("div.me-chips", route.map((id, i) => h("span.chip", places.some((x) => x.id === id) ? id : h("span.bad", `${id}?`), h("button.mini", { type: "button", "aria-label": `Take ${id} out`, title: "Take out", onclick: () => set("route", route.filter((_, k) => k !== i)) }, "✕")))) : h("span.dim", q.made || e.route ? "no, stands there " : "as in Unity "),
      h("button.btn.small-btn", { type: "button", onclick: () => { ed.route = q.id; ed.hasFocus = true; redraw(); } }, route.length ? "＋ More places" : "＋ Draw the way"),
      route.length ? h("div.me-numbers", h("label.check", h("input", { type: "checkbox", checked: e.loop !== false, onchange: (x) => set("loop", x.target.checked ? null : false) }), " there and back, again and again"), " ",
        number(e.speed ?? 3, (v) => set("speed", v), { title: "Units a second", min: 0.1, step: 0.5 }), h("span.dim", " units a second")) : null,
      route.length ? h("p.hint.small", "They stop and turn to the player when talked to, then go on.") : null];
  }

  async function guess(q) {
    const pic = map.things[q.id], img = pic.path ? await imageAt(data, pic.path) : await loadImage(pic.image);
    const b = guessBox(img, pic.w, pic.h);
    change(() => setShape(data, s, q, { box: q.walks ? PERSON_BOX : [r2(b[0] + pic.x + pic.w / 2), r2(b[1] + pic.y + pic.h / 2), b[2], b[3]] }));
  }
  async function setPicture(q, path) {
    if (!path) return change(() => { delete thingOf(s, q.id).picture; });
    const img = await imageAt(data, path), old = s.map.things[q.id].picture;
    const w = old?.w ?? r2(Math.min(20, Math.max(0.5, img.naturalWidth * PIXEL))), ht = r2((w * img.naturalHeight) / img.naturalWidth);
    change(() => Object.assign(thingOf(s, q.id), { picture: { path, w, h: ht }, box: guessBox(img, w, ht) }));
  }
  function resize(q, w) {
    const e = thingOf(s, q.id), k = w / e.picture.w;
    e.picture = { ...e.picture, w, h: r2(e.picture.h * k) };
    if (e.box) e.box = scaled(e.box, k);
  }
  async function rename(q) {
    const inSignals = usesOf(q.id).filter((x) => x.startsWith("the conversation"));
    if (inSignals.length) return toast(`${inSignals.join(", ")} name${inSignals.length === 1 ? "s" : ""} ${q.id}: change that first.`, "bad", 6000);
    const id = await ask({ title: `Another Id for ${q.id}`, label: "Id (letters and digits). Saves of the game know it by its old one.", value: q.id, validate: validId(taken().filter((x) => x !== q.id), "something here") });
    if (!id || id === q.id) return;
    for (const x of p.stages) for (const o of x.objects ?? []) {
      if (x === s && o.id === q.id) o.id = id;
      if (o.to === s.id && o.startPoint === q.id) o.startPoint = id;
      if (x === s) for (const r of o.positions ?? []) if (r.at === q.id) r.at = id;
    }
    s.map.things = Object.fromEntries(Object.entries(s.map.things).map(([k, e]) => [k === q.id ? id : k, e.route ? { ...e, route: e.route.map((x) => (x === q.id ? id : x)) } : e]));
    ed.undo = [];      // they know it by its old one
    ed.redo = [];
    ctx.session.projectChanged();
    select(id);
  }

  function aboutWalls() {
    const b = ownWalls()[ed.wall], count = ownWalls().length, fixed = unityMapOf(data, s.id)?.fixed?.length ?? 0;
    return [
      h("h3", "Walls"),
      !canWalls ? h("p.warn.small", "The walls come with Unity's next sync: switch to the Unity editor for a moment, then back here.") : null,
      b ? h("dl.facts.edit",
        row("Place", h("span.me-numbers", number(b[0], (v) => change(() => { bringWalls()[ed.wall][0] = v; }), { title: "Left" }), " , ", number(b[1], (v) => change(() => { bringWalls()[ed.wall][1] = v; }), { title: "Bottom" }))),
        row("Size", boxFields(b, (v) => change(() => { bringWalls()[ed.wall] = v; }))),
        row("", h("button.btn.small-btn", { type: "button", onclick: () => remove().catch(fail) }, "🗑 Delete"), " ", h("button.btn.small-btn", { type: "button", title: "Ctrl+D", onclick: () => duplicate().catch(fail) }, "⧉ Another")))
        : h("p.hint", "Drag on the map to draw a wall. Click one to move it, or pull its corners. Alt: off the squares."),
      h("p.dim", `${count} wall${count === 1 ? "" : "s"}`, fixed ? `, and ${fixed} solid things only Unity can change (grey)` : ""),
      canWalls ? h("button.btn.small-btn", { type: "button", title: "Four walls just outside the map's picture", onclick: () => change(() => bringWalls().push(...edgeWalls(map))) }, "＋ Walls around the map") : null,
      s.map?.walls && unityMapOf(data, s.id)?.walls && !same(s.map.walls, unityMapOf(data, s.id).walls) ? [" ", h("button.btn.small-btn", { type: "button", title: "Forgets the changes Unity doesn't have yet", onclick: () => change(() => { delete s.map.walls; ed.wall = null; }) }, "↺ As they are in Unity")] : null];
  }

  function aboutStage() {
    const m = s.map ?? {}, u = unityMapOf(data, s.id);
    const camera = m.camera ? (m.camera.area ? "area" : "free") : "unity";
    const sound = m.footstep ?? u?.footstep ?? "";
    return [
      h("h3", s.id),
      h("dl.facts.edit",
        row("Map picture", h("div.me-picture-row", imageSlot(ctx, { path: m.picture?.path, folder: PICTURES, onChange: (path) => setGround(path).catch(fail) }),
          m.picture ? [" ", number(m.picture.w, (w) => change(() => scaleGround(w)), { title: "Width of the map", min: 1, step: 1 }), h("span.dim", " units wide")] : h("span.dim", u?.image && !u.ground ? " drawn in Unity; one here goes under it" : " a drawing of the whole place"))),
        row("Camera", h("select.input", { onchange: (e) => { const v = e.target.value; ed.camera = v === "area" && camera !== "area" ? true : false; change(() => setCamera(v)); } },
          u ? h("option", { value: "unity", selected: camera === "unity" }, `As in Unity (${u.camera ? "stays inside an area" : u.fixed ? "follows anywhere" : "not known yet"})`) : camera === "unity" ? h("option", { value: "unity", selected: true }, "Follows the player anywhere") : null,
          u || camera !== "unity" ? h("option", { value: "free", selected: camera === "free" }, "Follows the player anywhere") : null, h("option", { value: "area", selected: camera === "area" }, "Stays inside an area")),
          camera === "area" ? [" ", h("button.btn.small-btn", { type: "button", onclick: () => { ed.camera = !ed.camera; ed.hasFocus = true; redraw(); } }, ed.camera ? "Done" : "Change the area"), " ",
            h("button.btn.small-btn", { type: "button", onclick: () => change(() => { s.map.camera.area = [map.x, map.y, map.w, map.h].map(r2); }) }, "The whole map")] : null),
        row("Footsteps", pickerButton(sound, "the player's own", (a) => pick(a, { title: "Footsteps on this ground", items: [{ value: "", label: "The player's own", icon: "∅" }, ...(p.sounds ?? []).map((x) => ({ value: x, label: x, icon: "♪" }))], current: sound, search: true })
          .then((v) => { if (v !== undefined) change(() => { (s.map ??= {}).footstep = v; if (!v && !u?.footstep) delete s.map.footstep; }); })), sound ? [" ", soundButton(ctx, sound)] : null)),
      h("p.hint", "Click something to change it, and drag it to move it. Drag the ground to move the view; Ctrl and the wheel (or a pinch on a trackpad) zooms.")];
  }
  function setCamera(v) {
    const m = (s.map ??= {});
    if (v === "unity") delete m.camera;
    else m.camera = v === "free" ? {} : { area: [map.x, map.y, map.w, map.h].map(r2) };
  }
  async function setGround(path) {
    if (!path) return change(() => { delete s.map.picture; });
    const img = await imageAt(data, path), old = s.map?.picture;
    const w = old?.w ?? (img.naturalWidth <= 2400 ? r2(img.naturalWidth * PIXEL) : 60), ht = r2((w * img.naturalHeight) / img.naturalWidth);
    const cx = old ? old.x + old.w / 2 : 0, cy = old ? old.y + old.h / 2 : 0;
    ed.view = null;
    change(() => { (s.map ??= {}).picture = { path, x: r2(cx - w / 2), y: r2(cy - ht / 2), w, h: ht }; });
  }
  // The walls and the camera around the old size go along.
  function scaleGround(w) {
    const m = s.map, old = m.picture, k = w / old.w, now = { path: old.path, w, h: r2(old.h * k) };
    now.x = r2(old.x + old.w / 2 - w / 2);
    now.y = r2(old.y + old.h / 2 - now.h / 2);
    const around = edgeWalls(old), next = edgeWalls(now);
    if (m.walls) m.walls = m.walls.map((b) => { const i = around.findIndex((a) => same(a, b)); return i < 0 ? b : next[i]; });
    if (same(m.camera?.area, [old.x, old.y, old.w, old.h])) m.camera.area = [now.x, now.y, now.w, now.h];
    m.picture = now;
    ed.view = null;
  }

  function drawSide() {
    const q = chosen();
    side.replaceChildren(...[ed.mode === "walls" ? aboutWalls() : q ? aboutThing(q) : aboutStage()].flat(Infinity).filter(Boolean));
  }

  // ---- The page ----

  const mode = (id, label, title) => h(`button.chip${ed.mode === id ? ".on" : ""}`, { type: "button", title, "aria-pressed": String(ed.mode === id), onclick: () => { ed.mode = id; ed.wall = null; ed.camera = false; ed.route = null; ed.hasFocus = true; redraw(); } }, label);
  const problems = stageProblems(data, s);
  const el = h("div.me",
    h("div.me-tools", mode("things", "↖ Things", "Choose, move and place things"), mode("walls", "▭ Walls", "Draw and change walls"),
      h("button.btn.small-btn", { type: "button", onclick: (e) => add(e.currentTarget).catch(fail) }, "＋ Add…"),
      h("span.spacer"),
      h("button.mini", { type: "button", title: "Undo (Ctrl+Z)", "aria-label": "Undo", disabled: !ed.undo.length, onclick: () => { goBack(ctx, false); redraw(); } }, "↶"),
      h("button.mini", { type: "button", title: "Redo (Ctrl+Shift+Z)", "aria-label": "Redo", disabled: !ed.redo.length, onclick: () => { goBack(ctx, true); redraw(); } }, "↷"),
      h("button.mini", { type: "button", title: "Closer", "aria-label": "Closer", onclick: () => zoom(0.7) }, "＋"),
      h("button.mini", { type: "button", title: "Farther", "aria-label": "Farther", onclick: () => zoom(1 / 0.7) }, "－"),
      h("button.mini", { type: "button", title: "The whole map", "aria-label": "The whole map", onclick: () => { fit(); draw(); } }, "⛶"),
      h("button.btn.small-btn", { type: "button", title: "Walk around on it as it is now", onclick: () => playStage(ctx, { stage: s.id }) }, "▶ Try it"),
      h("button.btn.primary.small-btn", { type: "button", onclick: () => { openEditor(s, false); redraw(); } }, "Done")),
    problems.length ? h("ul.me-problems", problems.map((x) => h("li", "⚠ ", x.at ? h("button.link-btn", { type: "button", onclick: () => { ed.view = { ...x.at, w: Math.min(ed.view.w, 30) }; draw(); } }, x.message) : x.message))) : null,
    h("div.me-room", h("div.me-frame", board), side));
  drawSide();
  draw();       // again once its size on the screen is known
  new ResizeObserver((_, o) => (board.isConnected ? draw() : o.disconnect())).observe(board);
  if (ed.hasFocus) { ed.hasFocus = false; requestAnimationFrame(() => board.focus({ preventScroll: true })); }
  return el;
}
