// Pictures of a topdown game's stages (unity-maps.json, FORMAT.md): made by Unity's sync, shown behind the things on the
// Stages page and in the player. Kept apart from the report, since they are big and change seldom. The tool makes the file.
import * as drive from "./drive.js";
import { getCached, putCached } from "./store.js";
import { isTopdown } from "./project.js";

export const MAPS_FILE = "unity-maps.json";

// { x, y, w, h, image, things: { <id>: { x, y, w, h, image } } } in the stage's units (y up), or null. A thing's x and y
// are its lower left corner, from its marker.
export const mapOf = (data, stageId) => data.maps?.stages?.[stageId] ?? null;

export async function loadMaps(data) {
  if (!isTopdown(data.project)) return;
  if (data.sample) {
    try { const r = await fetch(`${data.folder.id}/${MAPS_FILE}`); data.maps = r.ok ? await r.json() : null; } catch { data.maps = null; }
    return;
  }
  const file = data.files.unityMaps;
  if (data.offline) {
    data.maps = file ? (await getCached(file.id))?.data ?? null : null;
    return;
  }
  if (!file) {
    // made once per game; Unity fills it in on its next sync
    data.files.unityMaps = await drive.createFile(MAPS_FILE, data.folder.id, "{}\n");
    return;
  }
  const cached = await getCached(file.id).catch(() => null);
  if (cached?.md5 === file.md5Checksum) { data.maps = cached.data; return; }
  data.maps = await drive.readJson(file.id);
  await putCached(file.id, { md5: file.md5Checksum, data: data.maps }).catch(() => {});
}

// Unity sent new pictures since: loads them. True when it did.
export async function refreshMaps(data) {
  if (!isTopdown(data.project) || !data.files?.unityMaps || data.offline) return false;
  const meta = await drive.meta(data.files.unityMaps.id);
  if (meta.md5Checksum === data.files.unityMaps.md5Checksum) return false;
  data.files.unityMaps = meta;
  await loadMaps(data);
  return true;
}
