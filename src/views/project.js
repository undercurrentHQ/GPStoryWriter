// A game's project: the navigator on the left, the chosen page on the right.
import { h, $, fail, setCrumbs } from "../dom.js";
import * as google from "../google.js";
import { keepPictures } from "../media.js";
import { loadProject, indexProject, isSample, typeOf, hasPage } from "../project.js";
import * as drive from "../drive.js";
import { createSession } from "../session.js";
import { newConversation } from "../conversations.js";
import { importFlow } from "../importer.js";
import { conversationView } from "./conversation.js";
import { contentView } from "./content.js";
import { sceneView } from "./scene.js";
import { wholeScene } from "../sections.js";
import { chainOf, chainIndex, listOrder } from "../chains.js";
import { loadUnityReport, watchUnityReport } from "../unity.js";
import { loadMaps } from "../maps.js";
import { installJump } from "../jump.js";
import { menu, ask, confirm } from "../pickers.js";
import { recordProgress } from "../progress.js";

const LOCALE_KEY = "gpsw.locale";
let current = null; // { folderId, data, session }

const SYNC_LABELS = {
  saved: "Saved", pending: "Unsaved changes", saving: "Saving…", offline: "Offline: saves when back online",
  error: "Not saved", sample: "Sample: changes aren't saved",
};

function showSync(session) {
  const pill = $("#sync");
  pill.hidden = false;
  const draw = (state, error) => {
    pill.dataset.state = state;
    pill.querySelector(".label").textContent = SYNC_LABELS[state] ?? state;
    pill.title = error || "";
  };
  draw(session.state, session.error);
  return draw;
}

export const SECTIONS = [
  ["conversations", "Overview"],
  ["search", "Search"],
  ["marks", "Marks"],
  ["stages", "Stages"],
  ["story", "Story scenes"],
  ["map", "Story map"],
  ["characters", "Characters"],
  ["locations", "Locations"],
  ["items", "Items"],
  ["minigames", "Mini games"],
  ["flags", "Flags & states"],
  ["signals", "Signals"],
  ["sounds", "Sounds"],
  ["cutins", "Cut-ins"],
  ["text", "UI text"],
  ["translate", "Translation"],
];

// The pages of this kind of game: a topdown game's story hangs on its stages, a visual novel's on story scenes and rooms.
export const sectionsOf = (project) => SECTIONS.filter(([id]) => hasPage(project, id));

// Games opened on this computer (their copy is kept in IndexedDB): listed on the start page, openable offline.
const RECENT_KEY = "gpsw:recent";
const offlineOk = new Set();
export const recentGames = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) ?? []; } catch { return []; } };
function rememberGame(id, name, type) {
  if (isSample(id)) return;
  const list = recentGames().filter((g) => g.id !== id);
  list.unshift({ id, name, type, at: Date.now() });
  localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 12)));
}

// Off this computer's list; a removed one is closed too (its last edits are saved first).
export async function forgetGame(id, { close = false } = {}) {
  localStorage.setItem(RECENT_KEY, JSON.stringify(recentGames().filter((g) => g.id !== id)));
  if (!close || current?.folderId !== id) return;
  if (current.session.pending) await current.session.flush().catch(() => {});
  current = null;
}

