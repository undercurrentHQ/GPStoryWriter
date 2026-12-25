// The bar at the top of a conversation's page: the whole story from start to end, a segment per story scene, filled up
// to the spot being read, with the story scenes before and after.
import { h, fail } from "../dom.js";
import { pick } from "../pickers.js";
import { lineCount } from "../chains.js";
import { numberOf, sceneTitle, sectionLabel, nextScenes, prevScene, sceneHref, convHref } from "../outline.js";

const clamp = (x) => Math.min(1, Math.max(0, x));

// Everything that sticks sits below the page's header and this bar: their heights, for the styles.
let watcher = null;
function heights(bar) {
  const root = document.documentElement;
  const set = () => {
    const header = document.querySelector("header.top");
    root.style.setProperty("--head", getComputedStyle(header).position === "sticky" ? `${header.offsetHeight}px` : "0px");
    root.style.setProperty("--bar", bar?.isConnected ? `${bar.offsetHeight}px` : "0px");
  };
  watcher?.disconnect();
  document.body.classList.toggle("has-story-bar", !!bar);
  watcher = new ResizeObserver(set);
  watcher.observe(document.querySelector("header.top"));
  if (bar) watcher.observe(bar);
  set();
}
export const noStoryBar = () => heights(null);

// place: { scene, index } or null (in no story scene). onAt(name): the section being read changed. assign(anchor): puts it in one.
export function storyBar(ctx, outline, place, { name, onAt = () => {}, jump = null, assign = null }) {
  const { data } = ctx;
  const src = data.project.sourceLocale;
  const scene = place?.scene ?? null;
  const title = (s) => sceneTitle(data, s, ctx.locale);
  const go = (href) => { if (location.hash === href) dispatchEvent(new HashChangeEvent("hashchange")); else location.hash = href; };
  let at = name;
  let rows = () => new Map();
  let hovered = null;

  // story scenes that are alternatives of one chapter share a column
  const columns = [];
  for (const s of outline.scenes) {
    const last = columns.at(-1);
    if (last && s.scene.branchGroup && last[0].scene.branchGroup === s.scene.branchGroup) last.push(s);
    else columns.push([s]);
  }
  const weight = (s) => Math.max(s.lines, 1);
  const width = (col) => Math.max(...col.map(weight));
  const total = columns.reduce((n, col) => n + width(col), 0);
  const mine = columns.findIndex((col) => col.includes(scene));
  const passed = columns.slice(0, Math.max(mine, 0)).reduce((n, col) => n + width(col), 0);

  const fill = h("i.story-fill");
  const head = h("i.story-head");
  const track = h("div.story-track", { role: "progressbar", "aria-label": "How far into the story this is", "aria-valuemin": "0", "aria-valuemax": "100" },
    columns.map((col, k) => h("div.story-col", { style: { "--w": String(width(col)) } }, col.map((s) => {
      const seg = h(`a.story-seg${mine >= 0 && k < mine ? ".done" : ""}${s === scene ? ".here" : ""}`, { href: sceneHref(ctx.base, s.id), tabindex: "-1", "aria-label": `${s.number} · ${title(s)}`,
        onpointerenter: () => { hovered = s; words(); }, onpointerleave: () => { hovered = null; words(); } }, s === scene ? [fill, head] : null);
      return seg;
    }))));

  const middle = h("button.story-now", { type: "button", title: "Go to a section or a story scene", onclick: () => (scene || !assign ? choose() : assign(middle)).catch?.(fail) });
  const percent = h("span.story-percent");

  const side = (cls, list, arrow, what) => {
    const [s] = list;
    if (!s) return h(`span.story-side.${cls}`);
    const label = [h("span.story-arrow", arrow), h("span.story-side-name", `${s.number} · ${title(s)}`)];
    if (cls === "next") label.reverse();
    const words = `${what}: ${list.map((x) => `${x.number} · ${title(x)}`).join(" or ")}`;
    return list.length === 1 ? h(`a.story-side.${cls}`, { href: sceneHref(ctx.base, s.id), title: words, "aria-label": words }, label)
      : h(`button.story-side.${cls}`, { type: "button", title: words, "aria-label": words, onclick: async (e) => {
        const id = await pick(e.currentTarget, { title: what, items: list.map((x) => ({ value: x.id, label: `${x.number} · ${title(x)}` })) });
        if (id) go(sceneHref(ctx.base, id));
      } }, label);
  };
  const before = scene ? prevScene(data, outline, scene) : null;
  const el = h("div.story-bar",
    h("div.story-words", side("prev", before ? [before] : [], "‹", "The story scene before"), middle, percent, side("next", scene ? nextScenes(data, outline, scene) : [], "›", "The next story scene")),
    track);

  async function choose() {
    const sections = (scene?.sections ?? []).map((n, i) => ({ value: `s:${n}`, group: `In ${title(scene)}`, icon: `${scene.number}.${i + 1}`, label: sectionLabel(data.byName.get(n).data, ctx.locale, src), hint: n }));
    const value = await pick(middle, { title: "Go to", search: true, placeholder: "Find a section or a story scene…", current: `s:${at}`,
      items: [...sections, ...outline.scenes.map((s) => ({ value: `c:${s.id}`, group: "The whole story", icon: String(s.number), label: title(s) }))] });
    if (!value) return;
    const v = value.slice(2);
    if (value[0] === "c") go(sceneHref(ctx.base, v));
    else if (!jump?.(v)) go(convHref(ctx.base, data, outline, v, scene.id));
  }

  function words() {
    const of = ` of ${outline.scenes.length}`;
    if (hovered && hovered !== scene) return middle.replaceChildren(h("span.dim", `${hovered.number}${of} · `), h("span.story-scene", title(hovered)));
    if (!scene) return middle.replaceChildren(h("span.warn", "Not placed in the story yet"), assign ? h("span.story-section", " · put it in a story scene…") : "");
    const i = scene.sections.indexOf(at);
    const conv = data.byName.get(at)?.data;
    middle.replaceChildren(h("span.dim", `${scene.number}${of} · `), h("span.story-scene", title(scene)),
      conv ? h("span.story-section", h("span.story-into", " › "), `${i >= 0 ? numberOf({ scene, index: i }) + " " : ""}${sectionLabel(conv, ctx.locale, src)}`) : "");
  }

  // Where the page is being read: a line below everything that sticks, sliding to the bottom of the window over the
  // last screenful, so the end of the page is the end of the scene.
  function measure() {
    if (!scene) return;
    const shown = rows();
    const max = document.documentElement.scrollHeight - innerHeight;
    const slide = max > 0 ? clamp((scrollY - Math.max(0, max - innerHeight)) / Math.min(max, innerHeight)) : 1;
    const top = el.getBoundingClientRect().bottom + 100;
    const line = top + (innerHeight - top) * slide;
    const first = scene.sections.findIndex((n) => shown.has(n));
    let done = 0;
    let now = null;
    scene.sections.forEach((n, i) => {
      const lines = Math.max(1, lineCount(data.byName.get(n)?.data ?? { body: [] }));
      const r = shown.get(n)?.getBoundingClientRect();
      if (r) {
        done += lines * (r.height ? clamp((line - r.top) / r.height) : 1);
        if (!now || r.top <= line) now = n;
      } else if (first < 0 || i < first) done += lines;
    });
    const all = scene.sections.reduce((n, name) => n + Math.max(1, lineCount(data.byName.get(name)?.data ?? { body: [] })), 0);
    const part = first < 0 || !all ? 0 : clamp(done / all);
    fill.style.width = head.style.left = `${part * 100}%`;
    const pc = Math.round(((passed + part * width(columns[mine])) / total) * 100);
    percent.textContent = `${pc} %`;
    track.setAttribute("aria-valuenow", pc);
    if (now && now !== at) { at = now; words(); onAt(at); }
  }

  let queued = false;
  const later = () => {
    if (!el.isConnected) { removeEventListener("scroll", later); removeEventListener("resize", later); return; }
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; measure(); });
  };
  addEventListener("scroll", later, { passive: true });
  addEventListener("resize", later);
  const retitled = () => (el.isConnected ? words() : removeEventListener("gpsw:titled", retitled));
  addEventListener("gpsw:titled", retitled);

  words();
  return {
    el,
    // rows(): section name → its element on the page
    show(fn) { rows = fn; heights(el); measure(); onAt(at); },
    measure,
    at: () => at,
  };
}
