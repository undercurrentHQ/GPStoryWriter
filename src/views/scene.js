// A whole scene on one page: conversations that follow each other in one line (chains.js), each a titled section that
// folds, edited in place by the conversation editor, with an outline to jump between them.
import { h, fail } from "../dom.js";
import { conversationView, formatBar, KEYS_HINT } from "./conversation.js";
import { localePicker } from "./project.js";
import { playConversation } from "./player.js";
import { conversationStarts } from "../places.js";
import { isOther } from "../project.js";
import { chainOf, delayOf, firstWords, lineCount } from "../chains.js";
import { setWholeScene, addSection, changeDelay, scenePhone, lastChange, undoChange } from "../sections.js";

export function sceneView(root, ctx, opened, chain, startLine = null) {
  const { data } = ctx;
  const src = data.project.sourceLocale;
  const translating = ctx.locale !== src;
  const folded = (data.foldedSections ??= new Set());     // conversation names; kept while the game is open
  if (startLine) folded.delete(opened.data.name);
  let names = chain;
  let views = [];
  let active = null;
  let timer = null;
  let watcher = null;

  const entryOf = (name) => data.byName.get(name);
  const label = (conv) => conv.title || firstWords(conv, ctx.locale, src) || conv.name;

  function head() {
    const lines = names.reduce((n, name) => n + lineCount(entryOf(name).data), 0);
    const button = (cls, text, title, onclick) => h(`button.btn.small-btn${cls}`, { type: "button", title, onclick }, text);
    const undo = lastChange(data);
    const allFolded = names.every((n) => folded.has(n));
    return h("div.page-head",
      h("div", h("h1", `${names[0]} → ${names.at(-1)}`),
        h("p.muted", `${data.sceneNames.get(entryOf(names[0]).data.scene) ?? ""} · ${names.length} sections · ${lines} lines`)),
      h("div.head-actions",
        button(".primary", "▶ Play", "Play the scene from its first section", () => playConversation(ctx, entryOf(names[0]))),
        undo && !translating ? button(".scene-undo", "↶ Undo", `Undo ${undo.label}`, () => undoChange(ctx).catch(fail)) : null,
        button("", allFolded ? "Unfold all" : "Fold all", "Show or hide what the sections say", () => {
          for (const n of names) if (allFolded) folded.delete(n); else folded.add(n);
          draw();
        }),
        translating ? null : button("", "📱 Phone…", "Which sections are a phone chat, and whose", (e) => scenePhone(ctx, names, e.currentTarget, draw).catch(fail)),
        button("", "One section", "Open only the section you are in", () => {
          const hash = `${ctx.base}/conversations/${encodeURIComponent(current().file.name)}`;
          setWholeScene(false);
          if (location.hash === hash) dispatchEvent(new HashChangeEvent("hashchange"));
          else location.hash = hash;
        }),
        localePicker(ctx)));
  }

  // The section being written in, or else the one at the top of the window.
  function current() {
    if (active) return active.entry;
    const at = views.findLast((v) => v.root.getBoundingClientRect().top < 160);
    return at?.entry ?? opened;
  }

  function outline() {
    return h("details.scene-outline", { open: matchMedia("(min-width: 980px)").matches },
      h("summary", "Sections"),
      h("ol", names.map((name) => {
        const conv = entryOf(name).data;
        return h("li", { dataset: { name } }, h("button.outline-link", { type: "button", title: name, onclick: () => jump(name) },
          h(`span${conv.title ? "" : ".dim"}`, label(conv)), conv.phone ? " 📱" : null));
      })));
  }

  function jump(name) {
    const v = views.find((x) => x.entry.data.name === name);
    if (!v) return;
    if (folded.delete(name)) v.render();
    v.root.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  // Between two sections: the time the game waits, and a place to add one.
  function between(i) {
    const entry = entryOf(names[i]);
    const next = names[i + 1];
    const add = translating ? null : h("button.mini", { type: "button", title: "Add a section here", onclick: () => addSection(ctx, entry).catch(fail) }, "＋ Section");
    if (!next) return translating ? null : h("div.scene-link", add);
    const seconds = delayOf(data, entry.data, next);
    return h("div.scene-link", { dataset: { after: names[i] } },
      translating ? h("span.dim", `↓ ${seconds} s`) : h("button.mini", { type: "button", title: `The game waits this long, then starts ${next}. Click to change it.`, onclick: () => changeDelay(ctx, entry, next, draw).catch(fail) }, `↓ after ${seconds} s`),
      add);
  }

  // Something in a section changed: the scene is drawn again when its links did, else the places after it are updated.
  function changed(typing) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!root.isConnected) return;
      const now = data.byName.has(names[0]) ? chainOf(data, current().data.name) : [];
      if (now.join() !== names.join()) return now.length > 1 ? draw(now) : dispatchEvent(new HashChangeEvent("hashchange"));
      root.querySelector(".scene-undo")?.toggleAttribute("disabled", !lastChange(data));
      for (const el of root.querySelectorAll(".scene-link[data-after]")) {
        const i = names.indexOf(el.dataset.after);
        el.replaceWith(between(i));
      }
      titled();
      if (isOther(data.project)) return;
      const starts = conversationStarts(data);
      for (const v of views) v.placed(starts);
    }, typing ? 900 : 60);
  }

  function titled() {
    for (const li of root.querySelectorAll(".scene-outline li")) {
      const conv = entryOf(li.dataset.name)?.data;
      if (conv) li.querySelector("button").replaceChildren(h(`span${conv.title ? "" : ".dim"}`, label(conv)), conv.phone ? " 📱" : "");
    }
  }

  function draw(list = names) {
    names = Array.isArray(list) ? list : names;
    const y = scrollY;
    const was = active?.entry;
    active = null;
    views = [];
    const sections = h("div.scene-sections");
    root.replaceChildren(...[
      head(),
      translating ? h("p.translate-note", "Translating: the source text is shown above each line; only the text can change here.") : null,
      h("div.scene-page", h("div.scene-main", formatBar(data.project, () => active), sections, translating ? null : h("p.hint.keys", KEYS_HINT)), outline()),
    ].filter(Boolean));
    names.forEach((name, i) => {
      const entry = entryOf(name);
      const el = h("section.scene-section", { dataset: { name } });
      sections.append(el);
      const view = conversationView(el, ctx, entry.file.name, entry === opened ? startLine : null, {
        index: i, total: names.length,
        folded: () => folded.has(name),
        toggle: () => { if (!folded.delete(name)) folded.add(name); },
        active: (api) => api === active,
        activate: (api) => { active = api; },
        changed, titled,
        views: () => views,
      });
      views.push(view);
      if (entry === was) active = view;
      const link = between(i);
      if (link) sections.append(link);
    });
    startLine = null;
    scrollTo(0, y);
    watch();
  }

  // The outline shows which section is being read.
  function watch() {
    watcher?.disconnect();
    watcher = new IntersectionObserver(() => {
      if (!root.isConnected) return watcher.disconnect();
      const at = views.findLast((v) => v.root.getBoundingClientRect().top < 200) ?? views[0];
      for (const li of root.querySelectorAll(".scene-outline li")) li.classList.toggle("on", li.dataset.name === at.entry.data.name);
    }, { rootMargin: "-190px 0px 0px 0px", threshold: [0, 0.01, 0.1, 0.5, 1] });
    for (const v of views) watcher.observe(v.root);
  }

  draw();
  // opened at one section: go to it (a line scrolls there by itself)
  if (opened.data.name !== names[0] && !location.hash.match(/\/conversations\/[^/]+\/\d+$/) && !history.state?.scrollY) {
    requestAnimationFrame(() => views.find((v) => v.entry === opened)?.root.scrollIntoView({ block: "start" }));
  }
}
