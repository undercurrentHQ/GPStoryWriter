// How a topdown character looks on the map (project.json `animationSets` and a character's `topdown`, FORMAT.md): a set
// says which pictures a character needs and how they play; the character fills them. Pictures are single frames in
// media/topdown/<Character>/ (a sprite sheet is cut up here), which Unity's sync puts into a sprite library.
import { mediaUrl, uploadMedia } from "./media.js";

export const DIRECTIONS = ["Down", "Left", "Right", "Up"];
export const ARROWS = { Down: "↓", Left: "←", Right: "→", Up: "↑" };
export const FRAMES = "image/png,image/jpeg";

// GP Topdown's own animations. Unity knows this set by its id and its action names.
const PERSON = { id: "Person", actions: [{ id: "Idle", frames: 1, speed: 7, loop: true }, { id: "Walk", frames: 4, speed: 7, loop: true }] };

export const setsOf = (project) => (project.animationSets?.length ? project.animationSets : [PERSON]);
export const setOf = (project, look) => setsOf(project).find((s) => s.id === look?.set) ?? setsOf(project)[0];

// The sets are written into the project with the first look (or the first speed change).
export function ownSets(project) {
  if (!project.animationSets?.length) project.animationSets = [structuredClone(PERSON)];
  return project.animationSets;
}

// A game's own actions (Wave, Sit…) play when a conversation asks (Act_Mom_Wave); GP's own two play by themselves.
export const OWN_ACTION = /^[A-Za-z][A-Za-z0-9]*$/;
export const isOwnAction = (a) => a.id !== "Idle" && a.id !== "Walk";
export const ownActions = (set) => set.actions.filter(isOwnAction);
export const ownActionNames = (project) => [...new Set(setsOf(project).flatMap((s) => ownActions(s).map((a) => a.id)))];
export const ENDS = [["stand", "Stands normally again"], ["loop", "Goes on until the next walk or action"], ["stay", "Stays on the last frame until the next walk or action"]];
export const endOf = (a) => (a.loop ? "loop" : a.stay ? "stay" : "stand");
export function setEnd(a, end) {
  a.loop = end === "loop";
  if (end === "stay") a.stay = true; else delete a.stay;
}
export const hasAction = (look, id) => Object.values(look?.frames?.[id] ?? {}).some((row) => row.some(Boolean));
// The frame to show after so many seconds; null: it is over.
export function frameAfter(a, seconds) {
  const n = Math.floor(seconds * (a.speed || 7));
  return a.loop ? n % a.frames : n < a.frames ? n : a.stay ? a.frames - 1 : null;
}

// ---- Slots: "Walk/Left/2" (action, direction, frame from 0) ------------------------------------------

export const slotKey = (action, dir, i) => `${action}/${dir}/${i}`;
export const parseSlot = (key) => { const [action, dir, i] = key.split("/"); return { action, dir, i: +i }; };
export const slotsOf = (set) => set.actions.flatMap((a) => DIRECTIONS.flatMap((d) => Array.from({ length: a.frames }, (_, i) => slotKey(a.id, d, i))));

export const pathAt = (look, key) => { const s = parseSlot(key); return look?.frames?.[s.action]?.[s.dir]?.[s.i] ?? null; };

export function setPath(look, key, path) {
  const { action, dir, i } = parseSlot(key);
  const row = ((((look.frames ??= {})[action] ??= {})[dir]) ??= []);
  while (row.length <= i) row.push(null);
  row[i] = path || null;
  if (row.some(Boolean)) return;
  delete look.frames[action][dir];
  if (!Object.keys(look.frames[action]).length) delete look.frames[action];
}

export const hasPictures = (look) => Object.values(look?.frames ?? {}).some((dirs) => Object.values(dirs).some((row) => row.some(Boolean)));
// Nobody has to have every action, or every direction of one: only what an own action's begun rows lack is missing.
export const missingOf = (look, set) => slotsOf(set).filter((k) => {
  const { action, dir } = parseSlot(k);
  return !pathAt(look, k) && (!isOwnAction({ id: action }) || look?.frames?.[action]?.[dir]?.some(Boolean));
});

