// A stage as the player shows it: Unity's picture of the map, its things where the story puts them with their names above
// them, people walking with their own pictures around what is solid, and what stage directions do (walks, emotes, camera
// moves). One unit is Unity's; y is up. player.js decides what using a thing does.
import { h } from "../dom.js";
import { placesOf, positionsOf, pickUpOf, PLAYER } from "../markers.js";
import { mapOf, showPicture } from "../maps.js";
import { lookOfLibrary, playerLook, personOf, frameAfter } from "../looks.js";
import { FOOT, moved, touches, step, findWay } from "../ground.js";

const VIEW = 40;             // units across, as GP's camera shows (orthographic size 11.25, 16:9)
const SPEED = 5.6;           // units a second, until Unity says
const LONGEST_WALK = 4;      // seconds; farther goes faster
const EMOTES = { Surprise: "!", Question: "?", Dots: "…" };
const BEHIND = 1.9;           // units between people who follow the player
const PATROL = 3;             // units a second, as GP's NPC
const ICONS = { Door: "🚪", Area: "▦", Object: "💬" };
const WAYS = { Up: [0, 1], Down: [0, -1], Left: [-1, 0], Right: [1, 0] };
const OPPOSITE = { Up: "Down", Down: "Up", Left: "Right", Right: "Left" };
const KEYS = { ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", KeyW: "Up", KeyS: "Down", KeyA: "Left", KeyD: "Right" };
const DOOR_STEP = 2.5;       // how far in front of a door one arrives by it (DoorController.ArrivalOffset)
const len = (n) => `calc(var(--u) * ${n})`;
const facingOf = (dx, dy) => (Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "Right" : "Left") : dy > 0 ? "Up" : "Down");

