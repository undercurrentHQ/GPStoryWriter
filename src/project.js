// Loading a game's project folder from Drive (with the local cache), and importing a Unity export into a new one.
import * as drive from "./drive.js";
import { getCached, putCached, deleteCached } from "./store.js";
import { dropMedia } from "./media.js";
import { GP_SIGNALS, GP_TOPDOWN_SIGNALS, GP_INLINE_COMMANDS, GP_SOURCES } from "./gp-commands.js";
import { GP_UI_TEXT } from "./gp-ui-text.js";
import { sourceHash } from "./hash.js";
import { findPlanning, normalPlanning } from "./planning.js";
import { GAME_FILE, readGameFile } from "./game-lists.js";

export const FORMAT = 1;

// ---- Load -----------------------------------------------------------------------------------

// Returns { folder, project, uiText, planning, conversations: [{ file, data }], offline }.
export async function loadProject(folderId, onProgress, { cacheOnly = false } = {}) {
  if (isSample(folderId)) return loadSample(folderId);
  let index;
  let offline = false;
  try {
    if (cacheOnly || !navigator.onLine) throw new TypeError("Offline");
    index = await listProjectFiles(folderId);
    await putCached("index:" + folderId, index);
  } catch (e) {
    index = await getCached("index:" + folderId);
    if (!index) throw e instanceof TypeError ? new Error("This game hasn't been opened on this computer yet, so there's no copy to open offline.") : e;
    offline = true;
  }

  const read = async (file) => {
    const cached = await getCached(file.id);
    if (cached && (offline || cached.md5 === file.md5Checksum)) return cached.data;
    const data = await drive.readJson(file.id);
    await putCached(file.id, { md5: file.md5Checksum, data });
    return data;
  };

  const project = await read(index.project);
  if (project.format > FORMAT) throw new Error(`This project is format ${project.format}; this Story Writer reads up to ${FORMAT}. Reload the page to update it.`);
  const uiText = index.uiText ? await read(index.uiText) : { strings: {} };
  const planning = index.planning ? await read(index.planning) : null;
  const unityGame = await readGameFile(index.unityGame, offline);
  const conversations = await drive.pool(index.conversations, 6, async (file) => ({ file, data: await read(file) }), onProgress);

  const files = { project: index.project, uiText: index.uiText, planning: index.planning ?? null, unityReport: index.unityReport ?? null, unityMaps: index.unityMaps ?? null, unityLooks: index.unityLooks ?? null, unityGame: index.unityGame ?? null, conversationsFolder: index.conversationsFolder };
  return { folder: index.folder, files, project, uiText, planning, unityGame, conversations, offline };
}

// A made-up game shipped with the app (sample/), to try the Story Writer without signing in.
export const SAMPLE = "sample", SAMPLE_TOPDOWN = "sample-topdown";
export const isSample = (id) => id === SAMPLE || id === SAMPLE_TOPDOWN;

async function loadSample(id) {
  const get = async (path) => {
    const r = await fetch(`${id}/${path}`);
    if (!r.ok) throw new Error(`${id}/${path}: ${r.status}`);
    return r.json();
  };
  const index = await get("index.json");
  const project = await get("project.json");
  const conversations = await Promise.all(index.conversations.map(async (name) => ({ file: { id: name, name }, data: await get("conversations/" + name) })));
  const unityGame = index.unityGame ? await get(GAME_FILE) : null;
  return { folder: { id, name: project.game + " (sample)" }, files: {}, unityGame, project, uiText: await get("ui-text.json"), conversations, offline: false, sample: true };
}

async function listProjectFiles(folderId) {
  const folder = await drive.meta(folderId);
  const top = await drive.children(folderId);
  const find = (name) => top.find((f) => f.name === name && f.mimeType !== drive.FOLDER);
  const project = find("project.json");
  if (!project) throw new Error("This folder has no project.json.");
  const convFolder = top.find((f) => f.name === "conversations" && f.mimeType === drive.FOLDER);
  const [inFolder, { file: planning }] = await Promise.all([convFolder ? drive.children(convFolder.id) : [], findPlanning(folderId, top)]);
  const conversations = inFolder.filter((f) => f.name.endsWith(".json"));
  conversations.sort((a, b) => fileOrder(a.name) - fileOrder(b.name));
  return { folder, project, uiText: find("ui-text.json") ?? null, planning, unityReport: find("unity-report.json") ?? null, unityMaps: find("unity-maps.json") ?? null, unityLooks: find("unity-looks.json") ?? null, unityGame: find(GAME_FILE) ?? null, conversations, conversationsFolder: convFolder ?? null };
}