// What is shown for a slot, with the nearest picture standing in for a missing one. Unity's import has the same rule
// (CharacterLooks.Shown): the frames before it, any of the row, standing the same way, then any picture at all. An own
// action without this direction is shown from the first one it has (CharacterActionPlayer), or not at all.
export function shownAt(look, set, action, dir, i) {
  const row = look?.frames?.[action]?.[dir] ?? [];
  for (let n = i; n >= 0; n--) if (row[n]) return row[n];
  const any = (r) => r?.find(Boolean) ?? null;
  if (any(row)) return any(row);
  if (isOwnAction({ id: action })) {
    const from = DIRECTIONS.find((d) => any(look?.frames?.[action]?.[d]));
    return from ? shownAt(look, set, action, from, i) : null;
  }
  for (const a of set.actions) { const p = any(look?.frames?.[a.id]?.[dir]); if (p) return p; }
  for (const a of set.actions) for (const d of DIRECTIONS) { const p = any(look?.frames?.[a.id]?.[d]); if (p) return p; }
  return null;
}

// ---- Pictures ------------------------------------------------------------------------------------------

export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("That picture couldn't be read."));
    img.src = url;
  });
}

export async function imageOfFile(file) {
  if (!/^image\/(png|jpeg)$/.test(file.type)) throw new Error(`${file.name}: use a PNG or JPEG picture.`);
  const url = URL.createObjectURL(file);
  try { return await loadImage(url); } finally { URL.revokeObjectURL(url); }
}

// The images of a look, loaded as they are asked for: imageAt(action, dir, i) → image, or null (yet). look and set are read
// on every call. A picture is a media path, or its data itself (Unity's looks, below).
export function imagesOf(data, look, set) {
  const images = new Map();
  return (action, dir, i) => {
    const path = shownAt(look(), set(), action, dir, i);
    if (!path) return null;
    if (!images.has(path)) {
      images.set(path, null);
      (path.startsWith("data:") ? Promise.resolve(path) : mediaUrl(data, path)).then((url) => url && loadImage(url)).then((img) => images.set(path, img ?? null)).catch(() => {});
    }
    return images.get(path);
  };
}

const canvasOf = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });

export function cut(img, x, y, w, h, mirrored = false) {
  const c = canvasOf(w, h);
  const g = c.getContext("2d");
  g.imageSmoothingEnabled = false;
  if (mirrored) { g.translate(w, 0); g.scale(-1, 1); }
  g.drawImage(img, x, y, w, h, 0, 0, w, h);
  return c;
}

export const isEmptyCell = (canvas) => {
  const d = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i]) return false;
  return true;
};

const fileOf = (dataUrl, name) => new File([Uint8Array.from(atob(dataUrl.split(",")[1]), (c) => c.charCodeAt(0))], name, { type: "image/png" });
const slug = (key) => { const { action, dir, i } = parseSlot(key); return `${action}_${dir}_${i + 1}`.toLowerCase(); };
export const folderOf = (id) => `media/topdown/${id}`;

// Uploads what fills the slots (slot key → canvas) and sets them; the same picture in several slots is uploaded once.
export async function fillSlots(data, id, look, cells) {
  const paths = new Map();
  for (const [key, canvas] of cells) {
    const content = canvas.toDataURL("image/png");
    if (!paths.has(content)) paths.set(content, uploadMedia(data, folderOf(id), fileOf(content, `${slug(key)}.png`)));
  }
  await Promise.all(paths.values());   // nothing is set unless all of it is there
  for (const [key, canvas] of cells) setPath(look, key, await paths.get(canvas.toDataURL("image/png")));
}

