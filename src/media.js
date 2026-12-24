// Pictures and sounds: files under media/ in the game's Drive folder (media/portraits/<Character>/, media/item-icons/,
// media/covers/, media/backgrounds/, media/chat-icons/, media/sounds/). project.json names them by path ("media/covers/Bedroom.png").
// Unity's sync downloads them and assigns them (see FORMAT.md, Media).
import * as drive from "./drive.js";
import { getCached, putCached, deleteCached } from "./store.js";
import { isSignedIn } from "./google.js";

const urlsOf = (data) => (data.mediaUrls ??= new Map());   // path → object URL (this session)

// path → Drive file, for the whole media tree. Built once per opened project (shared by everyone who asks meanwhile),
// kept up to date by uploads.
export async function mediaIndex(data) {
  if (data.media) return data.media;
  return (data.mediaLoading ??= readIndex(data).finally(() => (data.mediaLoading = null)));
}
async function readIndex(data) {
  if (data.sample) {
    const index = await (await fetch(`${data.folder.id}/index.json`)).json();
    data.media = new Map((index.media ?? []).map((path) => [path, { id: path, name: path.split("/").pop() }]));
    return data.media;
  }
  const map = new Map();
  const folders = new Map();
  // ids: every folder found at this path. Drive allows several folders of one name, and an earlier upload made some
  // (folders created at once by parallel uploads): they are merged into the oldest, and copies of a file are trashed.
  const walk = async (ids, path) => {
    const [keep, ...extra] = ids;
    for (const dup of extra) {
      for (const f of await drive.children(dup.id)) await drive.move(f.id, dup.id, keep.id);
      await drive.trash(dup.id);
    }
    folders.set(path, keep.id);
    const subfolders = new Map();
    for (const f of await drive.children(keep.id)) {
      const p = `${path}/${f.name}`;
      if (f.mimeType === drive.FOLDER) {
        if (!subfolders.has(p)) subfolders.set(p, []);
        subfolders.get(p).push(f);
      } else if (map.has(p) && map.get(p).md5Checksum === f.md5Checksum) await drive.trash(f.id);
      else if (!map.has(p)) map.set(p, f);
    }
    await drive.pool([...subfolders], 6, ([p, list]) => walk(oldestFirst(list), p));
  };
  const top = await drive.children(data.folder.id);
  const media = top.filter((f) => f.name === "media" && f.mimeType === drive.FOLDER);
  if (media.length) await walk(oldestFirst(media), "media");
  data.media = map;
  data.mediaFolders = folders;
  saveIndex(data, map).catch(() => {});
  return map;
}

// The list as this computer last saw it, for showing pictures at once; Drive's is read behind it. A path it doesn't have
// is looked up in Drive's (find).
async function savedIndex(data) {
  if (data.media || data.sample) return mediaIndex(data);
  data.mediaSaved ??= getCached("media-index:" + data.folder.id).catch(() => null).then((list) => (list ? new Map(list) : null));
  const saved = await data.mediaSaved;
  if (!saved) return mediaIndex(data);
  if (isSignedIn()) mediaIndex(data).catch(() => {});
  return data.media ?? saved;
}
async function find(data, get) {
  const index = await savedIndex(data);
  const found = get(index) ?? null;
  // not signed in: never ask for it just to look for a picture
  return found || index === data.media || !isSignedIn() ? found : get(await mediaIndex(data)) ?? null;
}

// Drive's list is in: remembers it, forgets the copies of files that are gone, and lets a changed picture load again.
async function saveIndex(data, map) {
  const key = "media-index:" + data.folder.id;
  const before = new Map((await getCached(key).catch(() => null)) ?? []);
  await putCached(key, [...map].map(([path, f]) => [path, { id: f.id, name: f.name, md5Checksum: f.md5Checksum }]));
  const ids = new Set([...map.values()].map((f) => f.id));
  for (const [path, f] of before) {
    if (map.get(path)?.md5Checksum !== f.md5Checksum) urlsOf(data).delete(path);
    if (!ids.has(f.id)) await deleteCached(`media:${f.id}`);
  }
}

// The same at once, when it was loaded before; else undefined.
export const mediaUrlNow = (data, path) => urlsOf(data).get(path);

const downloads = new Map();   // file id → the download running now
// A media file's content: the copy on this computer while its checksum still fits, else from Drive.
async function contentOf(file, path) {
  const key = `media:${file.id}`;
  const cached = await getCached(key).catch(() => null);
  if (cached?.md5 === file.md5Checksum) return cached.blob;
  if (!downloads.has(key)) {
    downloads.set(key, drive.readBlob(file.id).then((blob) => {
      putCached(key, { md5: file.md5Checksum, blob }).catch(() => {});
      return blob;
    }).catch((e) => { throw new Error(`Couldn't load ${path}: ${e.message}`); }).finally(() => downloads.delete(key)));
  }
  return downloads.get(key);
}

