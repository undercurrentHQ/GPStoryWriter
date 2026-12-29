// A game's project: the navigator on the left, the chosen page on the right.
import { h, $, fail, setCrumbs } from "../dom.js";
import * as google from "../google.js";
import { keepPictures } from "../media.js";
import { loadProject, indexProject, isSample, typeOf, hasPage } from "../project.js";
import * as drive from "../drive.js";
import { createSession } from "../session.js";
import { conversationView } from "./conversation.js";
import { contentView } from "./content.js";
import { sceneView } from "./scene.js";
import { navigator } from "./navigator.js";
import { storyBar, noStoryBar } from "./story-bar.js";
import { wholeScene, placeInStory } from "../sections.js";
import { storyOutline, placeOf } from "../outline.js";
import { chainOf } from "../chains.js";
import { loadUnityReport, watchUnityReport } from "../unity.js";
import { loadMaps } from "../maps.js";
import { gameSections, makeGameFile } from "../game-lists.js";
import { installJump } from "../jump.js";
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

// The most used first, after Overview.
export const SECTIONS = [
  ["conversations", "Overview"],
  ["story", "Story scenes"],
  ["stages", "Stages"],
  ["locations", "Locations"],
  ["characters", "Characters"],
  ["cutins", "Cut-ins"],
  ["minigames", "Mini games"],
  ["flags", "Flags & states"],
  ["signals", "Signals"],
  ["search", "Search"],
  ["map", "Story map"],
  ["text", "UI text"],
  ["translate", "Translation"],
  ["sounds", "Sounds"],
  ["items", "Items"],
  ["marks", "Marks"],
];

// The pages of this kind of game: a topdown game's story hangs on its stages, a visual novel's on story scenes and rooms.
// The game's own lists (game-lists.js) come after its places.
export function sectionsOf(data) {
  const pages = SECTIONS.filter(([id]) => hasPage(data.project, id));
  pages.splice(pages.findIndex(([id]) => id === "characters"), 0, ...gameSections(data));
  return pages;
}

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

export function projectView(root, { folderId, section = "conversations", item, line, within }) {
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
    render(root, current.data, section, item, line, within);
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
      render(root, current.data, section, item, line, within);
      loadUnityReport(data).then(() => dispatchEvent(new Event("gpsw:unity")), () => {});
      loadMaps(data).then(() => (data.maps || data.unityLooks) && dispatchEvent(new Event("gpsw:unity")), () => {});
      makeGameFile(data).catch(() => {});
      watchUnityReport(data);
      keepPictures(data).catch(() => {});
    }, (e) => {
      progress.replaceChildren(h("span.bad", e.message));
      fail(e);
    });
}

function render(root, data, section, item, line, within) {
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
  const conversations = section === "conversations";
  const outline = storyOutline(data);
  // a story scene's page (in-<Id>), or a conversation: in its story scene, its run of conversations, or on its own
  const asked = conversations && item?.startsWith("in-") ? outline?.scenes.find((s) => s.id === item.slice(3)) : null;
  let entry = conversations && item ? data.conversations.find((c) => c.file.name === item) ?? null : null;
  const whole = wholeScene(data);
  if (asked && !whole) entry = data.byName.get(asked.sections[0]) ?? null;
  const place = asked ? { scene: asked, index: 0 } : entry ? placeOf(outline, entry.data.name, within) : null;
  Object.assign(ctx, { outline, within: place?.scene.id ?? null });

  const nav = navigator(ctx, sectionsOf(data), outline, entry || place ? { name: entry?.data.name ?? null, scene: place?.scene.id ?? null } : null);
  root.append(h("div.layout", nav.el, main));
  installJump(() => (root.isConnected ? ctx : null));

  const bar = outline && (entry || place) ? storyBar(ctx, outline, place, {
    name: entry?.data.name ?? place.scene.sections[0] ?? null,
    onAt: (name) => nav.reading(name, place?.scene.id ?? null),
    jump: (name) => ctx.jump?.(name, place?.scene.id) ?? false,
    assign: entry ? (anchor) => placeInStory(ctx, entry, anchor) : null,
  }) : null;
  if (bar) root.prepend(bar.el);
  else noStoryBar();

  // Unity's report (it comes after the page, and with each sync) can place more conversations: drawn again then, unless
  // something is being written (the next page has it)
  if (outline) {
    const order = (o) => JSON.stringify([o.scenes.map((s) => [s.sections, s.descriptions]), o.loose]);
    const was = order(outline);
    const onUnity = () => {
      if (!root.contains(nav.el)) return removeEventListener("gpsw:unity", onUnity);
      if (main.contains(document.activeElement) && document.activeElement.closest(".rich, input, textarea")) return;
      if (order(storyOutline(data)) !== was) dispatchEvent(new HashChangeEvent("hashchange"));
    };
    addEventListener("gpsw:unity", onUnity);
  }

  const chain = entry && whole && !place ? chainOf(data, entry.data.name) : [];
  if (place && (whole || !entry)) sceneView(main, ctx, { place, opened: asked ? null : entry, startLine: line, bar });
  else if (chain.length > 1) sceneView(main, ctx, { chain, opened: entry, startLine: line, bar });
  else if (conversations && item) {
    conversationView(main, ctx, entry?.file.name ?? item, line);
    bar?.show(() => new Map([[entry.data.name, main.querySelector(".script") ?? main]]));
  } else contentView(main, ctx);
}

export function localePicker(ctx) {
  const select = h("select.input.locale", { onchange: () => ctx.setLocale(select.value) },
    ctx.data.project.locales.map((l) => h("option", { value: l.code, selected: l.code === ctx.locale }, l.name + (l.code === ctx.data.project.sourceLocale ? " (source)" : ""))));
  return select;
}
