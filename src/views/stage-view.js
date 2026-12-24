// A stage as the player shows it: Unity's picture of the map, its things where the story puts them, the player, and what
// stage directions do (walks, emotes, camera moves). One unit is Unity's; y is up. player.js decides what a click does.
import { h } from "../dom.js";
import { placesOf, positionsOf, pickUpOf, PLAYER } from "../markers.js";
import { mapOf } from "../maps.js";

const VIEW = 40;             // units across, as GP's camera shows (orthographic size 11.25, 16:9)
const SPEED = 9;             // units a second
const LONGEST_WALK = 2.5;    // seconds
const EMOTES = { Surprise: "!", Question: "?", Dots: "…" };
const ICONS = { Door: "🚪", Area: "▦", Object: "💬" };
const len = (n) => `calc(var(--u) * ${n})`;

// game: { later(ms), whenMet(when), taken(stageId, objectId), use(object, place), walkTo(x, y) }
export function stageView({ data }, game) {
  const layer = h("div.pl-world");
  const el = h("div.pl-map", { hidden: true, onclick: (e) => {
    if (!free || e.target.closest(".pl-thing")) return;
    const r = el.getBoundingClientRect();
    const u = r.width / viewWidth();
    e.stopPropagation();
    game.walkTo(camera.x + (e.clientX - r.left - r.width / 2) / u, camera.y - (e.clientY - r.top - r.height / 2) / u);
  } }, layer);
  let stage = null, places = [], map = null, area = null, free = false, whole = false;
  let actors = new Map();      // id → { el, x, y, box, rule }
  let you = null;
  let camera = { x: 0, y: 0, on: null };   // on: what it looks at instead of the player

  const viewWidth = () => (whole && area ? Math.max(area.w, (area.h * 16) / 9) : VIEW);

  function put(a, x, y, seconds = 0) {
    a.x = x;
    a.y = y;
    const s = a.el.style;
    s.transition = seconds ? `left ${seconds}s linear, top ${seconds}s linear` : "none";
    s.left = len(x + (a.box?.x ?? 0));
    s.top = len(-(y + (a.box ? a.box.y + a.box.h : 0)));
    s.zIndex = String(Math.round(5000 - y * 10));
  }

  const limit = (v, from, size, half) => (size <= half * 2 ? from + size / 2 : Math.min(from + size - half, Math.max(from + half, v)));
  function look(x, y, seconds = 0, ease = "ease-in-out") {
    const w = viewWidth();
    camera.x = area ? limit(x, area.x, area.w, w / 2) : x;
    camera.y = area ? limit(y, area.y, area.h, (w * 9) / 32) : y;
    el.style.setProperty("--u", `calc(100cqw / ${w})`);
    layer.style.transition = seconds ? `transform ${seconds}s ${ease}` : "none";
    layer.style.transform = `translate(calc(50cqw - var(--u) * ${camera.x}), calc(28.125cqw + var(--u) * ${camera.y}))`;
  }
  const lookAtPlayer = (seconds = 0, ease) => you && look(you.x, you.y, seconds, ease);

  // Where a marker is now (someone may have walked); null: not on this stage.
  function at(id) {
    if (id === PLAYER) return you;
    return actors.get(id) ?? places.find((q) => q.id === id) ?? null;
  }

  function show(s, { startPoint = null, near = null } = {}) {
    stage = s;
    layer.replaceChildren();
    actors = new Map();
    you = null;
    el.hidden = !s;
    if (!s) return;
    places = placesOf(data, s);
    map = mapOf(data, s.id);
    const xs = places.map((q) => q.x), ys = places.map((q) => q.y);
    area = map ?? (places.length ? { x: Math.min(...xs) - 6, y: Math.min(...ys) - 6, w: Math.max(...xs) - Math.min(...xs) + 12, h: Math.max(...ys) - Math.min(...ys) + 12 } : null);
    if (area) {
      const at = { left: len(area.x), top: len(-(area.y + area.h)), width: len(area.w), height: len(area.h) };
      layer.append(map ? h("img.pl-map-picture", { src: map.image, alt: "", draggable: false, style: at }) : h("div.pl-map-picture.none", { style: at }));
    }
    for (const q of places) {
      if (!ICONS[q.kind]) continue;
      const box = map?.things?.[q.id] ?? null;
      const o = (s.objects ?? []).find((x) => x.id === q.id) ?? null;
      const a = { place: q, object: o, box, rule: null };
      a.el = h(`button.pl-thing${box ? "" : ".icon"}`, { type: "button", title: q.id, "aria-label": q.id,
        onclick: (e) => { e.stopPropagation(); if (free) game.use(o, q); } },
        box ? h("img", { src: box.image, alt: "", draggable: false }) : [ICONS[q.kind], h("span", q.id)]);
      if (box) Object.assign(a.el.style, { width: len(box.w), height: len(box.h) });
      put(a, q.x, q.y);
      actors.set(q.id, a);
      layer.append(a.el);
    }
    const points = places.filter((q) => q.kind === "StartPoint");
    const beside = near && places.find((q) => q.id === near);
    const start = beside ? { x: beside.x + 1.5, y: beside.y } : points.find((q) => q.id === startPoint) ?? points[0] ?? places[0] ?? { x: 0, y: 0 };
    you = { el: h("div.pl-you", { title: "The player" }), box: { x: -0.5, y: 0, w: 1, h: 2.1 } };
    put(you, start.x, start.y);
    layer.append(you.el);
    camera.on = null;
    lookAtPlayer();
    draw(false);
  }

  // What the story says now: who is there, and where.
  function draw(isFree) {
    free = isFree;
    el.classList.toggle("free", free);
    for (const [id, a] of actors) {
      const o = a.object;
      const pickUp = pickUpOf(o, a.place);
      a.el.hidden = (!!o?.visibleWhen && !game.whenMet(o.visibleWhen)) || (!!pickUp && game.taken(stage.id, id));
      const usable = a.place.kind === "Door" || !o?.when || game.whenMet(o.when);
      const says = !!pickUp || !!(o && (o.rules?.length || o.default || o.locked || o.to || o.toDoor));
      a.el.classList.toggle("silent", !usable || !says);
      a.el.tabIndex = free && usable && says ? 0 : -1;
      const rule = positionsOf(o, a.place).find((r) => game.whenMet(r.when)) ?? null;
      if (rule === a.rule) continue;    // don't pull back someone who has walked since
      a.rule = rule;
      const to = rule ? places.find((q) => q.id === rule.at) : a.place;
      if (to) put(a, to.x, to.y);
    }
  }

  // Seconds it takes.
  function walk(id, x, y) {
    const a = id === PLAYER ? you : actors.get(id);
    if (!a) return 0;
    const seconds = Math.min(LONGEST_WALK, Math.hypot(x - a.x, y - a.y) / SPEED);
    put(a, x, y, seconds);
    if (a === you && !camera.on) lookAtPlayer(seconds, "linear");
    return seconds;
  }

  async function emote(id, name) {
    const a = at(id);
    if (!a) return;
    const top = a.y + (a.box ? a.box.y + a.box.h : 1);
    const bubble = h("div.pl-emote", { title: name, style: { left: len(a.x), top: len(-top - 0.3) } }, EMOTES[name] ?? name);
    layer.append(bubble);
    await game.later(1200);
    bubble.remove();
  }

  function camTo(id, seconds) {
    const a = at(id);
    if (!a) return;
    camera.on = id;
    look(a.x, a.y, seconds);
  }
  function camBack(seconds) {
    if (!camera.on) return;
    camera.on = null;
    lookAtPlayer(seconds);
  }

  function setWhole(on) {
    whole = on;
    const a = camera.on ? at(camera.on) : you;
    if (a) look(a.x, a.y, 0.3);
  }

  return { el, show, draw, at, walk, emote, camTo, camBack, setWhole, movePlayer(x, y) { put(you, x, y); camera.on = null; lookAtPlayer(); } };
}