// Right = Left, turned around (or Left = Right), for every action. Returns the slots to fill.
export async function mirrored(data, look, set, from, to) {
  const cells = new Map();
  for (const key of slotsOf(set)) {
    const { action, dir, i } = parseSlot(key);
    const path = dir === from ? pathAt(look, key) : null;
    if (!path) continue;
    const img = await loadImage(await mediaUrl(data, path));
    cells.set(slotKey(action, to, i), cut(img, 0, 0, img.naturalWidth, img.naturalHeight, true));
  }
  return cells;
}

export async function frameSize(data, look, set) {
  const path = slotsOf(set).map((k) => pathAt(look, k)).find(Boolean);
  const url = path ? await mediaUrl(data, path).catch(() => null) : null;
  if (!url) return null;
  const img = await loadImage(url);
  return { w: img.naturalWidth, h: img.naturalHeight };
}

// ---- What a file's name says ---------------------------------------------------------------------------

const DIR_WORDS = { down: "Down", front: "Down", south: "Down", d: "Down", s: "Down", up: "Up", back: "Up", north: "Up", u: "Up", n: "Up", left: "Left", west: "Left", l: "Left", w: "Left", right: "Right", east: "Right", r: "Right", e: "Right" };
const ACTION_WORDS = { idle: "Idle", stand: "Idle", standing: "Idle", walk: "Walk", walking: "Walk", run: "Walk", running: "Walk", move: "Walk", step: "Walk" };

// "mom_walk_left_2.png" → { action: "Walk", dir: "Left", number: 2 }
export function readName(name, set) {
  const words = name.replace(/\.[^.]+$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Za-z])(\d)/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  // the last word that fits, and a whole word before a single letter ("s_walk_left")
  const find = (map) => { const hits = words.filter((w) => map[w]); return map[hits.filter((w) => w.length > 1).pop() ?? hits.pop()] ?? null; };
  const joined = words.join("");
  const own = set.actions.find((a) => words.includes(a.id.toLowerCase()))?.id
    ?? ownActions(set).filter((a) => a.id.length > 3 && joined.includes(a.id.toLowerCase())).sort((a, b) => b.id.length - a.id.length)[0]?.id;
  const action = own ?? find(ACTION_WORDS);
  const last = words[words.length - 1];
  return { action: set.actions.some((a) => a.id === action) ? action : null, dir: find(DIR_WORDS), number: /^\d+$/.test(last ?? "") ? +last : null };
}

// Fewer pictures than an action has frames: step, stand, step, stand.
export function spread(list, frames) {
  if (list.length >= frames) return list.slice(0, frames);
  if (list.length === 3 && frames === 4) return [list[0], list[1], list[2], list[1]];
  return Array.from({ length: frames }, (_, i) => list[i % list.length]);
}

// Several files at once, each a frame or a strip of them, sorted by name. Returns { cells, unknown: [names], more }.
export async function readFiles(files, set, size) {
  const pictures = [];
  for (const file of files) pictures.push({ file, img: await imageOfFile(file), ...readName(file.name, set) });
  const smallest = pictures.reduce((a, b) => (a.img.naturalWidth * a.img.naturalHeight <= b.img.naturalWidth * b.img.naturalHeight ? a : b));
  let w = size?.w ?? smallest.img.naturalWidth;
  let h = size?.h ?? smallest.img.naturalHeight;
  const fits = (p) => p.img.naturalWidth % w === 0 && p.img.naturalHeight % h === 0;
  if (!pictures.every(fits)) ({ naturalWidth: w, naturalHeight: h } = smallest.img);

  const rows = new Map();   // "Walk/Left" → [{ number, canvases }]
  const unknown = [];
  for (const p of pictures) {
    const strip = fits(p) && (p.img.naturalWidth > w || p.img.naturalHeight > h);
    const action = p.action ?? (strip || p.number != null ? set.actions.find((a) => a.frames > 1) : set.actions.find((a) => a.frames === 1))?.id ?? set.actions[0].id;
    if (!p.dir && isOwnAction({ id: action })) p.dir = "Down";
    if (!p.dir) { unknown.push(p.file.name); continue; }
    const canvases = strip ? cellsIn(p.img, w, h).map((c) => c.canvas).filter((c) => !isEmptyCell(c)) : [cut(p.img, 0, 0, p.img.naturalWidth, p.img.naturalHeight)];
    const key = `${action}/${p.dir}`;
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push({ number: p.number ?? 0, name: p.file.name, canvases });
  }
  const cells = new Map();
  let more = false;
  for (const [key, list] of rows) {
    const [action, dir] = key.split("/");
    const frames = set.actions.find((a) => a.id === action).frames;
    const all = list.sort((a, b) => a.number - b.number || a.name.localeCompare(b.name)).flatMap((x) => x.canvases);
    if (!all.length) continue;
    more ||= all.length > frames;
    spread(all, frames).forEach((c, i) => cells.set(slotKey(action, dir, i), c));
  }
  return { cells, unknown, more };
}

