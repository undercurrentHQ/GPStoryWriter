// What can go wrong on a stage's map: a start point inside something solid, a way out of the map, doors and things nobody
// can get to. Fills the map from where the player arrives, with their footprint, on a grid.
import { mapOf, frameOf } from "./maps.js";
import { placesOf, positionsOf, pickUpOf } from "./markers.js";
import { FOOT, moved, touches } from "./ground.js";

const CELL = 0.25;
const AROUND = 3;            // units looked at outside the map's picture
const MOST_CELLS = 1500000;
const DOOR_STEP = 2.5;
const WAYS = { Up: [0, 1], Down: [0, -1], Left: [-1, 0], Right: [1, 0] };
const known = new Map();     // stage → { key, found }

// [{ id: the thing it is about | null, message, at: { x, y } }]. Empty while Unity hasn't said what is solid.
export function stageProblems(data, s) {
  const map = mapOf(data, s.id);
  if (!map?.walls) return [];
  const key = JSON.stringify([s.map, s.objects, data.maps?.stages?.[s.id]?.hash, placesOf(data, s)]);
  const old = known.get(s.id);
  if (old?.key === key) return old.found;
  const found = look(data, s, map);
  known.set(s.id, { key, found });
  return found;
}

function look(data, s, map) {
  const places = placesOf(data, s), objectOf = (id) => (s.objects ?? []).find((o) => o.id === id);
  const foot = data.unityLooks?.player?.foot ?? FOOT;
  const [far, wide] = data.unityLooks?.player?.reach ?? [1.14, 0.2];
  const frame = frameOf(data, s);
  const x0 = frame.x - AROUND, y0 = frame.y - AROUND, cols = Math.ceil((frame.w + AROUND * 2) / CELL), rows = Math.ceil((frame.h + AROUND * 2) / CELL);
  if (cols * rows > MOST_CELLS) return [];

  // solid for good: not what the story, a pick-up or a walk takes away
  const stays = (q) => { const o = objectOf(q.id); return !q.walks && !o?.visibleWhen && !pickUpOf(o, q) && !positionsOf(o, q).length; };
  const boxes = [...map.walls, ...places.filter(stays).flatMap((q) => (map.solids?.[q.id] ?? []).map((b) => moved(b, q)))];
  const blocked = new Uint8Array(cols * rows);
  const each = (a, b, c, d, fn) => {      // every cell with its middle inside
    const i1 = Math.min(cols - 1, Math.floor((c - x0) / CELL - 0.5 - 1e-6)), j1 = Math.min(rows - 1, Math.floor((d - y0) / CELL - 0.5 - 1e-6));
    for (let j = Math.max(0, Math.ceil((b - y0) / CELL - 0.5 + 1e-6)); j <= j1; j++) for (let i = Math.max(0, Math.ceil((a - x0) / CELL - 0.5 + 1e-6)); i <= i1; i++) if (fn(j * cols + i) === true) return true;
    return false;
  };
  for (const [x, y, w, h] of boxes) each(x - foot[0] - foot[2], y - foot[1] - foot[3], x + w - foot[0], y + h - foot[1], (k) => { blocked[k] = 1; });

  // nobody walks on behind a door: it leads elsewhere, or turns the player back
  const leaves = new Uint8Array(cols * rows);
  for (const q of places) {
    if (q.kind !== "Door") continue;
    const way = WAYS[map.doors?.[q.id]] ?? [0, 0];
    for (const [x, y, w, h] of map.zones?.[q.id] ?? []) {
      each(q.x + x - foot[0] - foot[2], q.y + y - foot[1] - foot[3], q.x + x + w - foot[0], q.y + y + h - foot[1], (k) => { leaves[k] = 1; });
      // from as far as they reach
      each(q.x + x - way[0] * far - wide, q.y + y - way[1] * far - wide, q.x + x + w - way[0] * far + wide, q.y + y + h - way[1] * far + wide, (k) => { leaves[k] = 1; });
    }
  }

  const reached = new Uint8Array(cols * rows), cameFrom = new Int32Array(cols * rows).fill(-1);
  const isIn = (k) => { const x = x0 + ((k % cols) + 0.5) * CELL, y = y0 + (Math.floor(k / cols) + 0.5) * CELL; return x > frame.x && x < frame.x + frame.w && y > frame.y && y < frame.y + frame.h; };
  const cellAt = (x, y) => {
    const i = Math.floor((x - x0) / CELL), j = Math.floor((y - y0) / CELL);
    return i < 0 || j < 0 || i >= cols || j >= rows ? -1 : j * cols + i;
  };
  let out = null;
  const fill = (x, y) => {
    // the middle of its cell may be in a wall when the place itself isn't
    const start = [0, 1, -1, cols, -cols].map((d) => cellAt(x, y) + d).find((k) => k >= 0 && k < blocked.length && !blocked[k]);
    if (start == null || reached[start]) return;
    const todo = [start];
    reached[start] = 1;
    while (todo.length) {
      const k = todo.pop();
      if (leaves[k] && k !== start) continue;
      const i = k % cols, j = (k - i) / cols;
      if (i === 0 || j === 0 || i === cols - 1 || j === rows - 1) {
        if (!out) {     // where they leave the picture
          let at = k;
          while (cameFrom[at] >= 0 && !isIn(at)) at = cameFrom[at];
          out = { x: x0 + ((at % cols) + 0.5) * CELL, y: y0 + (Math.floor(at / cols) + 0.5) * CELL };
        }
        continue;
      }
      for (const n of [k - 1, k + 1, k - cols, k + cols]) if (!reached[n] && !blocked[n]) { reached[n] = 1; cameFrom[n] = k; todo.push(n); }
    }
  };

  const problems = [];
  const starts = places.filter((q) => q.kind === "StartPoint");
  if (places.length && !starts.length) problems.push({ id: null, message: "There is no start point: the player has nowhere to arrive." });
  for (const q of starts) {
    const ground = [q.x + foot[0], q.y + foot[1], foot[2], foot[3]];
    if (boxes.some((b) => touches(b, [ground[0] + 0.02, ground[1] + 0.02, ground[2] - 0.04, ground[3] - 0.04]))) problems.push({ id: q.id, message: `${q.id} is inside something solid: the player would be stuck there.`, at: q });
    fill(q.x, q.y);
  }
  if (!starts.length) return problems;

  const touched = ([x, y, w, h], q) => each(q.x + x - foot[0] - foot[2], q.y + y - foot[1] - foot[3], q.x + x + w - foot[0], q.y + y + h - foot[1], (k) => !!reached[k]);
  const inReach = ([x, y, w, h], q) => Object.values(WAYS).some(([dx, dy]) => each(q.x + x - dx * far - wide, q.y + y - dy * far - wide, q.x + x + w - dx * far + wide, q.y + y + h - dy * far + wide, (k) => !!reached[k]));
  const canGet = (q) => {
    const shapes = [...(map.zones?.[q.id] ?? []), ...(map.solids?.[q.id] ?? [])];
    return !shapes.length || shapes.some((b) => touched(b, q) || (q.kind !== "Area" && inReach(b, q)));
  };
  // doors to other doors of the same stage lead on
  const doors = new Set(places.filter((q) => q.kind === "Door" && objectOf(q.id)?.toDoor));
  for (let isNew = true; isNew;) {
    isNew = false;
    for (const q of doors) {
      if (!canGet(q)) continue;
      doors.delete(q);
      isNew = true;
      const to = places.find((x) => x.id === objectOf(q.id).toDoor), way = WAYS[map.doors?.[to?.id]] ?? [0, 0];
      if (to) fill(to.x - way[0] * DOOR_STEP, to.y - way[1] * DOOR_STEP);
    }
  }
  if (out) problems.push({ id: null, message: "The player can walk out of the map: a wall is missing somewhere around it.", at: out });
  for (const q of places) {
    if (!["Object", "Door", "Area"].includes(q.kind) || q.walks || !objectOf(q.id) || positionsOf(objectOf(q.id), q).length) continue;
    if (!canGet(q)) problems.push({ id: q.id, message: `The player can't get to ${q.id}: something solid is in the way.`, at: q });
  }
  for (const [id, e] of Object.entries(s.map?.things ?? {})) {
    const lost = (e.route ?? []).filter((r) => !places.some((q) => q.id === r));
    if (lost.length) problems.push({ id, message: `${id} walks to ${lost.join(", ")}, which isn't on the map.` });
    if (e.character && !data.project.characters.some((c) => c.id === e.character)) problems.push({ id, message: `${id} is a character that isn't there any more: ${e.character}.` });
  }
  return problems;
}
