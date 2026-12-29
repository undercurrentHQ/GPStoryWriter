// Making, renaming and deleting conversations, and their history (Drive keeps each saved version for 30 days).
import { h, toast, fail } from "./dom.js";
import * as drive from "./drive.js";
import { deleteCached } from "./store.js";
import { ask, confirm } from "./pickers.js";
import { parseSignals, refreshIndex } from "./project.js";
import { walk } from "./lint.js";
import { dataStarts } from "./chains.js";
import { listRules, ruleHow, renamedInLists } from "./game-lists.js";
import { sectionGone, sectionGoneNote } from "./sections.js";
import { renamedInOrders } from "./outline.js";
import { renderReadOnly } from "./views/readonly.js";
import { diffConversation, renderDiff } from "./diff.js";

const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

export function nameProblem(data, name, except) {
  if (!name) return "Give it a name.";
  if (!NAME.test(name)) return "Use letters, digits and _ only, starting with a letter (the game finds it by this name).";
  const taken = data.conversations.find((c) => c !== except && c.data.name.toLowerCase() === name.toLowerCase());
  return taken ? `There is already a conversation called ${taken.data.name}.` : "";
}

const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));

// Where a conversation is started from by name: signals in other conversations (which the tool can update) and
// Unity content (story scenes, locations, mini games), which still names it until it's changed there.
export function references(data, name) {
  const signals = [];
  for (const c of data.conversations) {
    walk(c.data.body, (n) => {
      for (const holder of [n, n.header].filter(Boolean)) {
        parseSignals(holder.signal, data.signals).forEach((s, k) => s.spec?.args?.forEach((arg, i) => {
          if (arg.kind === "Conversation" && (arg.prefix ?? "") + s.args[i] === name) signals.push({ entry: c, holder, k, i, prefix: arg.prefix ?? "" });
        }));
      }
    });
  }
  const lists = [...new Set(listRules(data.project).filter((r) => r.rule.conversation === name).map(ruleHow))];     // changed here
  const unity = [...new Set(dataStarts(data.project).filter((s) => s.name === name).map((s) => s.how))].filter((how) => !lists.includes(how));
  return { signals, unity, lists };
}

// Makes a conversation and its file, and puts it into the open game.
export async function createConversation(ctx, { scene, name, title, phone, body }) {
  const { data, session } = ctx;
  const id = session.newConversationId(scene);
  const conversation = { format: 1, scene, id, name, ...(title ? { title } : {}), ...(phone ? { phone } : {}), startsMiniGame: false, body };
  const fileName = `${scene}_${id}.json`;
  let file;
  if (data.sample) file = { id: fileName, name: fileName };
  else {
    data.files.conversationsFolder ??= await drive.createFolder("conversations", data.folder.id);
    file = await drive.createFile(fileName, data.files.conversationsFolder.id, JSON.stringify(conversation, null, 2) + "\n");
  }
  const entry = { file, data: conversation };
  data.conversations.push(entry);
  data.conversations.sort((a, b) => a.data.scene - b.data.scene || a.data.id - b.data.id);
  data.byName.set(name, entry);
  return entry;
}

// Takes a conversation out of the game: its file goes to Drive's trash. trashed(): runs once that worked, before the
// conversation is gone here.
export async function removeConversation({ data, session }, entry, trashed) {
  if (!data.sample) await drive.trash(entry.file.id);
  trashed?.();
  session.forget(entry);
  if (!data.sample) {
    await deleteCached(entry.file.id);
    await deleteCached("draft:" + entry.file.id);
  }
  data.conversations.splice(data.conversations.indexOf(entry), 1);
  data.byName.delete(entry.data.name);
}