// game: { later(ms), whenMet(when), taken(stageId, objectId), use(object, place), tell(object, place) → what using it does }
// look: who walks, instead of the player. preview: only a place to walk; nothing on it can be used.
export function stageView({ data }, game, { look = null, preview = false } = {}) {
  const layer = h("div.pl-world");
  const tags = h("div.pl-tags");
  const el = h("div.pl-map", { hidden: true, onclick: (e) => {
    if (!free || e.target.closest(".pl-thing, .pl-tag")) return;
    const r = el.getBoundingClientRect();
    const u = r.width / viewWidth();
    e.stopPropagation();
    walk(PLAYER, camera.x + (e.clientX - r.left - r.width / 2) / u, camera.y - (e.clientY - r.top - r.height / 2) / u, true);
  } }, layer, tags);
  const unityPlayer = data.unityLooks?.player ?? null;
  const foot = unityPlayer?.foot ?? FOOT;
  const arm = unityPlayer?.reach ? { far: unityPlayer.reach[0], wide: unityPlayer.reach[1] } : { far: 1.14, wide: 0.2 };   // GP's selector
  const speed = unityPlayer?.speed > 0 ? unityPlayer.speed : SPEED;

  let stage = null, places = [], map = null, area = null, free = false, whole = false, named = true;
  let actors = new Map();      // id → { el, x, y, box, rule, facing, way, person, solids, zones, tag }
  let you = null;
  let camera = { x: 0, y: 0, on: null, move: null };   // on: what it looks at instead of the player; move: on its way there
  let near = null;             // what the player can use where they stand
  let entered = new Set();     // areas, once a visit
  let refused = new Set();     // doors, until the player has left them
  const held = [];             // directions, the newest last
  let limits = null;           // what the camera never leaves
  let bubbles = 0;             // emotes on show
  let trail = [];              // where the player walked, for who follows
  const company = new Map();   // who follows: id → { place, object, home, look, standing }

  const viewWidth = () => (whole && area ? Math.max(area.w, (area.h * 16) / 9) : VIEW);

  // ---- Where everyone is ----

  function put(a, x, y) {
    a.x = x;
    a.y = y;
    place(a);
  }
  function place(a) {
    const b = a.box, s = a.el.style;
    s.left = len(a.x + (b?.x ?? 0));
    s.top = len(-(a.y + (b ? b.y + b.h : 0)));
    s.zIndex = String(Math.round(50000 - (a.y + (b?.y ?? 0)) * 100));
  }
  const boxesAt = (a, boxes) => (boxes ?? []).map((b) => moved(b, a));
  const shapesOf = (a) => {
    const own = [...boxesAt(a, a.zones), ...boxesAt(a, a.solids)];
    if (own.length) return own;
    return [a.box && !a.person ? moved([a.box.x, a.box.y, a.box.w, a.box.h], a) : [a.x - 0.7, a.y - 0.7, 1.4, 1.4]];
  };
  const solidFor = (who) => [...(map?.walls ?? []), ...[...actors.values()].filter((a) => a !== who && !a.el.hidden && !a.follows).flatMap((a) => boxesAt(a, a.solids))];
  const footOf = (a) => (a === you ? foot : a.solids?.[0] ?? foot);

  // Walks are a matter of time, so nobody is late when the browser draws seldom.
  function settle(now = performance.now()) {
    for (const a of everyone()) {
      if (!a.way) continue;
      let far = ((now - a.way.from) / 1000) * a.way.speed;
      let i = 1;
      for (; i < a.way.points.length; i++) {
        const p = a.way.points[i - 1], q = a.way.points[i], long = Math.hypot(q.x - p.x, q.y - p.y);
        if (long > 0.001) a.facing = facingOf(q.x - p.x, q.y - p.y);
        if (far < long) { put(a, p.x + ((q.x - p.x) * far) / long, p.y + ((q.y - p.y) * far) / long); break; }
        far -= long;
      }
      if (i < a.way.points.length) continue;
      const end = a.way.points.at(-1);
      a.way = null;
      put(a, end.x, end.y);
    }
  }
  const everyone = () => (you ? [...actors.values(), you] : [...actors.values()]);

  // Where a marker is now (someone may have walked); null: not on this stage.
  function at(id) {
    settle();
    if (id === PLAYER) return you;
    return actors.get(id) ?? places.find((q) => q.id === id) ?? null;
  }

  // Around what is in the way. No way: straight there as a stage direction, as near as it goes by a click. Seconds it takes.
  function walk(id, x, y, near = false) {
    settle();
    const a = id === PLAYER ? you : actors.get(id);
    if (!a) return 0;
    a.route = a.follows = null;
    company.delete(id);
    const found = findWay(solidFor(a), footOf(a), a, { x, y });
    return go(a, found.reached || near ? found.points : [{ x, y }]);
  }
  function go(a, points, pace = 0) {
    a.way = null;
    if (!points.length) return 0;
    const all = [{ x: a.x, y: a.y }, ...points];
    let long = 0;
    for (let i = 1; i < all.length; i++) long += Math.hypot(all[i].x - all[i - 1].x, all[i].y - all[i - 1].y);
    if (long < 0.01) return 0;
    const fast = pace || Math.max(speed, long / LONGEST_WALK);
    a.way = { points: all, from: performance.now(), speed: fast };
    return long / fast;
  }

  // ---- Using things ----

  // What is right in front of the player.
  function reach() {
    const [dx, dy] = WAYS[you.facing];
    return [you.x + dx * arm.far - arm.wide, you.y + dy * arm.far - arm.wide, arm.wide * 2, arm.wide * 2];
  }
  const isAt = (a, box) => shapesOf(a).some((b) => touches(b, box));

  // The player walks up to a thing and faces it (into an area, onto a door). Seconds it takes.
  function approach(id) {
    settle();
    const a = actors.get(id);
    if (!a || !you) return 0;
    const shapes = shapesOf(a);
    const x0 = Math.min(...shapes.map((b) => b[0])), y0 = Math.min(...shapes.map((b) => b[1]));
    const x1 = Math.max(...shapes.map((b) => b[0] + b[2])), y1 = Math.max(...shapes.map((b) => b[1] + b[3]));
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2 - foot[1] - foot[3] / 2;
    const cy0 = (y0 + y1) / 2;
    const ground = [you.x + foot[0], you.y + foot[1], foot[2], foot[3]];
    if (a.place.kind !== "Object") return isAt(a, ground) || (a.place.kind === "Door" && isAt(a, reach())) ? 0 : walk(PLAYER, cx, cy, true);
    if (isAt(a, reach())) { you.way = null; return 0; }
    // from the side with the shortest way, as close as what is in the way lets them
    const boxes = solidFor(you);
    const isFree = (x, y) => !boxes.some((b) => touches(b, [x + foot[0] - 0.06, y + foot[1] - 0.06, foot[2] + 0.12, foot[3] + 0.12]));
    const sides = {
      Up: (t, k) => [cx + k * (x1 - x0), y0 + t - arm.far], Down: (t, k) => [cx + k * (x1 - x0), y1 - t + arm.far],
      Right: (t, k) => [x0 + t - arm.far, cy0 + k * (y1 - y0)], Left: (t, k) => [x1 - t + arm.far, cy0 + k * (y1 - y0)],
    };
    let best = null;
    for (const [facing, place] of Object.entries(sides)) {
      const spot = [0.05, 0.25, 0.45, 0.65, -0.1].flatMap((t) => [0, -0.35, 0.35].map((k) => place(t, k))).find(([x, y]) => isFree(x, y));
      if (!spot) continue;
      const found = findWay(boxes, foot, you, { x: spot[0], y: spot[1] });
      const long = found.points.reduce((sum, p, i, all) => sum + Math.hypot(p.x - (all[i - 1] ?? you).x, p.y - (all[i - 1] ?? you).y), 0);
      if (found.reached && (!best || long < best.long)) best = { facing, points: found.points, long };
    }
    const seconds = best ? go(you, best.points) : walk(PLAYER, cx, cy, true);
    const facing = best?.facing ?? facingOf(a.x - you.x, a.y - you.y);
    if (!seconds) you.facing = facing;
    else game.later(seconds * 1000).then(() => { settle(); if (!you.way) you.facing = facing; }).catch(() => {});
    return seconds;
  }

  const use = (a) => {
    you.way = null;
    held.length = 0;
    if (a.route) {      // stops to talk, and goes on after
      settle();
      a.way = null;
      a.waits = true;
      a.facing = facingOf(you.x - a.x, you.y - a.y);
    }
    if (a.place.kind === "Area") entered.add(a.place.id);
    if (a.place.kind === "Door") refused.add(a.place.id);
    game.use(a.object, a.place);
  };
  const canUse = (a) => !a.el.hidden && a.usable && a.says;

  // What happens by walking, as in the game: areas and touched pick-ups, and doors walked into the right way.
  function meet(moving) {
    const ground = [you.x + foot[0], you.y + foot[1], foot[2], foot[3]], front = reach();
    near = null;
    let nearest = Infinity;
    for (const [id, a] of actors) {
      if (a.place.kind === "Door") {
        if (!isAt(a, front) && !isAt(a, ground)) { refused.delete(id); continue; }
        if (refused.has(id) || !canUse(a) || moving !== (map?.doors?.[id] ?? moving) || !moving) continue;
        return use(a);
      }
      if (!canUse(a)) continue;
      if (a.place.kind === "Area") {
        if (entered.has(id) || !isAt(a, ground)) continue;
        return use(a);
      }
      if (pickUpOf(a.object, a.place)?.onTouch) { if (isAt(a, ground)) return use(a); continue; }
      if (!isAt(a, front)) continue;
      const far = Math.hypot(a.x - you.x, a.y - you.y);
      if (far < nearest) { nearest = far; near = a; }
    }
  }

  // ---- Every frame ----

  const limit = (v, from, size, half) => (size <= half * 2 ? from + size / 2 : Math.min(from + size - half, Math.max(from + half, v)));
  function aim(now) {
    const w = viewWidth();
    const to = (camera.on && (actors.get(camera.on) ?? (camera.on === PLAYER ? you : places.find((q) => q.id === camera.on)))) || you;
    if (!to) return;
    const inside = whole ? area : limits;
    let x = inside ? limit(to.x, inside.x, inside.w, w / 2) : to.x, y = inside ? limit(to.y, inside.y, inside.h, (w * 9) / 32) : to.y;
    if (camera.move) {
      const t = Math.min(1, (now - camera.move.from) / camera.move.ms), k = t * t * (3 - 2 * t);
      x = camera.move.x + (x - camera.move.x) * k;
      y = camera.move.y + (y - camera.move.y) * k;
      if (t >= 1) camera.move = null;
    }
    camera.x = x;
    camera.y = y;
    el.style.setProperty("--u", `calc(100cqw / ${w})`);
    layer.style.transform = `translate(calc(50cqw - var(--u) * ${x}), calc(28.125cqw + var(--u) * ${y}))`;
  }
  const glide = (seconds) => { camera.move = seconds > 0 ? { x: camera.x, y: camera.y, from: performance.now(), ms: seconds * 1000 } : null; };

  function drawPerson(a, now, isMoving) {
    const p = a.person, box = p?.box();
    if (!box) return;
    if (a.box !== box) {
      a.box = box;
      Object.assign(a.el.style, { width: len(box.w), height: len(box.h) });
      a.el.replaceChildren(a.canvas = h("canvas"));
      a.el.classList.add("person");
      place(a);
    }
    let action = p.set.actions.find((x) => x.id === (isMoving ? p.moving : p.still));
    if (!isMoving) a.since = null;
    else a.since ??= now;
    let i = isMoving ? Math.floor(((now - a.since) / 1000) * action.speed) % action.frames : 0;
    // an action waits for the end of a walk (and its picture), and the next walk ends it
    if (a.act && isMoving) { if (a.act.from != null) a.act = null; }
    else if (a.act && p.imageAt(a.act.action.id, a.facing, 0)) {
      a.act.from ??= now;
      const frame = frameAfter(a.act.action, (now - a.act.from) / 1000);
      if (frame == null) a.act = null;
      else { action = a.act.action; i = frame; }
    }
    const img = p.imageAt(action.id, a.facing, i);
    if (!img || img === a.shown) return;
    a.shown = img;
    // a bigger picture is bigger on the map too: on the same ground, in the middle
    const like = p.imageAt(p.still, "Down", 0) ?? img;
    a.canvas.style.width = `${(img.naturalWidth / like.naturalWidth) * 100}%`;
    a.canvas.style.height = `${(img.naturalHeight / like.naturalHeight) * 100}%`;
    a.canvas.width = img.naturalWidth;
    a.canvas.height = img.naturalHeight;
    a.canvas.getContext("2d").drawImage(img, 0, 0);
  }

  // The names stand over all pictures, above their things, inside the view and beside each other.
  function drawTags() {
    const W = el.clientWidth, H = el.clientHeight, u = W / viewWidth();
    tags.hidden = !free || !named;
    if (tags.hidden) return;
    const placed = [];
    const seen = [];
    for (const a of actors.values()) {
      if (!a.tag) continue;
      const b = a.box ?? a.area ?? { x: -0.5, y: -0.5, w: 1, h: 1 };
      const left = W / 2 + (a.x + b.x - camera.x) * u, top = H / 2 - (a.y + b.y + b.h - camera.y) * u;
      a.tag.hidden = !canUse(a) || (a.place.kind === "Area" && entered.has(a.place.id)) || left > W || left + b.w * u < 0 || top > H || top + b.h * u < 0;
      a.tag.classList.toggle("near", a === near);
      if (!a.tag.hidden) seen.push({ a, x: left + (b.w * u) / 2, y: top });
    }
    for (const t of seen.sort((p, q) => (q.a === near) - (p.a === near) || q.y - p.y)) {
      const w = t.a.tag.offsetWidth, ht = t.a.tag.offsetHeight;
      const isFree = (x, y) => !placed.some((q) => x < q.x + q.w + 2 && q.x < x + w + 2 && y < q.y + q.h + 2 && q.y < y + ht + 2);
      // the free place nearest to right above its thing
      let best = null;
      for (const dx of [0, -0.4, 0.4, -0.8, 0.8]) for (let k = 0; k < 13; k++) {
        const x = Math.min(Math.max(t.x - w / 2 + dx * w, 3), W - w - 3);
        const y = Math.min(Math.max(t.y - ht - 2 + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * ht * 0.5, 3), H - ht - 3);
        const far = Math.hypot(x + w / 2 - t.x, y + ht - t.y);
        if ((!best || far < best.far) && isFree(x, y)) best = { x, y, far };
      }
      const { x, y } = best ?? { x: Math.max(t.x - w / 2, 3), y: Math.max(t.y - ht - 2, 3) };
      placed.push({ x, y, w, h: ht });
      t.a.tag.style.transform = `translate(${x}px, ${y}px)`;
    }
  }

  // By themselves: between their points, and after the player.
  function wander(seconds) {
    for (const a of actors.values()) {
      if (!a.route || a.way || a.waits || a.el.hidden) continue;
      const to = places.find((q) => q.id === a.route.ids[a.route.next]);
      if (to) go(a, findWay(solidFor(a), footOf(a), a, to).points, a.route.speed);
      // there and back again
      const { ids, next } = a.route;
      if (next + a.route.by < 0 || next + a.route.by >= ids.length) {
        if (!a.route.loop) { a.route = null; continue; }
        a.route.by = -a.route.by;
      }
      if (ids.length > 1) a.route.next = next + a.route.by;
    }
    const end = trail.at(-1);
    if (!end || Math.hypot(end.x - you.x, end.y - you.y) > 0.1) trail.push({ x: you.x, y: you.y });
    if (trail.length > 400) trail.splice(0, 100);
    let behind = 0;
    for (const a of actors.values()) {
      a.moves = false;
      if (!a.follows) continue;
      behind += BEHIND;
      let left = behind, i = trail.length - 1;
      while (i > 0 && left > 0) { left -= Math.hypot(trail[i].x - trail[i - 1].x, trail[i].y - trail[i - 1].y); i--; }
      const to = trail[i], dx = to.x - a.x, dy = to.y - a.y, far = Math.hypot(dx, dy);
      if (left > 0 || far < 0.05) continue;     // not far enough away yet
      const step = Math.min(far, speed * (far > 3 ? 1.7 : 1.15) * seconds);
      a.facing = facingOf(dx, dy);
      a.moves = true;
      put(a, a.x + (dx / far) * step, a.y + (dy / far) * step);
    }
  }

  let running = false, last = 0;
  function run() {
    if (running) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(tick);
  }
  function tick(now) {
    if (!el.isConnected) { running = false; return; }
    requestAnimationFrame(tick);
    if (!you) return;
    const seconds = Math.min(0.1, Math.max(0, now - last) / 1000);
    last = now;
    const from = { x: you.x, y: you.y };
    settle();
    let moving = you.way ? you.facing : null;
    const dx = free ? Math.sign(held.reduce((n, d) => n + WAYS[d][0], 0)) : 0, dy = free ? Math.sign(held.reduce((n, d) => n + WAYS[d][1], 0)) : 0;
    if (dx || dy) {
      you.way = null;
      const far = (speed * seconds) / Math.hypot(dx, dy);
      const to = step(solidFor(you), foot, you, dx * far, dy * far);
      put(you, to.x, to.y);
      moving = you.facing = facingOf(dx, dy);
    }
    if (!preview) wander(seconds);
    if (free && !preview) meet(moving ?? (you.x !== from.x || you.y !== from.y ? you.facing : null));
    aim(now);
    for (const a of everyone()) drawPerson(a, now, a.way || a.moves ? true : a === you && !!(dx || dy));
    drawTags();
  }

  // ---- The stage ----

  function show(s, { startPoint = null, near: beside = null } = {}) {
    stage = s;
    layer.replaceChildren();
    tags.replaceChildren();
    actors = new Map();
    you = near = null;
    entered = new Set();
    refused = new Set();
    camera.on = camera.move = null;
    el.hidden = !s;
    if (!s) return;
    places = placesOf(data, s);
    map = mapOf(data, s.id);
    const xs = places.map((q) => q.x), ys = places.map((q) => q.y);
    area = map ?? (places.length ? { x: Math.min(...xs) - 6, y: Math.min(...ys) - 6, w: Math.max(...xs) - Math.min(...xs) + 12, h: Math.max(...ys) - Math.min(...ys) + 12 } : { x: -20, y: -11.25, w: 40, h: 22.5 });
    const where = { left: len(area.x), top: len(-(area.y + area.h)), width: len(area.w), height: len(area.h) };
    limits = !map?.follows ? area : map.camera ? { x: map.camera[0], y: map.camera[1], w: map.camera[2], h: map.camera[3] } : null;
    trail = [];
    layer.append(map?.image || map?.path ? showPicture(data, h("img.pl-map-picture", { alt: "", draggable: false, style: where }), map) : h("div.pl-map-picture.none", { style: where }));
    const start = startOf({ startPoint, beside });
    for (const q of places) {
      if (!ICONS[q.kind]) continue;
      const with_ = company.get(q.id);
      const a = addActor(s, q, (s.objects ?? []).find((x) => x.id === q.id) ?? null, map);
      if (a && with_?.home === s.id) Object.assign(a, { follows: true, route: null });
      else if (a) {
        const e = s.map?.things?.[q.id];
        if (e?.route?.length) a.route = { ids: e.route, next: 0, by: 1, loop: e.loop !== false, speed: e.speed > 0 ? e.speed : PATROL };
      }
    }
    // who follows comes along
    for (const [id, c] of company) {
      if (c.home === s.id || actors.has(id)) continue;
      const a = addActor(c.stage, { ...c.place, x: start.x, y: start.y }, c.object, c.map);
      if (a) a.follows = true;
    }
    you = { el: h("div.pl-you", { title: look ? "" : "The player" }), box: { x: -0.5, y: foot[1], w: 1, h: 2.1 }, facing: start.facing in WAYS ? start.facing : "Down", way: null,
      person: personOf(data, look ?? playerLook(data), look && !unityPlayer?.h ? null : unityPlayer, foot) };
    put(you, start.x, start.y);
    layer.append(you.el);
    draw(false);
    if (start.thing) { const to = findWay(solidFor(you), foot, you, start).points.at(-1); if (to) put(you, to.x, to.y); }
    gather();
    // arriving at a door doesn't lead back through it
    for (const [id, a] of actors) if (a.place.kind === "Door") refused.add(id);
    aim(performance.now());
    run();
  }

  // Who follows stands with the player.
  function gather() {
    trail = [{ x: you.x, y: you.y }];
    for (const a of actors.values()) if (a.follows) { a.way = null; a.rule = null; put(a, you.x, you.y + 0.01); }
  }

  function startOf({ startPoint, beside }) {
    const points = places.filter((q) => q.kind === "StartPoint");
    const thing = beside && places.find((q) => q.id === beside);
    return thing ? { x: thing.x + 1.5, y: thing.y, thing } : points.find((q) => q.id === startPoint) ?? points[0] ?? places[0] ?? { x: 0, y: 0 };
  }

  function addActor(s, q, o, map) {
    const picture = map?.things?.[q.id] ?? null;
    const who = s.map?.things?.[q.id]?.character ? data.project.characters.find((c) => c.id === s.map.things[q.id].character) : null;
    if (preview && !picture && !who) return null;
    const standing = data.unityLooks?.people?.[s.id]?.[q.id] ?? null;
    const solids = map?.solids?.[q.id] ?? null, zones = map?.zones?.[q.id] ?? null;
    const shape = (zones ?? solids)?.[0];
    const a = { place: q, object: o, box: picture, rule: null, solids, zones, facing: [s.map?.things?.[q.id]?.faces, standing?.facing].find((f) => f in WAYS) ?? "Down", way: null,
      person: who ? personOf(data, who.topdown, null, foot) : standing ? personOf(data, lookOfLibrary(data, standing.library), standing, foot) : null };
    // without a picture of its own (it is part of the map's): the place where the player uses it
    if (!picture && who) a.area = { x: -0.5, y: foot[1], w: 1, h: 2.1 };
    else if (!picture && shape) a.area = { x: shape[0], y: shape[1], w: shape[2], h: shape[3] };
    const b = picture ?? a.area;
    const click = (e) => { e.stopPropagation(); if (free && !preview) use(a); };
    a.el = h(`button.pl-thing${b ? "" : ".icon"}`, { type: "button", "aria-label": q.id, onclick: click, onmousedown: (e) => e.preventDefault(),
      onmouseenter: () => a.tag?.classList.add("over"), onmouseleave: () => a.tag?.classList.remove("over"),
      onfocus: () => a.tag?.classList.add("over"), onblur: () => a.tag?.classList.remove("over") },
      picture ? showPicture(data, h("img", { alt: "", draggable: false }), picture) : who ? h("span.pl-stand-in") : b ? null : ICONS[q.kind]);
    if (b) Object.assign(a.el.style, { width: len(b.w), height: len(b.h) });
    if (!picture && a.area) a.box = a.area;
    if (!preview) {
      a.does = h("span.pl-tag-does");
      tags.append(a.tag = h("div.pl-tag", { hidden: true, onclick: click }, h("span.pl-tag-name", `${ICONS[q.kind]} ${q.id}`), a.does));
    }
    put(a, q.x, q.y);
    actors.set(q.id, a);
    layer.append(a.el);
    return a;
  }

  // What the story says now: who is there, and where.
  function draw(isFree) {
    free = isFree;
    if (free) for (const a of actors.values()) a.waits = false;
    if (!free) { held.length = 0; near = null; if (you && !camera.on) settle(); }
    el.classList.toggle("free", free);
    if (preview) return;
    for (const [id, a] of actors) {
      const o = a.object;
      const pickUp = pickUpOf(o, a.place);
      a.el.hidden = (!!o?.visibleWhen && !game.whenMet(o.visibleWhen)) || (!!pickUp && game.taken(stage.id, id));
      a.usable = a.place.kind === "Door" || !o?.when || game.whenMet(o.when);
      a.says = !!pickUp || !!(o && (o.rules?.length || o.default || o.locked || o.to || o.toDoor));
      a.el.classList.toggle("silent", !a.usable || !a.says);
      a.el.tabIndex = free && a.usable && a.says ? 0 : -1;
      a.does.textContent = canUse(a) ? game.tell?.(o, a.place) ?? "" : "";
      const rule = positionsOf(o, a.place).find((r) => game.whenMet(r.when)) ?? null;
      if (rule === a.rule || a.follows) continue;    // don't pull back someone who has walked since
      a.rule = rule;
      a.way = null;
      const to = rule ? places.find((q) => q.id === rule.at) : a.place;
      if (to) put(a, to.x, to.y);
    }
  }

  async function emote(id, name) {
    const a = at(id);
    if (!a) return;
    const top = a.y + (a.box ? a.box.y + a.box.h : 1);
    const bubble = h("div.pl-emote", { title: name, style: { left: len(a.x), top: len(-top - 0.3) } }, EMOTES[name] ?? name);
    layer.append(bubble);
    bubbles++;
    setTimeout(() => bubbles--, 1200);
    await game.later(1200);
    bubble.remove();
  }

  // One of the game's own actions; "Idle" ends it. False: they have no pictures for it.
  function act(id, name) {
    const a = at(id);
    if (name === "Idle") { if (a) a.act = null; return true; }
    const action = a?.person?.set.actions.find((x) => x.id === name);
    if (!action || !a.person.has(name)) return false;
    for (let i = 0; i < action.frames; i++) a.person.imageAt(name, a.facing, i);   // loads them
    a.act = { action, from: null };
    return true;
  }

  // From now on, to other stages too.
  function follow(id) {
    const a = actors.get(id);
    if (!a) return;
    settle();
    a.way = a.route = null;
    a.follows = true;
    trail = [{ x: a.x, y: a.y }, { x: you.x, y: you.y }];
    company.set(id, { place: a.place, object: a.object, home: stage.id, stage, map });
  }
  function stopFollow(id) {
    const a = actors.get(id);
    if (a) a.follows = false;
    company.delete(id);
  }

  // Whether a walk, an action, an emote or a camera move is still going on (not someone's daily round).
  function isBusy() {
    settle();
    return bubbles > 0 || !!camera.move || everyone().some((a) => (a.way && !a.route) || (a.act && !a.act.action.loop && !a.act.action.stay));
  }

  function camTo(id, seconds) {
    if (!at(id)) return;
    glide(seconds);
    camera.on = id;
  }
  function camBack(seconds) {
    if (!camera.on) return;
    glide(seconds);
    camera.on = null;
  }

  // A key on the page around it. True: it was for the stage.
  function key(e) {
    const dir = KEYS[e.code];
    if (dir && e.type === "keyup") { const i = held.indexOf(dir); if (i >= 0) held.splice(i, 1); return true; }
    if (!free || e.type !== "keydown" || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (dir) { if (!held.includes(dir)) held.push(dir); return true; }
    if (!e.repeat && near && ["Enter", "Space", "KeyE"].includes(e.code)) { use(near); return true; }
    return false;
  }
  addEventListener("blur", function lost() { if (el.isConnected || running) held.length = 0; else removeEventListener("blur", lost); });

  // Through a door: in front of it, facing away.
  function arriveAt(id) {
    const a = actors.get(id);
    if (!a) return;
    const into = map?.doors?.[id];
    you.way = null;
    if (WAYS[into]) you.facing = OPPOSITE[into];
    put(you, a.x - (WAYS[into]?.[0] ?? 0) * DOOR_STEP, a.y - (WAYS[into]?.[1] ?? 0) * DOOR_STEP);
    refused.add(id);
    camera.on = camera.move = null;
    gather();
  }

  return { el, show, draw, at, walk, approach, emote, act, follow, stopFollow, isBusy, camTo, camBack, key, arriveAt,
    setWhole(on) { whole = on; }, setNamed(on) { named = on; }, forget() { company.clear(); } };
}
