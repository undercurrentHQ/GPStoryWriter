// A game's project: the navigator on the left, the chosen page on the right.
import { h, $, fail, setCrumbs } from "../dom.js";
import * as google from "../google.js";
import { loadProject, indexProject, SAMPLE } from "../project.js";
import { createSession } from "../session.js";
import { newConversation } from "../conversations.js";
import { importFlow } from "../importer.js";
import { conversationView } from "./conversation.js";
import { contentView } from "./content.js";
import { loadUnityReport, watchUnityReport } from "../unity.js";
import { installJump } from "../jump.js";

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
  ["story", "Story scenes"],
  ["map", "Story map"],
  ["characters", "Characters"],
  ["locations", "Locations"],
  ["items", "Items"],
  ["minigames", "Mini games"],
  ["flags", "Flags & states"],
  ["signals", "Signals"],
  ["sounds", "Sounds"],
  ["text", "UI text"],
  ["translate", "Translation"],
];

export function projectView(root, { folderId, section = "conversations", item, line }) {
  if (folderId !== SAMPLE && !google.isSignedIn() && !(current?.folderId === folderId)) {
    root.append(h("section.card.narrow", h("p", "Sign in to open this game."),
      h("button.btn.primary", { type: "button", onclick: () => google.signIn("consent").then(() => dispatchEvent(new HashChangeEvent("hashchange")), fail) }, "Sign in with Google")));
    return;
  }

  if (current?.folderId === folderId) {
    render(root, current.data, section, item, line);
    return;
  }

  const progress = h("p.muted", "Opening…");
  root.append(h("section.card.narrow", progress));
  loadProject(folderId, (done, total) => (progress.textContent = `Opening… ${done} / ${total} conversations`))
    .then(async (loaded) => {
      if (current?.session && current.session.pending) await current.session.flush().catch(() => {});
      const data = indexProject(loaded);
      const session = createSession(data);
      current = { folderId, data, session };
      session.onState((state, error) => {
        if (current?.session === session && !$("#sync").hidden) showSync(session);
      });
      await session.restoreDrafts();
      root.replaceChildren();
      render(root, current.data, section, item, line);
      loadUnityReport(data).then(() => dispatchEvent(new Event("gpsw:unity")), () => {});
      watchUnityReport(data);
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
    data, base, section, item, session: current.session,
    locale: data.project.locales.some((l) => l.code === locale) ? locale : data.project.sourceLocale,
    setLocale(code) {
      localStorage.setItem(LOCALE_KEY, code);
      dispatchEvent(new HashChangeEvent("hashchange"));
    },
  };

  const main = h("div.main");
  root.append(h("div.layout", navigator(ctx), main));
  installJump(() => (root.isConnected ? ctx : null));

  if (section === "conversations" && item) conversationView(main, ctx, item, line);
  else contentView(main, ctx);
}

function navigator(ctx) {
  const { data, base, section, item } = ctx;
  const nav = h("nav.side");
  for (const [id, label] of SECTIONS) {
    nav.append(h(`a.side-link${section === id && !item ? ".active" : ""}`, { href: `${base}/${id}` }, label));
  }

  // conversations, grouped by scene
  const filter = h("input.input.search", { type: "search", placeholder: "Find a conversation…  (Ctrl+K: anything)" });
  const tree = h("div.conv-tree");
  const groups = new Map();
  for (const c of data.conversations) {
    const scene = data.sceneNames.get(c.data.scene) ?? String(c.data.scene);
    if (!groups.has(scene)) groups.set(scene, []);
    groups.get(scene).push(c);
  }
  for (const [scene, list] of groups) {
    const details = h("details.group", { open: list.some((c) => c.file.name === item) },
      h("summary", scene, h("span.dim", ` ${list.length}`)),
      list.map((c) => h(`a.conv-link${c.file.name === item ? ".active" : ""}`, { href: `${base}/conversations/${encodeURIComponent(c.file.name)}`, dataset: { name: c.data.name.toLowerCase() } }, c.data.name)));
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

export function localePicker(ctx) {
  const select = h("select.input.locale", { onchange: () => ctx.setLocale(select.value) },
    ctx.data.project.locales.map((l) => h("option", { value: l.code, selected: l.code === ctx.locale }, l.name + (l.code === ctx.data.project.sourceLocale ? " (source)" : ""))));
  return select;
}
