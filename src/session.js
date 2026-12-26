// Editing an open game: saving changed files to Drive a moment after you stop typing, keeping an unsaved copy in
// the browser until Drive has it, handing out new LineIds and conversation ids, and resolving edits made on
// another device in between.
import * as drive from "./drive.js";
import { getCached, putCached, deleteCached } from "./store.js";
import { h, modal, toast } from "./dom.js";
import { refreshIndex } from "./project.js";
import { TOOL_FOLDER, PLANNING_FILE, findPlanning, mergePlanning } from "./planning.js";

const SAVE_DELAY = 1500;
const DRAFT_DELAY = 300;
const RETRY_DELAY = 15000;

export function createSession(data) {
  const sample = !!data.sample;
  const dirty = new Set();            // conversation entries waiting to be saved
  let projectDirty = false;
  const uiTextKeys = new Set();       // UI text keys changed since the last save (ORDER: their order)
  const ORDER = Symbol("order");
  const stripCounters = (p) => JSON.stringify({ ...p, nextLineId: null, nextConversationId: null });
  let projectBase = stripCounters(data.project);   // project.json as last loaded or saved, without the id counters
  let planningDirty = false;
  let planningBase = structuredClone(data.planning);   // the to-dos and done marks as last loaded or saved
  let saving = null;                  // the running save loop
  let timer = null;
  let state = sample ? "sample" : "saved";
  let lastError = "";
  const listeners = new Set();
  const draftTimers = new Map();

  const setState = (s, error = "") => {
    state = s;
    lastError = error;
    listeners.forEach((fn) => fn(state, lastError));
  };

  // ---- Ids ----------------------------------------------------------------------------------

  const usedLineIds = new Map();      // scene → highest LineId in use (read once per scene)
  function highestLineId(scene) {
    if (!usedLineIds.has(scene)) {
      let max = 0;
      const walk = (list) => {
        for (const n of list ?? []) {
          if (n.lineId > max) max = n.lineId;
          for (const o of [...(n.options ?? []), ...(n.cases ?? [])]) {
            if (o.lineId > max) max = o.lineId;
            walk(o.body);
          }
        }
      };
      for (const c of data.conversations) if (c.data.scene === scene) walk(c.data.body);
      usedLineIds.set(scene, max);
    }
    return usedLineIds.get(scene);
  }

  // A LineId is permanent (the translation key): never reuse one, even of a deleted line.
  function newLineId(scene) {
    const key = String(scene);
    const id = Math.max(data.project.nextLineId[key] ?? 1, highestLineId(scene) + 1);
    data.project.nextLineId[key] = id + 1;
    usedLineIds.set(scene, id);
    projectChanged();
    return id;
  }

  function newConversationId(scene) {
    const key = String(scene);
    data.project.nextConversationId ??= {};
    const used = Math.max(0, ...data.conversations.filter((c) => c.data.scene === scene).map((c) => c.data.id));
    const id = Math.max(data.project.nextConversationId[key] ?? 1, used + 1);
    data.project.nextConversationId[key] = id + 1;
    projectChanged();
    return id;
  }

  // ---- Changes ------------------------------------------------------------------------------

  function changed(entry) {
    dirty.add(entry);
    data.usage = null;
    if (sample) return;
    clearTimeout(draftTimers.get(entry));
    draftTimers.set(entry, setTimeout(() => {
      putCached("draft:" + entry.file.id, { base: entry.file.version, data: entry.data }).catch(() => {});
    }, DRAFT_DELAY));
    schedule();
  }

  function projectChanged() {
    projectDirty = true;
    refreshIndex(data);
    if (!sample) schedule();
  }

  // A UI text key whose texts changed (or that was added or removed).
  function uiTextChanged(key) {
    uiTextKeys.add(key);
    if (!sample) schedule();
  }

  function uiTextOrderChanged() {
    uiTextChanged(ORDER);
  }

  function planningChanged() {
    planningDirty = true;
    if (!sample) schedule();
  }

  function schedule(delay = SAVE_DELAY) {
    if (state !== "offline" && state !== "error") setState("pending");
    clearTimeout(timer);
    timer = setTimeout(() => flush().catch(() => {}), delay);
  }

  // Saves everything waiting, now. Resolves when Drive has it.
  async function flush() {
    if (sample) return;
    clearTimeout(timer);
    const waiting = () => dirty.size || projectDirty || uiTextKeys.size || planningDirty;
    if (saving) return saving.then(() => (waiting() ? flush() : undefined));
    if (!waiting()) return;
    saving = (async () => {
      setState("saving");
      try {
        while (waiting()) {
          if (projectDirty) {
            projectDirty = false;
            await saveProject().catch((e) => { projectDirty = true; throw e; });
          }
          if (uiTextKeys.size) {
            const keys = [...uiTextKeys];
            uiTextKeys.clear();
            await saveUiText(keys).catch((e) => { keys.forEach((k) => uiTextKeys.add(k)); throw e; });
          }
          if (planningDirty) {
            planningDirty = false;
            await savePlanning().catch((e) => { planningDirty = true; throw e; });
          }
          for (const entry of [...dirty]) {
            dirty.delete(entry);
            await saveConversation(entry).catch((e) => { dirty.add(entry); throw e; });
          }
        }
        setState("saved");
      } catch (e) {
        const offline = e instanceof TypeError || !navigator.onLine;
        setState(offline ? "offline" : "error", offline ? "" : e.message);
        if (!offline) toast("Couldn't save: " + e.message, "bad", 8000);
        clearTimeout(timer);
        timer = setTimeout(() => flush().catch(() => {}), RETRY_DELAY);
        throw e;
      } finally {
        saving = null;
      }
    })();
    return saving;
  }

  const json = (value) => JSON.stringify(value, null, 2) + "\n";

  async function saveConversation(entry) {
    const content = json(entry.data);
    let file;
    try {
      file = await drive.updateFile(entry.file.id, content, { version: entry.file.version, md5: entry.file.md5Checksum });
    } catch (e) {
      if (!e.conflict) throw e;
      const choice = await modal({
        title: "Changed on another device",
        body: h("p", `“${entry.data.name}” was saved somewhere else after you opened it here. Which version do you want?`),
        actions: [
          { label: "Use the other version", value: "theirs" },
          { label: "Keep mine", kind: "primary", value: "mine" },
        ],
      });
      if (choice === "mine") file = await drive.updateFile(entry.file.id, content, null);
      else if (choice === "theirs") {
        replaceInPlace(entry.data, await drive.readJson(entry.file.id));
        file = e.conflict;
        dispatchEvent(new CustomEvent("gpsw:reloaded", { detail: entry }));
      } else {
        throw new Error(`“${entry.data.name}” wasn't saved (it changed on another device).`);
      }
    }
    Object.assign(entry.file, { version: file.version, md5Checksum: file.md5Checksum, modifiedTime: file.modifiedTime });
    await putCached(entry.file.id, { md5: file.md5Checksum, data: entry.data });
    if (!dirty.has(entry)) await deleteCached("draft:" + entry.file.id);
  }

  // project.json: when the other copy differs from ours only in the id counters, merge them (the higher of each);
  // when content was edited on both sides, ask which to keep (the counters are merged either way).
  async function saveProject() {
    const meta = data.files.project;
    let file;
    try {
      file = await drive.updateFile(meta.id, json(data.project), { version: meta.version, md5: meta.md5Checksum });
    } catch (e) {
      if (!e.conflict) throw e;
      const remote = await drive.readJson(meta.id);
      const mergeCounters = (into, from) => {
        for (const key of ["nextLineId", "nextConversationId"]) {
          const merged = { ...(into[key] ?? {}) };
          for (const [scene, n] of Object.entries(from[key] ?? {})) merged[scene] = Math.max(merged[scene] ?? 0, n);
          into[key] = merged;
        }
      };
      const mineEdited = stripCounters(data.project) !== projectBase;
      const theirsEdited = stripCounters(remote) !== projectBase;
      let keepMine = mineEdited && !theirsEdited;
      if (mineEdited && theirsEdited) {
        keepMine = (await modal({
          title: "Changed on another device",
          body: h("p", "The game's content (characters, flags, story scenes…) was saved somewhere else after you opened it here. Which version do you want?"),
          actions: [
            { label: "Use the other version", value: "theirs" },
            { label: "Keep mine", kind: "primary", value: "mine" },
          ],
        })) === "mine";
      }
      if (keepMine) mergeCounters(data.project, remote);
      else {
        mergeCounters(remote, data.project);
        replaceInPlace(data.project, remote);
        refreshIndex(data);
        dispatchEvent(new CustomEvent("gpsw:reloaded", { detail: null }));
      }
      file = await drive.updateFile(meta.id, json(data.project), e.conflict.version);
    }
    projectBase = stripCounters(data.project);
    Object.assign(meta, { version: file.version, md5Checksum: file.md5Checksum });
    await putCached(meta.id, { md5: file.md5Checksum, data: data.project });
  }

  // ui-text.json: only the keys changed here are written over the other copy, so edits on two devices to different
  // keys both survive.
  async function saveUiText(keys) {
    let meta = data.files.uiText;
    if (!meta) {
      meta = data.files.uiText = await drive.createFile("ui-text.json", data.folder.id, json(data.uiText));
      await putCached(meta.id, { md5: meta.md5Checksum, data: data.uiText });
      return;
    }
    let file;
    try {
      file = await drive.updateFile(meta.id, json(data.uiText), { version: meta.version, md5: meta.md5Checksum });
    } catch (e) {
      if (!e.conflict) throw e;
      const remote = await drive.readJson(meta.id);
      remote.strings ??= {};
      if (keys.includes(ORDER)) remote.order = data.uiText.order;
      for (const key of keys.filter((k) => k !== ORDER)) {
        if (data.uiText.strings[key]) remote.strings[key] = data.uiText.strings[key];
        else delete remote.strings[key];
        const from = data.uiText.translatedFrom?.[key];
        if (from) (remote.translatedFrom ??= {})[key] = from;
        else if (remote.translatedFrom) delete remote.translatedFrom[key];
      }
      replaceInPlace(data.uiText, remote);
      file = await drive.updateFile(meta.id, json(data.uiText), e.conflict.version);
    }
    Object.assign(meta, { version: file.version, md5Checksum: file.md5Checksum });
    await putCached(meta.id, { md5: file.md5Checksum, data: data.uiText });
  }

  // tool/planning.json (made with the first to-do or done mark): changes made on two devices are put together.
  async function savePlanning() {
    let sent = structuredClone(data.planning);
    const saveMerged = async (now) => {
      const remote = await drive.readJson(now.id);
      replaceInPlace(data.planning, mergePlanning(planningBase, data.planning, remote));
      sent = structuredClone(data.planning);
      dispatchEvent(new CustomEvent("gpsw:reloaded", { detail: null }));
      return drive.updateFile(now.id, json(sent), now.version);
    };
    const meta = data.files.planning;
    let file;
    if (meta) {
      file = await drive.updateFile(meta.id, json(sent), { version: meta.version, md5: meta.md5Checksum })
        .catch((e) => { if (!e.conflict) throw e; return saveMerged({ ...e.conflict, id: meta.id }); });
    } else {
      const found = await findPlanning(data.folder.id);     // another device may have made it since
      file = found.file ? await saveMerged(found.file)
        : await drive.createFile(PLANNING_FILE, (found.folder ?? await drive.createFolder(TOOL_FOLDER, data.folder.id)).id, json(sent));
    }
    planningBase = sent;
    data.files.planning = file;
    await putCached(file.id, { md5: file.md5Checksum, data: sent });
    const index = meta ? null : await getCached("index:" + data.folder.id);     // so opening offline finds it
    if (index) await putCached("index:" + data.folder.id, { ...index, planning: file });
  }

  // ---- Opening: unsaved copies from last time --------------------------------------------------

  async function restoreDrafts() {
    if (sample) return;
    for (const entry of data.conversations) {
      const draft = await getCached("draft:" + entry.file.id).catch(() => null);
      if (!draft) continue;
      if (String(draft.base) === String(entry.file.version)) {
        replaceInPlace(entry.data, draft.data);
        changed(entry);
        continue;
      }
      const choice = await modal({
        title: "Unsaved edits from last time",
        body: h("p", `Your last edits to “${draft.data.name}” never reached Drive, and the file was changed somewhere else since. Which version do you want?`),
        actions: [
          { label: "The saved one", value: "saved" },
          { label: "My unsaved edits", kind: "primary", value: "mine" },
        ],
      });
      if (choice === "mine") {
        replaceInPlace(entry.data, draft.data);
        entry.file.version = null;     // overwrite without the version check
        changed(entry);
      } else await deleteCached("draft:" + entry.file.id);
    }
  }

  // Drafts saved with version null overwrite; restore the check once written.
  addEventListener("online", () => (state === "offline" ? flush().catch(() => {}) : null));
  addEventListener("beforeunload", (e) => {
    if (!sample && (dirty.size || projectDirty || uiTextKeys.size || planningDirty || saving)) {
      flush().catch(() => {});
      e.preventDefault();
    }
  });

  return {
    sample,
    get state() { return state; },
    get error() { return lastError; },
    get pending() { return dirty.size + (projectDirty ? 1 : 0) + uiTextKeys.size + (planningDirty ? 1 : 0); },
    onState(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    changed, projectChanged, uiTextChanged, uiTextOrderChanged, planningChanged, flush, newLineId, newConversationId, restoreDrafts,
    forget(entry) { dirty.delete(entry); },
  };
}

// Replaces an object's contents, keeping the object (views hold it).
export function replaceInPlace(target, source) {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, structuredClone(source));
}
