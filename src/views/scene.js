// Conversations read one after another on one page, each a titled section that folds, edited in place by the conversation
// editor: a story scene (all of its conversations in reading order, outline.js), or in a game without story scenes the
// conversations that follow each other in one line (chains.js).
import { h, fail } from "../dom.js";
import { conversationView, formatBar, KEYS_HINT } from "./conversation.js";
import { localePicker } from "./project.js";
import { playConversation, playStory } from "./player.js";
import { conversationStarts } from "../places.js";
import { isOther } from "../project.js";
import { chainOf, delayOf, lineCount } from "../chains.js";
import { storyOutline, numberOf, sceneTitle, sectionLabel, whyStarts, nextScenes, prevScene, sceneHref, convHref } from "../outline.js";
import { setWholeScene, addSection, changeDelay, scenePhone, lastChange, undoChange, moveSection, moveRun, takeOut } from "../sections.js";

const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));
const capital = (t) => t[0].toUpperCase() + t.slice(1);

// place: { scene } in the outline, or chain: names. opened: the conversation asked for (null: the top of the page).
export function sceneView(root, ctx, { place = null, chain = null, opened = null, startLine = null, bar = null }) {
  const { data } = ctx;
  const src = data.project.sourceLocale;
  const translating = ctx.locale !== src;
  const folded = (data.foldedSections ??= new Set());     // conversation names; kept while the game is open
  if (opened && startLine) folded.delete(opened.data.name);
  let outline = ctx.outline;
  let scene = place?.scene ?? null;
  let names = scene ? scene.sections : chain;
  let views = [];
  let descriptions = [];      // the views of the scene's descriptions, once unfolded
  let active = null;
  let timer = null;

  const entryOf = (name) => data.byName.get(name);
  const label = (name) => sectionLabel(entryOf(name).data, ctx.locale, src);
  const number = (name) => (scene ? numberOf({ scene, index: names.indexOf(name) }) : String(names.indexOf(name) + 1));
  const runOf = (name) => scene?.runs.find((r) => r.includes(name)) ?? names;
  // two sections in one line: the first starts the second itself
  const linked = (a, b) => { const run = runOf(a); return !!b && run[run.indexOf(a) + 1] === b; };

  function head() {
    const lines = names.reduce((n, name) => n + lineCount(entryOf(name).data), 0);
    const button = (cls, text, title, onclick) => h(`button.btn.small-btn${cls}`, { type: "button", title, onclick }, text);
    const undo = lastChange(data);
    const allFolded = names.every((n) => folded.has(n));
    const count = `${names.length} section${names.length === 1 ? "" : "s"} · ${lines} line${lines === 1 ? "" : "s"}`;
    const opening = scene?.scene.openingTextKey?.key ? data.text(scene.scene.openingTextKey.key, ctx.locale) : null;
    return h("div.page-head",
      h("div", h("h1", scene ? `${scene.number} · ${sceneTitle(data, scene, ctx.locale)}` : label(names[0])),
        h("p.muted", scene ? count : `${data.sceneNames.get(entryOf(names[0]).data.scene) ?? ""} · ${count}`,
          opening ? ` · opens with the text “${opening}”` : "")),
      h("div.head-actions",
        button(".primary", "▶ Play", "Play the scene from its first section", () => (scene ? playStory(ctx, { scene: scene.id }) : playConversation(ctx, entryOf(names[0])))),
        undo && !translating ? button(".scene-undo", "↶ Undo", `Undo ${undo.label}`, () => undoChange(ctx).catch(fail)) : null,
        names.length ? button("", allFolded ? "Unfold all" : "Fold all", "Show or hide what the sections say", () => {
          for (const n of names) if (allFolded) folded.delete(n); else folded.add(n);
          draw();
        }) : null,
        translating || !names.length ? null : button("", "📱 Phone…", "Which sections are a phone chat, and whose", (e) => scenePhone(ctx, names, e.currentTarget, draw).catch(fail)),
        names.length ? button("", "One section", "Open only the section you are in", () => {
          const hash = convHref(ctx.base, data, outline, current().data.name, scene?.id);
          setWholeScene(false);
          if (location.hash === hash) reload();
          else location.hash = hash;
        }) : null,
        localePicker(ctx)));
  }

  // The section being written in, or else the one being read.
  const current = () => active?.entry ?? entryOf(bar?.at() ?? names[0]) ?? opened;

  // Goes to a section of this page. False: it isn't on it.
  function jump(name, smooth = true) {
    if (scene?.descriptions.includes(name)) root.querySelector(".scene-descriptions").open = true;
    const v = viewOf(name);
    if (!v || !root.isConnected) return false;
    if (folded.delete(name)) v.render();
    v.root.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "instant" });
    return true;
  }
  function viewOf(name) {
    if (scene?.descriptions.includes(name)) drawDescriptions();
    return [...views, ...descriptions].find((v) => v.entry.data.name === name);
  }

  // Between two sections: the time the game waits or what starts the next one, and a place to add one.
  function between(i) {
    const entry = entryOf(names[i]);
    const next = names[i + 1];
    const add = translating ? null : h("button.mini", { type: "button", title: `Add a section that plays right after ${names[i]}`, onclick: () => addSection(ctx, entry).catch(fail) }, "＋ Section");
    if (!next) return translating ? null : h("div.scene-link", { dataset: { after: names[i] } }, add);
    if (!linked(names[i], next)) return h("div.scene-link.scene-gap", { dataset: { after: names[i] } }, why(next, "Then "), add);
    const seconds = delayOf(data, entry.data, next);
    return h("div.scene-link", { dataset: { after: names[i] } },
      translating ? h("span.dim", `↓ ${seconds} s`) : h("button.mini", { type: "button", title: `The game waits this long, then starts ${next}. Click to change it.`, onclick: () => changeDelay(ctx, entry, next, draw).catch(fail) }, `↓ after ${seconds} s`),
      add);
  }
  function why(name, lead = "") {
    const w = whyStarts(data, outline, { scene, index: names.indexOf(name) }, name);
    const text = lead && w.text.startsWith("the player") ? lead + w.text : capital(w.text);
    return h("span.why", { title: w.title }, h("span.why-icon", w.icon), " ", text);
  }

  // What moves a section: inside its line it changes the game; a whole line moves only in the tool's reading order.
  function moves(name) {
    const entry = entryOf(name);
    const run = runOf(name);
    const i = run.indexOf(name);
    const step = (d) => {
      const [icon, way] = d < 0 ? ["↑", "up"] : ["↓", "down"];
      if (run[i + d]) return { icon, label: `Move the section ${way}`, hint: scene ? "Changes the order in the game" : undefined, run: () => moveSection(ctx, entry, d) };
      if (!scene) return { icon, label: `Move the section ${way}`, disabled: true };
      const k = scene.runs.indexOf(run);
      const fixed = scene.runs[0].includes(scene.scene.opening);
      const [a, b] = [Math.min(k, k + d), Math.max(k, k + d)];
      return { icon, label: d < 0 ? "Show it earlier" : "Show it later", hint: `Only the reading order here: the game starts it as before${run.length > 1 ? `. ${run.length} linked sections move together` : ""}`,
        disabled: a < 0 || b >= scene.runs.length || (fixed && a === 0), run: () => moveRun(ctx, scene, run, d, entry) };
    };
    return [step(-1), step(1), scene && entry.data.storyScene === scene.id ? { icon: "⏏", label: "Take it out of this story scene", run: () => takeOut(ctx, entry) } : null];
  }

  // Something in a section changed: drawn again when that changed the sections or their order, else what is said between
  // them and the places after it are updated.
  function changed(typing) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!root.isConnected) return;
      if (scene) {
        const now = storyOutline(data);
        const same = now?.scenes.find((s) => s.id === scene.id);
        if (!same || same.sections.join() !== names.join() || same.runs.length !== scene.runs.length) return reload();
        ctx.outline = outline = now;
        scene = same;
      } else {
        const now = data.byName.has(names[0]) ? chainOf(data, current().data.name) : [];
        if (now.join() !== names.join()) return reload();
      }
      root.querySelector(".scene-undo")?.toggleAttribute("disabled", !lastChange(data));
      for (const el of root.querySelectorAll(".scene-link[data-after]")) el.replaceWith(between(names.indexOf(el.dataset.after)) ?? "");
      root.querySelector(".next-panel")?.replaceWith(nextPanel());
      bar?.measure();
      if (isOther(data.project)) return;
      const starts = conversationStarts(data);
      for (const v of [...views, ...descriptions]) v.placed(starts);
    }, typing ? 900 : 60);
  }

  function section(name, startLine_, list) {
    const el = h("section.scene-section", { dataset: { name } });
    const at = names.indexOf(name);
    const view = () => {
      const v = conversationView(el, ctx, entryOf(name).file.name, startLine_, {
        number: at < 0 ? "" : number(name), next: at < 0 ? null : names[at + 1] ?? null, last: at === names.length - 1, scene: scene?.id ?? null,
        folded: () => folded.has(name),
        toggle: () => { if (!folded.delete(name)) folded.add(name); },
        active: (api) => api === active,
        activate: (api) => { active = api; },
        moves: () => (at < 0 ? [] : moves(name)),
        changed,
        views: () => [...views, ...descriptions],
      });
      list.push(v);
      return v;
    };
    return { el, view };
  }

  // What the player can click just to read: not part of the way through the story, so folded away at the end.
  function descriptionsPanel() {
    if (!scene?.descriptions.length) return null;
    const n = scene.descriptions.length;
    return h("details.scene-descriptions", { ontoggle: (e) => { if (e.target === e.currentTarget && e.currentTarget.open) drawDescriptions(); } },
      h("summary", `${n} description${n === 1 ? "" : "s"}`, h("span.dim", " · what the player can click to read here")), h("div.scene-sections"));
  }
  function drawDescriptions() {
    const box = root.querySelector(".scene-descriptions > .scene-sections");
    if (!box || box.children.length) return;
    for (const name of scene.descriptions) {
      const s = section(name, name === opened?.data.name ? startLine : null, descriptions);
      box.append(s.el);
      s.view();
    }
  }

  // The way on, always there: the story scenes that can come next, or the end.
  function nextPanel() {
    const next = nextScenes(data, outline, scene);
    const before = prevScene(data, outline, scene);
    const card = (s, cls, text) => h(`a.next-card${cls}`, { href: sceneHref(ctx.base, s.id) }, h("span.dim", text), h("b", `${s.number} · ${sceneTitle(data, s, ctx.locale)}`));
    return h("nav.next-panel", { "aria-label": "Other story scenes" },
      before ? card(before, ".before", "← Before") : h("span"),
      h("div.next-cards", next.length ? next.map((s) => card(s, ".after", next.length > 1 ? "Next, one of" : "Next →")) : h("span.next-card.end", h("b", scene.scene.endings?.length || scene.number === outline.scenes.length ? "The end of the story" : "Nothing follows it yet"))));
  }

  function draw() {
    const y = scrollY;
    const was = active?.entry;
    active = null;
    views = [];
    descriptions = [];
    const box = h("div.scene-sections");
    root.replaceChildren(...[
      head(),
      translating ? h("p.translate-note", "Translating: the source text is shown above each line; only the text can change here.") : null,
      names.length ? formatBar(data.project, () => active) : h("p.muted", "No conversation is in this story scene yet. Set its opening on the ", h("a", { href: `${ctx.base}/story` }, "Story scenes"), " page, or open a conversation under “Not placed yet” on the left and put it here."),
      box, descriptionsPanel(), scene ? nextPanel() : null, translating || !names.length ? null : h("p.hint.keys", KEYS_HINT),
    ].filter(Boolean));
    if (scene && names.length && scene.scene.opening !== names[0]) box.append(h("div.scene-link.scene-gap", why(names[0])));
    names.forEach((name, i) => {
      const s = section(name, name === opened?.data.name ? startLine : null, views);
      box.append(s.el);
      const view = s.view();
      if (view.entry === was) active = view;
      const link = between(i);
      if (link) box.append(link);
    });
    scrollTo(0, y);
    bar?.show(() => new Map(views.map((v) => [v.entry.data.name, v.root])));
  }

  ctx.jump = (name, sceneId) => (!scene || !sceneId || sceneId === scene.id) && jump(name);
  draw();
  // opened at one section: go to it (a line scrolls there by itself)
  if (opened && !history.state?.scrollY && (startLine || opened.data.name !== names[0])) {
    if (startLine) viewOf(opened.data.name) && jump(opened.data.name, false);
    else requestAnimationFrame(() => jump(opened.data.name, false));
  }
  startLine = null;
}