const fileOrder = (name) => {
  const [scene, id] = name.replace(".json", "").split("_").map(Number);
  return scene * 100000 + id;
};

// ---- Import ---------------------------------------------------------------------------------

// files: a FileList from <input webkitdirectory> pointing at Unity's StoryWriterExport folder.
export async function readExportFolder(fileList) {
  const files = [...fileList];
  const byPath = (suffix) => files.find((f) => f.webkitRelativePath.split("/").slice(1).join("/") === suffix);
  const projectFile = byPath("project.json");
  if (!projectFile) throw new Error("That folder has no project.json. Pick the StoryWriterExport folder in your Unity project.");
  const project = JSON.parse(await projectFile.text());
  if (project.format > FORMAT) throw new Error(`The export is format ${project.format}; this Story Writer reads up to ${FORMAT}.`);
  const uiTextFile = byPath("ui-text.json");
  const conversations = files.filter((f) => /^[^/]+\/conversations\/[^/]+\.json$/.test(f.webkitRelativePath));
  return { project, uiTextFile, projectFile, conversations };
}

export async function importExport(exported, onProgress) {
  const root = await drive.rootFolder();
  const folder = await drive.createFolder(exported.project.game || "Untitled game", root.id, { gpsw: "project", type: typeOf(exported.project) });
  const convFolder = await drive.createFolder("conversations", folder.id);

  const uploads = [
    { name: "project.json", parent: folder.id, file: exported.projectFile },
    ...(exported.uiTextFile ? [{ name: "ui-text.json", parent: folder.id, file: exported.uiTextFile }] : []),
    ...exported.conversations.map((f) => ({ name: f.name, parent: convFolder.id, file: f })),
  ];
  await drive.pool(uploads, 4, async (u) => drive.createFile(u.name, u.parent, await u.file.text()), onProgress);
  return folder;
}

// ---- New game ------------------------------------------------------------------------------

// Languages offered for a new game (more can be typed in): code, and the name written in that language.
export const LANGUAGES = [
  ["en", "English"], ["zh-Hans", "简体中文"], ["zh-Hant", "繁體中文"], ["ja", "日本語"], ["ko", "한국어"],
  ["fr", "Français"], ["de", "Deutsch"], ["es", "Español"], ["it", "Italiano"], ["pt-BR", "Português (Brasil)"], ["ru", "Русский"],
];

// The files of a game started in the tool: one conversation group, one story scene that opens with one conversation.
/**
 * GP's own UI strings (menus, panels) that a game doesn't have yet, in its languages: { strings, translatedFrom }.
 * game_title is the game's name (other languages left to translate); a source language GP has no text for starts from
 * the English. Translations are stamped against the source text, so editing it marks them "Source changed".
 */
export function gpUiText(game, sourceLocale, localeCodes, existing = {}) {
  const strings = {}, translatedFrom = {};
  for (const [key, all] of Object.entries(GP_UI_TEXT)) {
    if (existing[key]) continue;
    const text = {};
    if (key === "game_title") text[sourceLocale] = game;
    else {
      for (const code of localeCodes) if (all[code]) text[code] = all[code];
      text[sourceLocale] ??= all.en;
    }
    strings[key] = text;
    const from = {};
    for (const code of Object.keys(text)) if (code !== sourceLocale) from[code] = sourceHash(text[sourceLocale]);
    if (Object.keys(from).length) translatedFrom[key] = from;
  }
  return { strings, translatedFrom };
}