// An object URL for a media path (its content kept on this computer), or null when there is no such file.
export async function mediaUrl(data, path) {
  if (!path) return null;
  const urls = urlsOf(data);
  if (urls.has(path)) return urls.get(path);
  const file = await find(data, (index) => index.get(path));
  if (!file) return null;
  if (data.sample) { urls.set(path, `${data.folder.id}/${path}`); return urls.get(path); }
  const blob = await contentOf(file, path);
  if (!urls.has(path)) urls.set(path, URL.createObjectURL(blob));
  return urls.get(path);
}

// Copies every picture of the game to this computer, in the background after it opens, so they show at once from then
// on. Sounds are many times bigger: each is kept once it has been played.
export async function keepPictures(data) {
  if (data.sample || !isSignedIn() || !navigator.onLine || navigator.connection?.saveData) return;
  const index = await mediaIndex(data);
  navigator.storage?.persist?.().catch(() => {});   // asks the browser not to clear them when space runs low
  const pictures = [...index].filter(([path]) => mimeOf(path).startsWith("image/"));
  await drive.pool(pictures, 4, async ([path, file]) => { if (isSignedIn()) await contentOf(file, path).catch(() => {}); });
}

// Forgets the copies kept on this computer.
export async function dropMedia(folderId) {
  const list = (await getCached("media-index:" + folderId).catch(() => null)) ?? [];
  await Promise.all([deleteCached("media-index:" + folderId), ...list.map(([, f]) => deleteCached(`media:${f.id}`))]);
}

const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", wav: "audio/wav", ogg: "audio/ogg", mp3: "audio/mpeg" };
export const mimeOf = (name) => MIME[name.split(".").pop().toLowerCase()] ?? "application/octet-stream";

const oldestFirst = (list) => [...list].sort((a, b) => (a.createdTime ?? "").localeCompare(b.createdTime ?? ""));

// The Drive folder for a media path, made when missing. Uploads run in parallel, so a folder being made is shared
// (as a promise) by every upload that needs it; otherwise each would make its own.
async function folderFor(data, path) {
  await mediaIndex(data);
  if (data.mediaFolders.has(path)) return data.mediaFolders.get(path);
  const pending = (data.mediaFoldersPending ??= new Map());
  if (!pending.has(path)) {
    pending.set(path, (async () => {
      const slash = path.lastIndexOf("/");
      const parent = slash < 0 ? data.folder.id : await folderFor(data, path.slice(0, slash));
      const created = await drive.createFolder(path.slice(slash + 1), parent);
      data.mediaFolders.set(path, created.id);
      return created.id;
    })().finally(() => pending.delete(path)));
  }
  return pending.get(path);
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
    urlsOf(data).set(path, URL.createObjectURL(file));
    return path;
  }
  const meta = await drive.createFile(path.split("/").pop(), await folderFor(data, folder), file, mimeOf(name));
  index.set(path, meta);
  urlsOf(data).set(path, URL.createObjectURL(file));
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
  if (exported.cutIns) {
    await adoptCutIns(data);
    p.sprites ??= [];
    for (const [name, path] of Object.entries(exported.cutIns)) {
      if (first || p.cutIns[name] == null) p.cutIns[name] = path;
      if (!p.sprites.includes(name)) p.sprites.push(name);
    }
    p.sprites.sort((a, b) => a.localeCompare(b));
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
export const soundPath = (data, name) => namedPath(data, "media/sounds/", name);

// A cut-in picture ([$show:name] and Sprite arguments): project.json's cutIns names it; a game brought in before cutIns
// existed has the file Unity's Export Project copied, media/cut-ins/<name>.<ext>.
export const cutInPath = async (data, name) => data.project.cutIns?.[name] ?? namedPath(data, "media/cut-ins/", name);

// Makes project.json's cutIns (name → picture) from the copied files, the first time a cut-in is changed in the tool.
export async function adoptCutIns(data) {
  const p = data.project;
  if (p.cutIns) return p.cutIns;
  const map = {};
  for (const name of p.sprites ?? []) {
    const path = await namedPath(data, "media/cut-ins/", name);
    if (path) map[name] = path;
  }
  return (p.cutIns = map);
}

const namedPath = (data, folder, name) => find(data, (index) => {
  for (const path of index.keys()) {
    if (!path.startsWith(folder)) continue;
    const file = path.split("/").pop();
    if (file.slice(0, file.lastIndexOf(".")) === name) return path;
  }
  return null;
});