// A sheet's cells, left to right, top to bottom.
export function cellsIn(img, w, h) {
  const out = [];
  for (let row = 0; (row + 1) * h <= img.naturalHeight; row++) for (let col = 0; (col + 1) * w <= img.naturalWidth; col++) out.push({ col, row, canvas: cut(img, col * w, row * h, w, h) });
  return out;
}

// ---- Sheets with a row for each direction -----------------------------------------------------------------

export const ROW_ORDERS = [
  ["Down", "Left", "Right", "Up"], ["Down", "Right", "Up", "Left"], ["Down", "Up", "Left", "Right"], ["Down", "Up", "Right", "Left"],
  ["Down", "Left", "Up", "Right"], ["Up", "Left", "Down", "Right"], ["Up", "Right", "Down", "Left"], ["Down", "Right", "Left", "Up"],
];

// Slot → cell for such a sheet. 3 columns: step, stand, step; 4: the walk, standing still on its first; more: standing, then the walk.
export function byRows(set, order, cols, rows, only = null) {
  const map = {};
  order.slice(0, rows).forEach((dir, row) => {
    for (const a of set.actions.filter((x) => (only ? x.id === only : !isOwnAction(x)))) {
      const all = Array.from({ length: cols }, (_, c) => c);
      const from = only ? all : a.frames === 1 ? [cols === 3 ? 1 : 0] : cols > a.frames ? all.slice(1) : all;
      spread(from, a.frames).forEach((col, i) => (map[slotKey(a.id, dir, i)] = [col, row]));
    }
  });
  return map;
}

// The sheet is one action in one direction: its cells in reading order.
export function inOrder(set, action, dir, cells) {
  const map = {};
  if (cells.length) spread(cells, set.actions.find((a) => a.id === action).frames).forEach((c, i) => (map[slotKey(action, dir, i)] = c));
  return map;
}

// ---- Characters Unity already has ----------------------------------------------------------------------------

// The looks made by hand in Unity (unity-looks.json) that no character has yet.
export const looksToBringIn = (data) => {
  const taken = new Set(data.project.characters.map((c) => c.topdown?.library).filter(Boolean));
  return (data.unityLooks?.looks ?? []).filter((l) => !taken.has(l.library));
};

// Its pictures are uploaded, and Unity keeps using its sprite library (`library`).
export async function bringIn(data, c, found) {
  const look = { set: found.set, library: found.library, frames: {} };
  const cells = new Map();
  for (const [action, dirs] of Object.entries(found.frames)) for (const [dir, row] of Object.entries(dirs)) {
    for (const [i, n] of row.entries()) {
      if (n == null) continue;
      const img = await loadImage(found.pictures[n]);
      cells.set(slotKey(action, dir, i), cut(img, 0, 0, img.naturalWidth, img.naturalHeight));
    }
  }
  await fillSlots(data, c.id, look, cells);
  ownSets(data.project);
  c.topdown = look;
}