export function projectView(root, { folderId, section = "conversations", item, line }) {
  // offline (or choosing to): the copy kept on this computer opens without signing in; edits save once online again
  if (!isSample(folderId) && !google.isSignedIn() && !(current?.folderId === folderId) && window.navigator.onLine && !offlineOk.has(folderId)) {
    const recent = recentGames().find((g) => g.id === folderId);
    root.append(h("section.card.narrow", h("p", "Sign in to open this game."),
      h("button.btn.primary", { type: "button", onclick: () => google.signInByButton().then(() => dispatchEvent(new HashChangeEvent("hashchange")), fail) }, "Sign in with Google"),
      recent ? h("p.hint", h("button.link", { type: "button", onclick: () => { offlineOk.add(folderId); dispatchEvent(new HashChangeEvent("hashchange")); } }, "Open the copy on this computer"),
        ` (as of ${new Date(recent.at).toLocaleString()}; your edits are saved to Drive after you sign in)`) : null));
    return;
  }

  if (current?.folderId === folderId) {
    render(root, current.data, section, item, line);
    return;
  }

  const progress = h("p.muted", "Opening…");
  root.append(h("section.card.narrow", progress));
  loadProject(folderId, (done, total) => (progress.textContent = `Opening… ${done} / ${total} conversations`), { cacheOnly: !google.isSignedIn() })
    .then(async (loaded) => {
      if (current?.session && current.session.pending) await current.session.flush().catch(() => {});
      const data = indexProject(loaded);
      const type = typeOf(data.project);
      rememberGame(folderId, data.folder?.name ?? data.project.game, type);
      if (!data.sample && !data.offline && data.folder && data.folder.appProperties?.type !== type) drive.setProperties(folderId, { type }).catch(() => {});
      const session = createSession(data);
      current = { folderId, data, session };
      let progressTimer = 0;
      session.onState((state, error) => {
        if (current?.session === session && !$("#sync").hidden) showSync(session);
        // writing progress: counted after saves (not on every key)
        if (state === "saved") {
          clearTimeout(progressTimer);
          progressTimer = setTimeout(() => recordProgress(folderId, data), 2000);
        }
      });
      await session.restoreDrafts();
      recordProgress(folderId, data);
      root.replaceChildren();
      render(root, current.data, section, item, line);
      loadUnityReport(data).then(() => dispatchEvent(new Event("gpsw:unity")), () => {});
      loadMaps(data).then(() => (data.maps || data.unityLooks) && dispatchEvent(new Event("gpsw:unity")), () => {});
      watchUnityReport(data);
      keepPictures(data).catch(() => {});
    }, (e) => {
      progress.replaceChildren(h("span.bad", e.message));
      fail(e);
    });
}

function render(root, data, section, item, line) {
  const base = `#/p/${data.folder.id}`;
  setCrumbs(h("a", { href: base }, data.folder.name), data.offline ? h("span.warn", " offline copy") : null);

  const locale = localStorage.getItem(LOCALE_KEY) || data.project.sourceLocale;
  showSync(current.session);
  const ctx = {
    data, base, section, item, session: current.session, folderId: current.folderId,
    locale: data.project.locales.some((l) => l.code === locale) ? locale : data.project.sourceLocale,
    setLocale(code) {
      localStorage.setItem(LOCALE_KEY, code);
      dispatchEvent(new HashChangeEvent("hashchange"));
    },
  };

  const main = h("div.main");
  root.append(h("div.layout", navigator(ctx), main));
  installJump(() => (root.isConnected ? ctx : null));

  const conv = section === "conversations" && item && wholeScene() ? data.conversations.find((c) => c.file.name === item) : null;
  const chain = conv ? chainOf(data, conv.data.name) : [];
  if (chain.length > 1) sceneView(main, ctx, conv, chain, line);
  else if (section === "conversations" && item) conversationView(main, ctx, item, line);
  else contentView(main, ctx);
}