export async function newConversation(ctx, scene) {
  const { data, session } = ctx;
  const scenes = data.project.scenes;
  let chosen = scene ?? scenes[0]?.value;
  const select = h("select.input", { onchange: () => (chosen = select.value === "new" ? "new" : Number(select.value)) },
    scenes.map((s) => h("option", { value: s.value, selected: s.value === chosen }, s.name)),
    h("option", { value: "new" }, "New group…"));
  const name = await ask({
    title: "New conversation",
    label: "Name",
    placeholder: "e.g. KitchenNote",
    hint: h("span", "Group: ", select, h("br"), "The game and Unity find it by this name, so keep it short and without spaces."),
    validate: (v) => nameProblem(data, v),
    ok: "Create",
  });
  if (!name) return;
  if (chosen === "new") {
    const group = await ask({
      title: "New conversation group", label: "Group name", placeholder: "e.g. Harbor",
      hint: "Groups keep a game's conversations apart (a part of the story, or a place). Saves record read lines by the group's name, so settle on it before the game is out.",
      validate: (v) => (!v.trim() ? "Give it a name." : /[\\/:*?"<>|]/.test(v) ? "No \\ / : * ? \" < > | (it's part of Unity's asset names)."
        : scenes.some((s) => s.name.toLowerCase() === v.trim().toLowerCase()) ? "There is a group with that name." : null),
      ok: "Add",
    });
    if (!group) return;
    chosen = Math.max(0, ...scenes.map((s) => s.value)) + 1;
    scenes.push({ value: chosen, name: group.trim() });
    refreshIndex(data);
    session.projectChanged();
  }
  try {
    const entry = await createConversation(ctx, {
      scene: chosen, name,
      body: [{ kind: "line", lineId: session.newLineId(chosen), speaker: "", text: { [data.project.sourceLocale]: "" } }],
    });
    await session.flush().catch(() => {});
    location.hash = `#/p/${data.folder.id}/conversations/${encodeURIComponent(entry.file.name)}`;
  } catch (e) {
    fail(e);
  }
}

export async function renameConversation(ctx, entry) {
  const { data, session } = ctx;
  const old = entry.data.name;
  const name = await ask({ title: "Rename conversation", label: "Name", value: old, validate: (v) => nameProblem(data, v, entry), ok: "Rename" });
  if (!name || name === old) return;
  const refs = references(data, old);
  const fixable = refs.signals.filter((r) => name.startsWith(r.prefix));
  const notes = [];
  if (fixable.length) notes.push(h("li", `${fixable.length} signal${fixable.length === 1 ? "" : "s"} in other conversations will start “${name}” instead.`));
  if (fixable.length < refs.signals.length) notes.push(h("li.bad", `${refs.signals.length - fixable.length} signal${refs.signals.length - fixable.length === 1 ? "" : "s"} can't: they need a name starting with their prefix.`));
  if (refs.lists.length) notes.push(h("li", `${refs.lists.join(", ")} will start “${name}” instead.`));
  if (refs.unity.length) notes.push(h("li.warn", `Unity still starts “${old}” from ${refs.unity.join(", ")}. Change those in Unity, or the Content Check will list them.`));
  notes.push(h("li.muted", "Code and interactables that start it by name aren't known here: the Content Check lists them after the sync."));
  if (!(await confirm("Rename", h("div", h("p", `Rename “${old}” to “${name}”?`), h("ul", notes)), "Rename"))) return;

  entry.data.name = name;
  data.byName.delete(old);
  data.byName.set(name, entry);
  session.changed(entry);
  const inLists = renamedInLists(data.project, old, name);
  if (renamedInOrders(data, old, name) || inLists) session.projectChanged();
  for (const r of fixable) {
    const signals = parseSignals(r.holder.signal, data.signals);
    signals[r.k].args[r.i] = name.slice(r.prefix.length);
    r.holder.signal = signals.map((s) => [s.name, ...s.args].join("_")).join("%");
    session.changed(r.entry);
  }
  toast(`Renamed to ${name}.`);
  reload();
}

export async function deleteConversation(ctx, entry) {
  const { data } = ctx;
  const name = entry.data.name;
  const refs = references(data, name);
  const closes = sectionGoneNote(data, name);
  const notes = [];
  if (closes) notes.push(h("li", closes));
  else if (refs.signals.length) notes.push(h("li.warn", `${refs.signals.length} signal${refs.signals.length === 1 ? "" : "s"} in ${[...new Set(refs.signals.map((r) => r.entry.data.name))].join(", ")} start${refs.signals.length === 1 ? "s" : ""} it.`));
  if (!closes && refs.lists.length) notes.push(h("li.warn", `${refs.lists.join(", ")} start${refs.lists.length === 1 ? "s" : ""} it.`));
  if (!closes && refs.unity.length) notes.push(h("li.warn", `Unity starts it from ${refs.unity.join(", ")}.`));
  const body = h("div",
    h("p", `Delete “${name}”? Its file goes to Drive's trash (restorable there for 30 days), and Unity removes the conversation at the next sync.`),
    notes.length ? h("ul", notes) : null);
  if (!(await confirm("Delete conversation", body, "Delete", true))) return;
  try {
    let beside = null;
    await removeConversation(ctx, entry, () => { beside = sectionGone(ctx, name); });
    data.sceneUndo = null;
    if (renamedInOrders(data, name, null, beside?.data.name)) ctx.session.projectChanged();
    toast(`Deleted ${name}.`);
    const hash = `#/p/${data.folder.id}/conversations${beside ? "/" + encodeURIComponent(beside.file.name) : ""}`;
    if (location.hash === hash) reload();
    else location.hash = hash;
  } catch (e) {
    fail(e);
  }
}

// Earlier saved versions: pick one to look at, then restore it (it becomes the newest version; undo works).
export async function showHistory(ctx, entry, restore) {
  if (ctx.data.sample) return toast("The sample game isn't saved, so it has no history.", "bad");
  try {
    await ctx.session.flush();
  } catch {
    // shown by the session
  }
  let revisions;
  try {
    revisions = (await drive.revisions(entry.file.id)).reverse();
  } catch (e) {
    return fail(e);
  }
  const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const preview = h("div.history-preview", h("p.muted", "Pick a version on the left."));
  let picked = null;
  let mode = "changes";
  const modes = h("div.chips.history-modes", [["changes", "What changed since"], ["whole", "The whole version"]].map(([id, label]) =>
    h(`button.chip${id === mode ? ".on" : ""}`, { type: "button", onclick: (e) => {
      mode = id;
      for (const b of modes.children) b.classList.toggle("on", b === e.currentTarget);
      showPicked();
    } }, label)));
  const showPicked = () => {
    if (!picked) return;
    preview.replaceChildren(modes, mode === "whole" ? renderReadOnly(picked, ctx)
      : renderDiff(diffConversation(picked, entry.data, ctx.data.project.locales), { source: ctx.locale ?? ctx.data.project.sourceLocale, ctx, file: entry.file.name }));
  };
  const restoreButton = h("button.btn.primary", { type: "button", disabled: true }, "Restore this version");
  const items = revisions.map((r, i) => h("button.history-item", {
    type: "button",
    onclick: async (e) => {
      for (const b of e.currentTarget.parentNode.children) b.classList.toggle("active", b === e.currentTarget);
      preview.replaceChildren(h("p.muted", "Loading…"));
      try {
        picked = await drive.readRevision(entry.file.id, r.id);
        showPicked();
        restoreButton.disabled = i === 0;
      } catch (err) {
        preview.replaceChildren(h("p.bad", err.message));
      }
    },
  }, h("span", when(r.modifiedTime)), i === 0 ? h("span.badge", "now") : i === revisions.length - 1 ? h("span.badge", "first") : null));

  const d = h("dialog.modal.wide.history",
    h("h2", `History of ${entry.data.name}`),
    h("p.hint", "Drive keeps each saved version for 30 days. Pick one to see what changed since, line by line. Restoring one makes it the newest version."),
    h("div.history-body", h("div.history-list", items.length ? items : h("p.muted", "No earlier versions.")), preview),
    h("div.modal-actions", h("button.btn", { type: "button", onclick: () => close() }, "Close"), restoreButton));
  const close = () => {
    d.close();
    d.remove();
  };
  restoreButton.addEventListener("click", () => {
    if (!picked) return;
    close();
    restore(picked);
    toast("Restored. Undo (Ctrl+Z) brings back what you had.");
  });
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
}

