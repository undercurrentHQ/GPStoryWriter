// Pictures from Unity's sync, for a topdown game: its stages (unity-maps.json, shown behind the things on the Stages page
// and in the player) and the characters it already has (unity-looks.json). FORMAT.md. Kept apart from the report, since
// they are big and change seldom. The tool makes the files, Unity fills them in.
import * as drive from "./drive.js";
import { getCached, putCached } from "./store.js";
import { isTopdown } from "./project.js";
import { placesOf, unityPlacesOf } from "./markers.js";
import { mediaUrl, mediaUrlNow } from "./media.js";

const FILES = [
  { name: "unity-maps.json", file: "unityMaps", into: "maps" },
  { name: "unity-looks.json", file: "unityLooks", into: "unityLooks" },
];

export const PERSON_BOX = [-0.89, -0.8, 1.81, 1.05];   // what is solid of GP's NPC
export const THING_BOX = [-1, -1, 2, 2];
const BLANK = { x: -20, y: -11.25, w: 40, h: 22.5 };    // what the camera shows, before there is anything

const stageOf = (data, id) => (data.project.stages ?? []).find((s) => s.id === id);
export const unityMapOf = (data, stageId) => data.maps?.stages?.[stageId] ?? null;

// Whether walls can be changed here: Unity said which are the stage's own, or there is no such stage in Unity yet. (The
// tool's list replaces Unity's, so it must start from them.)
export const canChangeWalls = (data, stageId) => {
  const u = unityMapOf(data, stageId), s = stageOf(data, stageId);
  return u ? !!u.fixed : !s?.prefab && !unityPlacesOf(data, s ?? { id: stageId }).length;
};

// What a thing's solid part is, or where it is used or walked into, from its place. null: only Unity knows.
export function boxOf(data, stage, q) {
  if (!["Object", "Door", "Area"].includes(q.kind)) return null;
  const e = stage.map?.things?.[q.id];
  return e?.box ?? unityMapOf(data, stage.id)?.boxes?.[q.id] ?? (e?.kind ? (e.character ? PERSON_BOX : THING_BOX) : null);
}
export function isThrough(data, stage, q) {
  if (q.kind !== "Object") return true;
  const e = stage.map?.things?.[q.id];
  return e?.through ?? (e?.kind ? false : !!unityMapOf(data, stage.id)?.zones?.[q.id]);
}

const sameBox = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.02);

// A stage's map as it is now: Unity's last report with what the tool has changed since. In the stage's units, y up:
// { x, y, w, h, image | path (its picture; neither: none yet), things: { <id>: { x, y, w, h, image | path } }, walls, solids,
// zones, doors, camera: [box] | null, follows: whether the camera's limits are known }, or null: nothing is known.
// A thing's x and y are its lower left corner, from its marker.
export function mapOf(data, stageId) {
  const u = unityMapOf(data, stageId), stage = stageOf(data, stageId), m = stage?.map;
  if (!m && !u?.made) return u;
  const places = placesOf(data, stage ?? { id: stageId });
  const pic = m?.picture?.path ? m.picture : null;
  // Unity's picture shows the ground as it was then
  const isShown = u?.image && (u.ground ?? null) === (pic?.path ?? null) && (!pic || !u.groundAt || sameBox(u.groundAt, [pic.x, pic.y, pic.w, pic.h]));
  const map = { ...(u ?? {}), things: {}, solids: {}, zones: {}, doors: { ...(u?.doors ?? {}) }, walls: [...(m?.walls ?? u?.walls ?? []), ...(u?.fixed ?? [])],
    camera: m?.camera ? m.camera.area ?? null : u?.camera ?? null, follows: !!(m?.camera || u?.fixed) };
  if (!isShown) {
    delete map.image;
    if (pic) Object.assign(map, { x: pic.x, y: pic.y, w: pic.w, h: pic.h, path: pic.path });
    else if (!u || u.ground) Object.assign(map, frameAround([...places.map((q) => [q.x - 1, q.y - 1, 2, 2]), ...(m?.walls ?? [])]));
    else map.image = u.image;
  }
  for (const q of places) {
    const e = m?.things?.[q.id];
    if (e?.picture?.path) map.things[q.id] = { x: -e.picture.w / 2, y: -e.picture.h / 2, w: e.picture.w, h: e.picture.h, path: e.picture.path };
    else if (u?.things?.[q.id] && !e?.character) map.things[q.id] = u.things[q.id];
    const isChanged = e?.box || e?.through != null || e?.kind;
    if (isChanged) { const b = boxOf(data, stage, q); if (b) map[isThrough(data, stage, q) ? "zones" : "solids"][q.id] = [b]; }
    else for (const k of ["solids", "zones"]) if (u?.[k]?.[q.id]) map[k][q.id] = u[k][q.id];
    if (q.kind === "Door" && (e?.enter || e?.kind)) map.doors[q.id] = e.enter ?? "Up";
  }
  return map;
}

function frameAround(boxes) {
  const x0 = Math.min(BLANK.x, ...boxes.map((b) => b[0])), y0 = Math.min(BLANK.y, ...boxes.map((b) => b[1]));
  const x1 = Math.max(BLANK.x + BLANK.w, ...boxes.map((b) => b[0] + b[2])), y1 = Math.max(BLANK.y + BLANK.h, ...boxes.map((b) => b[1] + b[3]));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
export const frameOf = (data, stage) => mapOf(data, stage.id) ?? frameAround(placesOf(data, stage).map((q) => [q.x - 1, q.y - 1, 2, 2]));

// Puts a picture ({ image } or { path }) into an element, now or once it is loaded.
export function showPicture(data, el, pic, attr = "src") {
  const now = pic.image ?? mediaUrlNow(data, pic.path);
  if (now) el.setAttribute(attr, now);
  else mediaUrl(data, pic.path).then((url) => url && el.setAttribute(attr, url)).catch(() => {});
  return el;
}

async function load(data, { name, file: key, into }) {
  if (data.sample) {
    try { const r = await fetch(`${data.folder.id}/${name}`); data[into] = r.ok ? await r.json() : null; } catch { data[into] = null; }
    return;
  }
  const file = data.files[key];
  if (data.offline) {
    data[into] = file ? (await getCached(file.id))?.data ?? null : null;
    return;
  }
  if (!file) {
    // made once per game; Unity fills it in on its next sync
    data.files[key] = await drive.createFile(name, data.folder.id, "{}\n");
    return;
  }
  const cached = await getCached(file.id).catch(() => null);
  if (cached?.md5 === file.md5Checksum) { data[into] = cached.data; return; }
  data[into] = await drive.readJson(file.id);
  await putCached(file.id, { md5: file.md5Checksum, data: data[into] }).catch(() => {});
}

export async function loadMaps(data) {
  if (isTopdown(data.project)) await Promise.all(FILES.map((f) => load(data, f)));
}

// Unity sent new pictures since: loads them. True when it did.
export async function refreshMaps(data) {
  if (!isTopdown(data.project) || data.offline) return false;
  let changed = false;
  for (const f of FILES) {
    if (!data.files?.[f.file]) continue;
    const meta = await drive.meta(data.files[f.file].id);
    if (meta.md5Checksum === data.files[f.file].md5Checksum) continue;
    data.files[f.file] = meta;
    await load(data, f);
    changed = true;
  }
  return changed;
}