export function newProjectFiles(game, sourceLocale, locales, { type = "vn" } = {}) {
  const scene = 1;
  const topdown = type === "topdown";
  const text = (s) => ({ [sourceLocale]: s });
  const project = {
    format: FORMAT, game, sourceLocale, locales,
    scenes: [{ value: scene, name: "Main" }],
    nextLineId: { [scene]: 2 }, nextConversationId: { [scene]: 2 },
    characters: [], flags: [], states: [],
    signals: structuredClone(GP_SIGNALS), inlineCommands: structuredClone(GP_INLINE_COMMANDS),
    storyScenes: [{
      id: "Chapter1", nameKey: { table: "UI_Text", key: "scene_Chapter1" }, firstLocation: "Room1", transitionBridge: false,
      openingTextKey: null, opening: "Opening", freeMoveAfterStart: false, openingMiniGame: null, cover: null,
    }],
    demoEndsBefore: null,
    locations: [{ id: "Room1", is2D: false, neighbors: {}, arrivalRules: [] }],
    items: [], miniGames: [], sounds: [], sprites: [],
    media: true,
  };
  if (topdown) {
    Object.assign(project, {
      signals: structuredClone(GP_TOPDOWN_SIGNALS), storyScenes: [], locations: [],
      stages: [{ id: "Stage1", arrivalRules: [{ when: { match: "All", requirements: [] }, conversation: "Opening", once: true, addToLog: true }], objects: [], map: { things: { Start: { kind: "StartPoint", x: 0, y: 0, faces: "Down" } } } }],
    });
  }
  if (type === "other") {
    Object.assign(project, { type, signals: structuredClone(GP_SIGNALS.filter((s) => s.source !== "LevelManagerCommands")), storyScenes: [], locations: [] });
  }
  const gp = gpUiText(game, sourceLocale, locales.map((l) => l.code));
  const uiText = { format: FORMAT, strings: type !== "vn" ? gp.strings : { ...gp.strings, scene_Chapter1: text("Chapter 1"), location_room1: text("Room 1") }, translatedFrom: gp.translatedFrom };
  const opening = {
    format: FORMAT, scene, id: 1, name: "Opening", startsMiniGame: false,
    body: [{ kind: "line", lineId: 1, speaker: "", text: text("") }],
  };
  return { project, uiText, conversations: [{ name: `${scene}_1.json`, data: opening }] };
}

export async function createProject(files) {
  const json = (d) => JSON.stringify(d, null, 2) + "\n";
  const root = await drive.rootFolder();
  const folder = await drive.createFolder(files.project.game, root.id, { gpsw: "project", type: typeOf(files.project) });
  const convFolder = await drive.createFolder("conversations", folder.id);
  await drive.createFile("project.json", folder.id, json(files.project));
  await drive.createFile("ui-text.json", folder.id, json(files.uiText));
  for (const c of files.conversations) await drive.createFile(c.name, convFolder.id, json(c.data));
  return folder;
}

// A topdown game has stages (walked maps made in Unity) in place of story scenes, locations and mini games.
export const isTopdown = (project) => Array.isArray(project.stages);

// The kinds of game, as labels name them. A project folder keeps its own as the appProperty "type", so the list of games
// can show it without opening each one.
export const TYPES = { vn: "Visual Novel", topdown: "Topdown", other: "Other" };
export const typeOf = (project) => (isTopdown(project) ? "topdown" : project.type === "other" ? "other" : "vn");

// Any other genre (an incremental game, a puzzle…): conversations, characters, items and texts, which the game's own code
// starts and shows; no story scenes, locations, mini games or stages. What project.json has of those is kept.
export const isOther = (project) => typeOf(project) === "other";

const PLACES = ["story", "locations", "minigames"];
export const hasPage = (project, id) => ({ topdown: !PLACES.includes(id), other: ![...PLACES, "stages", "map"].includes(id), vn: !["stages", "map"].includes(id) })[typeOf(project)];

// The type its project.json says now (read only when it changed since this computer read it), kept on the folder.
export async function folderType(folder) {
  const file = (await drive.list(`'${folder.id}' in parents and name = 'project.json'`))[0];
  if (!file) return null;
  const cached = await getCached(file.id).catch(() => null);
  let data = cached?.md5 === file.md5Checksum ? cached.data : null;
  if (!data) {
    data = await drive.readJson(file.id);
    await putCached(file.id, { md5: file.md5Checksum, data }).catch(() => {});
  }
  const type = typeOf(data);
  if (type !== folder.appProperties?.type) drive.setProperties(folder.id, { type }).catch(() => {});
  return type;
}

// Forgets the copy kept on this computer.
export async function dropCached(folderId) {
  await dropMedia(folderId);
  const index = await getCached("index:" + folderId).catch(() => null);
  if (!index) return;
  const files = [index.project, index.uiText, index.planning, index.unityReport, index.unityMaps, index.unityLooks, index.unityGame, ...index.conversations].filter(Boolean);
  await Promise.all([deleteCached("index:" + folderId), ...files.map((f) => deleteCached(f.id))]);
}

// ---- The order of the UI texts ---------------------------------------------------------------

const byName = new Intl.Collator("en", { numeric: true }).compare;     // scene2 before scene10
export const uiTextByName = (uiText) => Object.keys(uiText.strings).sort(byName);

