// Pictures and sounds: files under media/ in the game's Drive folder (media/portraits/<Character>/, media/item-icons/,
// media/covers/, media/backgrounds/, media/chat-icons/, media/sounds/). project.json names them by path ("media/covers/Bedroom.png").
// Unity's sync downloads them and assigns them (see FORMAT.md, Media).
import * as drive from "./drive.js";
import { getCached, putCached } from "./store.js";
import { token } from "./google.js";

const urls = new Map();   // path → object URL (this session)

// path → Drive file, for the whole media tree. Built once per opened project, kept up to date by uploads.
export async function mediaIndex(data) {
  if (data.media) return data.media;
  if (data.sample) {
    const index = await (await fetch("sample/index.json")).json();
    data.media = new Map((index.media ?? []).map((path) => [path, { id: path, name: path.split("/").pop() }]));
    return data.media;
  }
  const map = new Map();
  const folders = new Map();
  const walk = async (folderId, path) => {
    folders.set(path, folderId);
    for (const f of await drive.children(folderId)) {
      if (f.mimeType === drive.FOLDER) await walk(f.id, `${path}/${f.name}`);
      else map.set(`${path}/${f.name}`, f);
    }
  };
  const top = await drive.children(data.folder.id);
  const media = top.find((f) => f.name === "media" && f.mimeType === drive.FOLDER);
  if (media) await walk(media.id, "media");
  data.media = map;
  data.mediaFolders = folders;
  return map;
}

// An object URL for a media path (cached in the browser by file id + checksum), or null when there is no such file.
export async function mediaUrl(data, path) {
  if (!path) return null;
  if (urls.has(path)) return urls.get(path);
  const index = await mediaIndex(data);
  const file = index.get(path);
  if (!file) return null;
  if (data.sample) return "sample/" + path;
  const key = `media:${file.id}`;
  let cached = await getCached(key).catch(() => null);
  if (!cached || cached.md5 !== file.md5Checksum) {
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`, { headers: { Authorization: `Bearer ${await token()}` } });
    if (!r.ok) throw new Error(`Couldn't load ${path}: ${r.status}`);
    cached = { md5: file.md5Checksum, blob: await r.blob() };
    putCached(key, cached).catch(() => {});
  }
  const url = URL.createObjectURL(cached.blob);
  urls.set(path, url);
  return url;
}

const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", wav: "audio/wav", ogg: "audio/ogg", mp3: "audio/mpeg" };
export const mimeOf = (name) => MIME[name.split(".").pop().toLowerCase()] ?? "application/octet-stream";

async function folderFor(data, path) {
  await mediaIndex(data);
  if (data.mediaFolders.has(path)) return data.mediaFolders.get(path);
  const slash = path.lastIndexOf("/");
  const parent = slash < 0 ? data.folder.id : await folderFor(data, path.slice(0, slash));
  const created = await drive.createFolder(path.slice(slash + 1), parent);
  data.mediaFolders.set(path, created.id);
  return created.id;
}

// Uploads a file into a media folder ("media/portraits/Mia"); a name already taken gets a number. Returns its path.
export async function uploadMedia(data, folder, file, name = file.name) {
  const index = await mediaIndex(data);
  const dot = name.lastIndexOf(".");
  const stem = (dot > 0 ? name.slice(0, dot) : name).replace(/[^\w\-.]+/g, "_");
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : "";
  let path = `${folder}/${stem}${ext}`;
  for (let n = 2; index.has(path); n++) path = `${folder}/${stem}_${n}${ext}`;
  if (data.sample) {
    index.set(path, { id: path, name: path.split("/").pop() });
    urls.set(path, URL.createObjectURL(file));
    return path;
  }
  const meta = await drive.createFile(path.split("/").pop(), await folderFor(data, folder), file, mimeOf(name));
  index.set(path, meta);
  urls.set(path, URL.createObjectURL(file));
  return path;
}

// ---- Pictures and sounds from a Unity export ----------------------------------------------------

// Uploads the export's media files Drive doesn't have yet and fills in the pictures project.json doesn't name yet.
// files: the FileList of the StoryWriterExport folder.
export async function importMedia(data, fileList, onProgress) {
  const files = [...fileList];
  const rel = (f) => f.webkitRelativePath.split("/").slice(1).join("/");
  const projectFile = files.find((f) => rel(f) === "project.json");
  if (!projectFile) throw new Error("That folder has no project.json: choose the StoryWriterExport folder.");
  const exported = JSON.parse(await projectFile.text());
  if (!exported.media) throw new Error("This export has no pictures: export again with the current Unity tools.");

  const index = await mediaIndex(data);
  const uploads = files.filter((f) => rel(f).startsWith("media/") && !index.has(rel(f)));
  let done = 0;
  await drive.pool(uploads, 3, async (f) => {
    const path = rel(f);
    const slash = path.lastIndexOf("/");
    const meta = data.sample ? { id: path } : await drive.createFile(f.name, await folderFor(data, path.slice(0, slash)), f, mimeOf(f.name));
    index.set(path, meta);
    onProgress?.(++done, uploads.length);
  });

  // fill in what the project doesn't name yet (never overwrites a picture chosen in the tool)
  const p = data.project;
  const first = !p.media;
  const fill = (target, source, keys) => {
    for (const key of keys) if (source[key] != null && (first || target[key] == null)) target[key] = source[key];
  };
  for (const c of p.characters) {
    const e = exported.characters?.find((x) => x.id === c.id);
    if (!e) continue;
    fill(c, e, ["eyesOpen", "eyesClosed", "mouth", "chatIcon"]);
    for (const x of c.expressions ?? []) {
      const ex = e.expressions?.find((y) => y.id === x.id);
      if (ex) fill(x, ex, ["portrait", "eyesOpen", "eyesClosed", "mouth"]);
    }
  }
  for (const i of p.items) {
    const e = exported.items?.find((x) => x.id === i.id);
    if (e) fill(i, e, ["icon"]);
  }
  for (const s of p.storyScenes) {
    const e = exported.storyScenes?.find((x) => x.id === s.id);
    if (e) fill(s, e, ["cover"]);
  }
  for (const l of p.locations ?? []) {
    const e = exported.locations?.find((x) => x.id === l.id);
    if (e) fill(l, e, ["picture"]);
    // the room's clickable things come over once, as Unity has them
    if (e?.hotspots && l.hotspots == null) l.hotspots = e.hotspots;
  }
  p.media = true;
  return uploads.length;
}

// The sound file for a sound name (media/sounds/<name>.<ext>), or null.
export async function soundPath(data, name) {
  const index = await mediaIndex(data);
  for (const path of index.keys()) {
    if (!path.startsWith("media/sounds/")) continue;
    const file = path.split("/").pop();
    if (file.slice(0, file.lastIndexOf(".")) === name) return path;
  }
  return null;
}
