// Pictures from Unity's sync, for a topdown game: its stages (unity-maps.json, shown behind the things on the Stages page
// and in the player) and the characters it already has (unity-looks.json). FORMAT.md. Kept apart from the report, since
// they are big and change seldom. The tool makes the files, Unity fills them in.
import * as drive from "./drive.js";
import { getCached, putCached } from "./store.js";
import { isTopdown } from "./project.js";

const FILES = [
  { name: "unity-maps.json", file: "unityMaps", into: "maps" },
  { name: "unity-looks.json", file: "unityLooks", into: "unityLooks" },
];

// { x, y, w, h, image, things: { <id>: { x, y, w, h, image } } } in the stage's units (y up), or null. A thing's x and y
// are its lower left corner, from its marker.
export const mapOf = (data, stageId) => data.maps?.stages?.[stageId] ?? null;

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
