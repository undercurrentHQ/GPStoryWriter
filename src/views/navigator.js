// The list on the left: the project's pages, and the conversations: by story scene in reading order ("Story"), or by
// group. Games without story scenes have only the groups.
import { h, fail } from "../dom.js";
import { newConversation } from "../conversations.js";
import { importFlow } from "../importer.js";
import { chainIndex, listOrder, firstWords } from "../chains.js";
import { sceneTitle, sceneHref, convHref } from "../outline.js";
import { menu, ask, confirm } from "../pickers.js";
import { listDrag } from "./list-drag.js";

const LIST_KEY = "gpsw.list";
const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));
let keep = null;     // after a drop the list comes back as it was: { open: story scene ids, scroll }

// here: { name, scene } of the open conversation (scene: a story scene's id). Returns { el, reading(name, sceneId) }.
export function navigator(ctx, pages, outline, here) {
  const { data, base, section, item } = ctx;
  const src = data.project.sourceLocale;
  const el = h("nav.side");
  for (const [id, label] of pages) {
    el.append(h(`a.side-link${section === id && !(item && id === "conversations") ? ".active" : ""}`, { href: `${base}/${id}` }, label));
  }

  let byStory = !!outline && localStorage.getItem(LIST_KEY) !== "groups";
  let at = here;
  const filter = h("input.input.search", { type: "search", placeholder: "Find a conversation…  (Ctrl+K: anything)" });
  const tree = h("div.conv-tree");
  const tabs = outline ? h("div.list-tabs", { role: "group", "aria-label": "How the conversations are listed" },
    [["story", "Story"], ["groups", "Groups"]].map(([id, label]) => h("button.list-tab", { type: "button", dataset: { id }, title: id === "story" ? "By story scene, in reading order" : "By conversation group (Unity's folders)", onclick: () => {
      byStory = id === "story";
      localStorage.setItem(LIST_KEY, id);
      draw();
    } }, label))) : null;

  // In the story list the title comes first (a dim name and first words without one); in a group the name does.
  function linkText(name, number) {
    const conv = data.byName.get(name).data;
    if (number == null) return [name, conv.title ? h("span.conv-title", ` ${conv.title}`) : null];
    return [h("span.conv-number", number), conv.title ? conv.title : [name, h("span.conv-title", ` ${firstWords(conv, ctx.locale, src)}`)]];
  }
  const words = (name) => { const c = data.byName.get(name).data; return `${name} ${c.title ?? ""} ${firstWords(c, ctx.locale, src)}`.toLowerCase(); };
  const hint = (name) => { const { title } = data.byName.get(name).data; return title ? `${title} (${name})` : name; };
  function link(name, scene, number, index = "") {
    return h("a.conv-link", { href: convHref(base, data, outline, name, scene), title: hint(name),
      dataset: { conv: name, scene: scene ?? "", number: number ?? "", index, find: words(name) }, draggable: byStory && ctx.locale === src ? "true" : null,
      onclick: (e) => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && ctx.jump?.(name, scene)) e.preventDefault(); } },
      linkText(name, number));
  }
  const group = (cls, open, summary, ...rest) => h(`details.group${cls}`, { open }, h("summary", summary), ...rest);

  function storyList() {
    return [...outline.scenes.map((s) => group(".story-group", s.id === here?.scene || !!keep?.open.includes(s.id),
      [h("a.scene-link-name", { href: sceneHref(base, s.id), dataset: { scene: s.id }, title: `Open the whole scene (${s.id})` }, h("span.conv-number", s.number), sceneTitle(data, s, ctx.locale)), h("span.dim", ` ${s.sections.length || ""}`)],
      s.sections.map((n, i) => link(n, s.id, `${s.number}.${i + 1}`, String(i))),
      s.descriptions.length ? group(".desc-group", s.descriptions.includes(here?.name), h("span.dim", `Descriptions ${s.descriptions.length}`), s.descriptions.map((n) => link(n, s.id, ""))) : null)),
    outline.loose.length ? group(".loose-group", outline.loose.includes(here?.name) || !!keep?.open.includes(""), [h("span.warn", "Not placed yet"), h("span.dim", ` ${outline.loose.length}`)], outline.loose.map((n) => link(n, null, ""))) : null].filter(Boolean);
  }

  function groupList() {
    // every group, empty ones too (so they can be renamed or deleted), in the project's order
    const groups = new Map(data.project.scenes.map((s) => [s.value, []]));
    for (const c of data.conversations) (groups.get(c.data.scene) ?? groups.set(c.data.scene, []).get(c.data.scene)).push(c);
    const index = outline?.index ?? chainIndex(data);
    return [...groups].map(([value, unordered]) => {
      const list = listOrder(data, unordered, index);
      const name = data.sceneNames.get(value) ?? String(value);
      const known = data.project.scenes.find((s) => s.value === value);
      return group("", list.some((c) => c.data.name === at?.name), [name, h("span.dim", ` ${list.length}`),
        known ? h("button.mini.faint.group-menu", { type: "button", title: "Rename or delete this group", "aria-label": `${name} group menu`,
          onclick: (e) => { e.preventDefault(); e.stopPropagation(); groupMenu(ctx, known, list.length, e.currentTarget).catch(fail); } }, "⋯") : null],
      list.map((c) => link(c.data.name, null, null)));
    });
  }

  function search() {
    const q = filter.value.trim().toLowerCase();
    const show = (details) => {
      let any = !!q && !!details.querySelector(":scope > summary .scene-link-name")?.textContent.toLowerCase().includes(q);
      const whole = any;
      for (const a of details.children) {
        if (a.matches(".conv-link")) { a.hidden = !!q && !whole && !a.dataset.find.includes(q); any ||= !a.hidden; }
        else if (a.matches("details")) any = show(a) || any;
      }
      details.hidden = !!q && !any;
      if (q) details.open = any;
      return any;
    };
    for (const details of tree.children) show(details);
  }
  filter.addEventListener("input", search);

  function draw() {
    for (const b of tabs?.children ?? []) b.setAttribute("aria-pressed", String((b.dataset.id === "story") === byStory));
    tree.replaceChildren(...(byStory ? storyList() : groupList()));
    if (filter.value) search();
    mark(true);
  }

  // The section being read; the list scrolls to it (the page doesn't).
  let still = 0;     // after a drop: until when the list keeps its place
  function mark(center = false) {
    let on = null;
    for (const a of tree.querySelectorAll(".conv-link")) {
      const is = a.dataset.conv === at?.name && (!byStory || !at.scene || a.dataset.scene === at.scene);
      a.classList.toggle("active", is);
      if (is) on = a;
    }
    for (const a of tree.querySelectorAll(".scene-link-name")) a.classList.toggle("on", a.dataset.scene === at?.scene);
    const target = on?.offsetParent ? on : tree.querySelector(".scene-link-name.on");
    if (!target?.offsetParent || performance.now() < still) return;
    const box = el.getBoundingClientRect();
    const r = target.getBoundingClientRect();
    if (center) el.scrollTop += r.top - box.top - el.clientHeight / 2;
    else if (r.top < box.top + 30) el.scrollTop += r.top - box.top - 60;
    else if (r.bottom > box.bottom - 30) el.scrollTop += r.bottom - box.bottom + 60;
  }

  const retitled = (e) => {
    if (!el.isConnected) return removeEventListener("gpsw:titled", retitled);
    const name = e.detail.data.name;
    for (const a of tree.querySelectorAll(".conv-link")) if (a.dataset.conv === name) {
      a.replaceChildren(...h("i", linkText(name, byStory ? a.dataset.number : null)).childNodes);
      a.dataset.find = words(name);
      a.title = hint(name);
    }
  };
  addEventListener("gpsw:titled", retitled);

  const openGroup = data.byName.get(here?.name)?.data.scene;
  el.append(h("div.side-head", "Conversations",
    h("button.mini.new-conv", { type: "button", title: "New conversation", onclick: () => newConversation(ctx, openGroup) }, "＋ New"),
    h("button.mini.new-conv", { type: "button", title: "Import conversations (the Notion export) or titles from a file", onclick: () => importFlow(ctx) }, "⇩ Import")),
  ...(tabs ? [tabs] : []), filter, tree);
  if (outline) listDrag(ctx, outline, tree, () => {
    keep = { scroll: el.scrollTop, open: [...tree.querySelectorAll(":scope > details[open]")].map((g) => g.querySelector(".scene-link-name")?.dataset.scene ?? "") };
    reload();
  });
  const scroll = keep?.scroll;
  if (keep) still = performance.now() + 3000;
  draw();
  keep = null;
  requestAnimationFrame(() => { if (scroll == null) mark(true); else el.scrollTop = scroll; });     // once it is on the page
  return { el, reading(name, scene) { at = { name, scene }; mark(); } };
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
  reload();
}

async function deleteGroup(ctx, group) {
  const p = ctx.data.project;
  if (ctx.data.conversations.some((c) => c.data.scene === group.value)) return;
  if (!(await confirm("Delete the group", `Delete the empty group “${group.name}”?`, "Delete", true))) return;
  // its id counters stay in project.json, so a group made later with the same number never reuses an id
  p.scenes.splice(p.scenes.indexOf(group), 1);
  ctx.data.sceneNames.delete(group.value);
  ctx.session.projectChanged();
  reload();
}