// The writer's own order (uiText.order). A text that isn't in it yet (added elsewhere, or by Unity) goes right after the
// one before it by name; with no order made yet, that is all by name.
export function uiTextOrder(uiText) {
  const own = [...new Set(uiText.order ?? [])].filter((k) => uiText.strings[k]);
  if (!own.length) return uiTextByName(uiText);
  const known = new Set(own);
  let before = null;
  for (const key of uiTextByName(uiText)) {
    if (!known.has(key)) own.splice(before == null ? 0 : own.indexOf(before) + 1, 0, key);
    before = key;
  }
  return own;
}

// Puts a text right below another one, or right above it.
export function placeUiText(uiText, key, other, below = true) {
  const order = uiTextOrder(uiText).filter((k) => k !== key);
  order.splice(order.indexOf(other) + (below ? 1 : 0), 0, key);
  uiText.order = order;
}

// ---- Lookups used by the views --------------------------------------------------------------

export function indexProject(loaded) {
  const data = { ...loaded };
  data.uiText ??= { format: FORMAT, strings: {} };
  data.uiText.strings ??= {};
  data.planning = normalPlanning(data.planning);
  data.text = (key, locale) => {
    const t = data.uiText.strings?.[key];
    return t?.[locale] || t?.[data.project.sourceLocale] || t?.en || null;
  };
  refreshIndex(data);
  return data;
}

// Rebuilds the lookups after the project or the conversation list changed.
export function refreshIndex(data) {
  const { project } = data;
  data.byName = new Map();
  for (const c of data.conversations) data.byName.set(c.data.name, c);
  data.conversations.sort((a, b) => a.data.scene - b.data.scene || a.data.id - b.data.id);
  data.signals = new Map(project.signals.map((s) => [s.name, s]));
  // GP's own signals added since the game's list was made (a Unity export brings only what GP had then)
  const gpSources = new Set(project.signals.map((s) => s.source).filter((s) => GP_SOURCES.includes(s)));
  // every genre has the screen signals; an export from before they had their own catalog calls them LevelManagerCommands
  if (gpSources.size) gpSources.add("ScreenSignalCommands");
  for (const s of isTopdown(project) ? GP_TOPDOWN_SIGNALS : GP_SIGNALS) if (gpSources.has(s.source) && !data.signals.has(s.name)) data.signals.set(s.name, s);
  // and its own stage directions with the kinds of argument they have now: an older export calls them all Text
  if (isTopdown(project)) {
    for (const s of GP_TOPDOWN_SIGNALS) {
      const mine = data.signals.get(s.name);
      if (mine?.source !== "TopdownCommands" || mine.args?.length !== s.args.length) continue;
      data.signals.set(s.name, { ...mine, args: mine.args.map((a, i) => (a.kind === "Text" ? { ...a, kind: s.args[i].kind } : a)) });
    }
  }
  // the game's own, as its code declares them now
  for (const s of data.unityGame?.signals ?? []) if (data.signals.get(s.name)?.source !== "StoryWriter") data.signals.set(s.name, s);
  data.characters = new Map(project.characters.map((c) => [c.id, c]));
  data.sceneNames = new Map(project.scenes.map((s) => [s.value, s.name]));
  data.usage = null;
}

// "Go_Hall%Wait_1" → [{ name: "Go", args: ["Hall"], spec }, ...]
// Only a sound's name may contain "_" (StopSound_loop_rain_2), as in GP's DialogueCommandSpec.SplitArgs.
function joinSound(args, spec) {
  const extra = args.length - (spec.args?.length ?? 0);
  const k = spec.args?.findIndex((a) => a.kind === "Sound") ?? -1;
  return extra > 0 && k >= 0 ? [...args.slice(0, k), args.slice(k, k + extra + 1).join("_"), ...args.slice(k + extra + 1)] : args;
}
export function parseSignals(value, signals) {
  if (!value) return [];
  return value.split("%").filter(Boolean).map((one) => {
    if (signals.has(one) && !signals.get(one).args?.length) return { name: one, args: [], spec: signals.get(one) };
    // a signal's own name may contain "_": prefer the split whose argument count matches the declaration
    const parts = one.split("_");
    let loose = null;
    for (let n = parts.length - 1; n >= 1; n--) {
      const name = parts.slice(0, n).join("_");
      const spec = signals.get(name);
      if (!spec) continue;
      const found = { name, args: joinSound(parts.slice(n), spec), spec };
      if ((spec.args?.length ?? 0) === found.args.length) return found;
      loose ??= found;
    }
    return loose ?? { name: one, args: [], spec: null };
  });
}
