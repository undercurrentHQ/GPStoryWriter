// Editing an open game: saving changed files to Drive a moment after you stop typing, keeping an unsaved copy in
// the browser until Drive has it, handing out new LineIds and conversation ids, and resolving edits made on
// another device in between.
import * as drive from "./drive.js";
import { getCached, putCached, deleteCached } from "./store.js";
import { h, modal, toast } from "./dom.js";

const SAVE_DELAY = 1500;
const DRAFT_DELAY = 300;
const RETRY_DELAY = 15000;

export function createSession(data) {
  const sample = !!data.sample;
  const dirty = new Set();            // conversation entries waiting to be saved
  let projectDirty = false;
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
    if (sample) return;
    clearTimeout(draftTimers.get(entry));
    draftTimers.set(entry, setTimeout(() => {
      putCached("draft:" + entry.file.id, { base: entry.file.version, data: entry.data }).catch(() => {});
    }, DRAFT_DELAY));
    schedule();
  }

  function projectChanged() {
    projectDirty = true;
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
    if (saving) return saving.then(() => (dirty.size || projectDirty ? flush() : undefined));
    if (!dirty.size && !projectDirty) return;
    saving = (async () => {
      setState("saving");
      try {
        while (dirty.size || projectDirty) {
          if (projectDirty) {
            projectDirty = false;
            await saveProject().catch((e) => { projectDirty = true; throw e; });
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
      file = await drive.updateFile(entry.file.id, content, entry.file.version);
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

  // project.json only changes here through the id counters, so a conflict is merged: keep the other copy and the
  // higher counters of both.
  async function saveProject() {
    const meta = data.files.project;
    let file;
    try {
      file = await drive.updateFile(meta.id, json(data.project), meta.version);
    } catch (e) {
      if (!e.conflict) throw e;
      const remote = await drive.readJson(meta.id);
      for (const key of ["nextLineId", "nextConversationId"]) {
        const merged = { ...(remote[key] ?? {}) };
        for (const [scene, n] of Object.entries(data.project[key] ?? {})) merged[scene] = Math.max(merged[scene] ?? 0, n);
        remote[key] = merged;
      }
      replaceInPlace(data.project, remote);
      file = await drive.updateFile(meta.id, json(data.project), e.conflict.version);
    }
    Object.assign(meta, { version: file.version, md5Checksum: file.md5Checksum });
    await putCached(meta.id, { md5: file.md5Checksum, data: data.project });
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
    if (dirty.size || projectDirty || saving) {
      flush().catch(() => {});
      e.preventDefault();
    }
  });

  return {
    sample,
    get state() { return state; },
    get error() { return lastError; },
    get pending() { return dirty.size + (projectDirty ? 1 : 0); },
    onState(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    changed, projectChanged, flush, newLineId, newConversationId, restoreDrafts,
    forget(entry) { dirty.delete(entry); },
  };
}

// Replaces an object's contents, keeping the object (views hold it).
export function replaceInPlace(target, source) {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, structuredClone(source));
}