// ---- On a stage ---------------------------------------------------------------------------------------------

const UNIT = 1 / 16;   // a pixel of GP's own people, in the stage's units

const lowest = (img) => {
  const w = img.naturalWidth, ht = img.naturalHeight;
  const d = cut(img, 0, 0, w, ht).getContext("2d").getImageData(0, 0, w, ht).data;
  for (let y = ht - 1; y >= 0; y--) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3]) return ht - 1 - y;
  return 0;
};

// One of Unity's looks (unity-looks.json) as a character's.
const asLook = (u) => ({ set: u.set, frames: Object.fromEntries(Object.entries(u.frames).map(([a, dirs]) => [a, Object.fromEntries(Object.entries(dirs).map(([d, row]) => [d, row.map((n) => u.pictures[n] ?? null)]))])) });

// The look behind one of Unity's sprite libraries: the tool's own when a character has it, else Unity's; null: neither.
export function lookOfLibrary(data, library) {
  if (!library) return null;
  const c = data.project.characters.find((x) => hasPictures(x.topdown) && (x.topdown.library === library || library.endsWith(`/topdown/${x.id}/${x.id}SpriteLibrary.spriteLib`)));
  if (c) return c.topdown;
  const u = data.unityLooks?.looks?.find((x) => x.library === library);
  return u ? asLook(u) : null;
}

// Someone to draw on a stage: { imageAt, set, box() } where box is the place of their picture from their position (null
// until it is loaded). standing: Unity's { library, x, y, w, h }. Pictures of any size stand on the same ground, as
// Unity's import has it (CharacterLooks.PutFeetOnTheGround).
export function personOf(data, look, standing, foot) {
  if (!look) return null;
  const set = setOf(data.project, look);
  const imageAt = imagesOf(data, () => look, () => set);
  const still = set.actions.find((a) => a.frames === 1)?.id ?? set.actions[0].id;
  const own = data.unityLooks?.looks?.find((x) => x.library === standing?.library);
  const theirs = own ? asLook(own) : null;
  const model = own ? imagesOf(data, () => theirs, () => set) : null;
  let box = null;
  return { set, imageAt, has: (id) => hasAction(look, id), still, moving: set.actions.find((a) => a.id === "Walk")?.id ?? set.actions.find((a) => a.frames > 1)?.id ?? still, box() {
    if (box) return box;
    const img = imageAt(still, "Down", 0), as = model ? model(still, "Down", 0) : img;
    if (!img || !as) return null;
    const isKnown = standing?.h > 0 && (own || standing.library);
    const unit = isKnown ? standing.h / as.naturalHeight : UNIT;
    const ground = isKnown ? standing.y + lowest(as) * unit : foot[1];
    const w = img.naturalWidth * unit;
    return (box = { x: (isKnown ? standing.x + standing.w / 2 : 0) - w / 2, y: ground - lowest(img) * unit, w, h: img.naturalHeight * unit });
  } };
}

// Who the player is: the look Unity's Player prefab has. null: not known.
export const playerLook = (data) => lookOfLibrary(data, data.unityLooks?.player?.library) ?? (() => {
  const u = data.unityLooks?.looks?.find((x) => x.player);
  return u ? lookOfLibrary(data, u.library) : null;
})();

// The look of someone on a stage, by the marker signals name ("Player" too); null: not known here.
export function lookOfMarker(data, id) {
  if (id === "Player") return playerLook(data);
  for (const s of data.project.stages ?? []) {
    const who = s.map?.things?.[id]?.character;
    if (who) { const look = data.project.characters.find((c) => c.id === who)?.topdown; return hasPictures(look) ? look : null; }
  }
  for (const people of Object.values(data.unityLooks?.people ?? {})) if (people[id]) return lookOfLibrary(data, people[id].library);
  return null;
}