function navigator(ctx) {
  const { data, base, section, item } = ctx;
  const nav = h("nav.side");
  for (const [id, label] of sectionsOf(data.project)) {
    nav.append(h(`a.side-link${section === id && !(item && id === "conversations") ? ".active" : ""}`, { href: `${base}/${id}` }, label));
  }

  // conversations, grouped by scene
  const filter = h("input.input.search", { type: "search", placeholder: "Find a conversation…  (Ctrl+K: anything)" });
  const tree = h("div.conv-tree");
  // every group, empty ones too (so they can be renamed or deleted), in the project's order
  const groups = new Map(data.project.scenes.map((s) => [s.value, []]));
  for (const c of data.conversations) {
    if (!groups.has(c.data.scene)) groups.set(c.data.scene, []);
    groups.get(c.data.scene).push(c);
  }
  const index = chainIndex(data);
  for (const [value, unordered] of groups) {
    const list = listOrder(data, unordered, index);
    const scene = data.sceneNames.get(value) ?? String(value);
    const known = data.project.scenes.find((s) => s.value === value);
    const details = h("details.group", { open: list.some((c) => c.file.name === item) },
      h("summary", scene, h("span.dim", ` ${list.length}`),
        known ? h("button.mini.faint.group-menu", { type: "button", title: "Rename or delete this group", "aria-label": `${scene} group menu`,
          onclick: (e) => { e.preventDefault(); e.stopPropagation(); groupMenu(ctx, known, list.length, e.currentTarget).catch(fail); } }, "⋯") : null),
      list.map((c) => h(`a.conv-link${c.file.name === item ? ".active" : ""}`, { href: `${base}/conversations/${encodeURIComponent(c.file.name)}`, title: c.data.title ?? null, dataset: { name: `${c.data.name} ${c.data.title ?? ""}`.toLowerCase() } },
        c.data.name, c.data.title ? h("span.conv-title", ` ${c.data.title}`) : null)));
    tree.append(details);
  }
  filter.addEventListener("input", () => {
    const q = filter.value.trim().toLowerCase();
    for (const details of tree.children) {
      let any = false;
      for (const a of details.querySelectorAll(".conv-link")) {
        const show = !q || a.dataset.name.includes(q);
        a.hidden = !show;
        any ||= show;
      }
      details.hidden = !any;
      if (q) details.open = any;
    }
  });

  const openScene = data.conversations.find((c) => c.file.name === item)?.data.scene;
  nav.append(h("div.side-head", "Conversations",
    h("button.mini.new-conv", { type: "button", title: "New conversation", onclick: () => newConversation(ctx, openScene) }, "＋ New"),
    h("button.mini.new-conv", { type: "button", title: "Import conversations from a file (the Notion export)", onclick: () => importFlow(ctx) }, "⇩ Import")), filter, tree);
  // show the open conversation in the list without scrolling the page
  requestAnimationFrame(() => {
    const active = $(".conv-link.active");
    if (active) nav.scrollTop = active.offsetTop - nav.clientHeight / 2;
  });
  return nav;
}

// ---- Conversation groups ----------------------------------------------------------------------------

async function groupMenu(ctx, group, count, anchor) {
  await menu(anchor, [
    { label: "Rename…", icon: "✎", run: () => renameGroup(ctx, group) },
    { label: "Delete", icon: "✕", danger: true, disabled: count > 0, hint: count > 0 ? `Only an empty group: move or delete its ${count} conversation(s) first` : undefined, run: () => deleteGroup(ctx, group) },
  ], group.name);
}

async function renameGroup(ctx, group) {
  const scenes = ctx.data.project.scenes;
  const name = await ask({
    title: `Rename the group ${group.name}`, label: "Group name", value: group.name,
    hint: "Saves remember which lines were read by group name and line id: after a rename, lines read under the old name count as unread (fast-forward stops at them once more). Fine before release. Unity renames the conversation assets on its next sync.",
    validate: (v) => (!v.trim() ? "Give it a name." : /[\\/:*?"<>|]/.test(v) ? "No \\ / : * ? \" < > | (it's part of Unity's asset names)."
      : scenes.some((s) => s !== group && s.name.toLowerCase() === v.trim().toLowerCase()) ? "There is a group with that name." : null),
  });
  if (!name || name.trim() === group.name) return;
  group.name = name.trim();
  ctx.data.sceneNames.set(group.value, group.name);
  ctx.session.projectChanged();
  dispatchEvent(new HashChangeEvent("hashchange"));
}

async function deleteGroup(ctx, group) {
  const p = ctx.data.project;
  if (ctx.data.conversations.some((c) => c.data.scene === group.value)) return;
  if (!(await confirm("Delete the group", `Delete the empty group “${group.name}”?`, "Delete", true))) return;
  // its id counters stay in project.json, so a group made later with the same number never reuses an id
  p.scenes.splice(p.scenes.indexOf(group), 1);
  ctx.data.sceneNames.delete(group.value);
  ctx.session.projectChanged();
  dispatchEvent(new HashChangeEvent("hashchange"));
}

export function localePicker(ctx) {
  const select = h("select.input.locale", { onchange: () => ctx.setLocale(select.value) },
    ctx.data.project.locales.map((l) => h("option", { value: l.code, selected: l.code === ctx.locale }, l.name + (l.code === ctx.data.project.sourceLocale ? " (source)" : ""))));
  return select;
}
