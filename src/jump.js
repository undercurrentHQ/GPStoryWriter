// Ctrl+K: one box to jump to any conversation, line, character, flag, state, location, item, mini game, story scene,
// signal or page by name (or a line by its id or its text).
import { h } from "./dom.js";
import { hasPage, isOther } from "./project.js";
import { gameLists, gameSections, listPage, entriesOf, oneOf } from "./game-lists.js";
import { storyOutline, placeOf, numberOf, sceneTitle, sceneHref } from "./outline.js";

let getCtx = null;
let installed = false;

export function installJump(ctxGetter) {
  getCtx = ctxGetter;
  if (installed) return;
  installed = true;
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k" && getCtx?.()) {
      e.preventDefault();
      openJump(getCtx());
    }
  });
}

const PAGES = [["conversations", "Overview"], ["story", "Story scenes"], ["stages", "Stages"], ["locations", "Locations"], ["characters", "Characters"], ["cutins", "Cut-ins"],
  ["minigames", "Mini games"], ["flags", "Flags & states"], ["signals", "Signals"], ["search", "Search"], ["map", "Story map"], ["text", "UI text"],
  ["translate", "Translation"], ["sounds", "Sounds"], ["items", "Items"], ["marks", "Marks"]];

function entries(ctx) {
  const { data, base, locale } = ctx;
  const p = data.project;
  const name = (key) => data.text(key, locale) ?? data.text(key, p.sourceLocale);
  const page = (section, find) => ({ href: `${base}/${section}`, find });
  const list = [];
  for (const [id, label] of PAGES) if (hasPage(p, id)) list.push({ kind: "Page", label, ...page(id) });
  for (const [id, label] of gameSections(data)) list.push({ kind: "Page", label, ...page(id) });
  for (const l of gameLists(data)) for (const e of entriesOf(data, l.key)) list.push({ kind: oneOf(l)[0].toUpperCase() + oneOf(l).slice(1), label: e.id, ...page(listPage(l.key), e.id) });
  const outline = storyOutline(data);
  for (const s of outline?.scenes ?? []) list.push({ kind: "Scene page", label: sceneTitle(data, s, locale), sub: `${s.number} · ${s.id}`, href: sceneHref(base, s.id) });
  const number = (name) => { const at = placeOf(outline, name); return at ? numberOf(at) : ""; };
  for (const c of data.conversations) list.push({ kind: "Conversation", label: c.data.name, sub: [number(c.data.name), c.data.title, data.sceneNames.get(c.data.scene)].filter(Boolean).join(" · "), href: `${base}/conversations/${encodeURIComponent(c.file.name)}` });
  for (const c of p.characters) list.push({ kind: "Character", label: c.id, sub: name(c.id), ...page("characters", c.id) });
  for (const f of p.flags) list.push({ kind: "Flag", label: f.name, ...page("flags", f.name) });
  for (const s of p.states) list.push({ kind: "State", label: s.category, sub: s.values.join(", "), ...page("flags", s.category) });
  const places = !isOther(p);
  for (const l of places ? p.locations ?? [] : []) list.push({ kind: "Location", label: l.id, ...page("locations", l.id) });
  for (const s of p.stages ?? []) {
    list.push({ kind: "Stage", label: s.id, href: `${base}/stages/${s.id}` });
    for (const o of s.objects ?? []) list.push({ kind: o.kind ?? "Object", label: o.id, sub: s.id, href: `${base}/stages/${s.id}` });
  }
  for (const i of p.items ?? []) list.push({ kind: "Item", label: i.id, ...page("items", i.id) });
  for (const g of places ? p.miniGames ?? [] : []) list.push({ kind: "Mini game", label: g.id, ...page("minigames", g.id) });
  for (const s of places ? p.storyScenes ?? [] : []) list.push({ kind: "Story scene", label: s.id, ...page("story", s.id) });
  for (const s of p.signals ?? []) list.push({ kind: "Signal", label: s.name, ...page("signals", s.name) });
  return list;
}

// Lines whose id is the query, or whose text contains it (the current language, then the source).
function lineHits(ctx, q, max) {
  const { data, base, locale } = ctx;
  const src = data.project.sourceLocale;
  const id = /^#?\d+$/.test(q) ? Number(q.replace("#", "")) : null;
  const lower = q.toLowerCase();
  const out = [];
  const visit = (list, c) => {
    for (const n of list ?? []) {
      if (out.length >= max) return;
      for (const holder of [n, n.header].filter(Boolean)) {
        if (holder.lineId == null) continue;
        const text = holder.text?.[locale] || holder.text?.[src] || "";
        if (id != null ? holder.lineId === id : q.length >= 2 && text.toLowerCase().includes(lower)) {
          out.push({ kind: "Line", label: text.replace(/\[[^\]]*\]/g, "").slice(0, 90) || `(line ${holder.lineId})`, sub: `${c.data.name} · ${holder.lineId}`,
            href: `${base}/conversations/${encodeURIComponent(c.file.name)}/${holder.lineId}` });
        }
      }
      for (const o of n.options ?? []) {
        if (o.lineId != null && (id != null ? o.lineId === id : q.length >= 2 && (o.text?.[locale] || o.text?.[src] || "").toLowerCase().includes(lower))) {
          out.push({ kind: "Choice", label: (o.text?.[locale] || o.text?.[src] || "").slice(0, 90), sub: `${c.data.name} · ${o.lineId}`, href: `${base}/conversations/${encodeURIComponent(c.file.name)}/${o.lineId}` });
        }
        visit(o.body, c);
      }
      for (const k of n.cases ?? []) visit(k.body, c);
    }
  };
  for (const c of data.conversations) visit(c.data.body, c);
  return out;
}

function score(e, q) {
  const l = e.label.toLowerCase();
  const s = (e.sub ?? "").toLowerCase();
  if (l === q) return 0;
  if (l.startsWith(q)) return 1;
  if (l.includes(q)) return 2;
  if (s.includes(q)) return 3;
  // letters in order ("sw2" → SealWindow2)
  let i = 0;
  for (const ch of l) if (ch === q[i]) i++;
  return i === q.length ? 4 : null;
}

function openJump(ctx) {
  document.querySelector(".jump")?.remove();
  const all = entries(ctx);
  const input = h("input.input.jump-input", { type: "search", placeholder: "Jump to a conversation, line id or text, character, flag, location…", autocomplete: "off" });
  const list = h("div.jump-list");
  let hits = [];
  let at = 0;
  const box = h("dialog.jump", h("div.jump-box", input, list, h("p.hint.small", "↑↓ to pick · Enter to go · Esc to close")));

  const draw = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) hits = all.filter((e) => e.kind === "Page");
    else {
      hits = all.map((e) => [e, score(e, q)]).filter(([, s]) => s != null).sort((a, b) => a[1] - b[1] || a[0].label.length - b[0].label.length).slice(0, 30).map(([e]) => e);
      hits.push(...lineHits(ctx, input.value.trim(), 40 - hits.length));
    }
    at = Math.min(at, Math.max(0, hits.length - 1));
    list.replaceChildren(...hits.map((e, i) => h(`a.jump-item${i === at ? ".on" : ""}`, { href: e.href, onclick: (ev) => { ev.preventDefault(); go(e); } },
      h("span.jump-kind", e.kind), h("span.jump-label", e.label), e.sub ? h("span.dim", " ", e.sub) : null)));
    if (!hits.length) list.append(h("p.dim", "Nothing found."));
    list.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  };
  const close = () => { box.close(); box.remove(); };
  const go = (e) => {
    close();
    if (location.hash === e.href) dispatchEvent(new HashChangeEvent("hashchange"));
    else location.hash = e.href;
    if (e.find) reveal(e.find);
  };
  input.addEventListener("input", () => { at = 0; draw(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      at = (at + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % Math.max(hits.length, 1);
      draw();
    } else if (e.key === "Enter" && hits[at]) {
      e.preventDefault();
      go(hits[at]);
    }
  });
  box.addEventListener("close", () => box.remove());
  box.addEventListener("click", (e) => e.target === box && close());
  document.body.append(box);
  box.showModal();
  draw();
}

// After the page draws: scroll to the first card or row showing this name, and flash it.
export function reveal(name, tries = 0) {
  setTimeout(() => {
    const main = document.querySelector(".main");
    if (!main) return;
    let found = null;
    for (const el of main.querySelectorAll("input, select")) if (el.value === name) { found = el; break; }
    if (!found) {
      const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent.trim() === name && !n.parentElement.closest(".scene-grid")) { found = n.parentElement; break; }
    }
    if (!found) return tries < 5 ? reveal(name, tries + 1) : null;
    const target = found.closest(".card, tr, li, details, .row, .flag-row") ?? found;
    target.closest("details")?.setAttribute("open", "");
    target.scrollIntoView({ block: "center" });
    target.classList.add("flash");
    setTimeout(() => target.classList.remove("flash"), 1800);
  }, 120);
}
