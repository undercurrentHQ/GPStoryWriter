// Walking on a stage: what is solid there (Unity's boxes, unity-maps.json) and a way around it. Everything is in the
// stage's units, y up; a box is [x, y, w, h], its lower left corner first. The rules are GP's StagePathfinder's.

export const FOOT = [-0.15, -1.06, 0.3, 0.69];   // a person's footprint from their position, until Unity says
const MARGIN = 0.06;          // kept free around the footprint on a way
const REACH = 3;              // how far from a taken place a free one is looked for
const CELLS = [0.5, 0.25];
const MOST_CELLS = 40000;

export const moved = ([x, y, w, h], at) => [x + at.x, y + at.y, w, h];
export const touches = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

// A solid box as someone's position sees it: where they can't be without their footprint touching it.
const around = ([x, y, w, h], foot, margin) => ({ x0: x - foot[0] - foot[2] - margin, x1: x + w - foot[0] + margin, y0: y - foot[1] - foot[3] - margin, y1: y + h - foot[1] + margin });
const E = 1e-6;
const within = (r, x, y) => x > r.x0 + E && x < r.x1 - E && y > r.y0 + E && y < r.y1 - E;

function crosses(r, ax, ay, bx, by) {
  let from = 0, to = 1;
  for (const [a, d, lo, hi] of [[ax, bx - ax, r.x0 + E, r.x1 - E], [ay, by - ay, r.y0 + E, r.y1 - E]]) {
    if (Math.abs(d) < 1e-9) { if (a <= lo || a >= hi) return false; continue; }
    const p = (lo - a) / d, q = (hi - a) / d;
    from = Math.max(from, Math.min(p, q));
    to = Math.min(to, Math.max(p, q));
    if (from >= to) return false;
  }
  return true;
}

// One step by hand: as far as it goes, sliding along what is in the way. Someone standing in something can walk out.
export function step(boxes, foot, at, dx, dy) {
  const rects = boxes.map((b) => around(b, foot, 0)).filter((r) => !within(r, at.x, at.y));
  let { x, y } = at;
  for (const r of rects) if (crosses(r, x, y, x + dx, y)) dx = dx > 0 ? Math.max(0, r.x0 - x) : Math.min(0, r.x1 - x);
  x += dx;
  for (const r of rects) if (crosses(r, x, y, x, y + dy)) dy = dy > 0 ? Math.max(0, r.y0 - y) : Math.min(0, r.y1 - y);
  return { x, y: y + dy };
}

// { points: the corners from "from" (not included), reached }. Not reached: they lead as near as one can get.
export function findWay(boxes, foot, from, to) {
  const rects = [];
  for (const b of boxes) {
    let r = around(b, foot, MARGIN);
    if (within(r, from.x, from.y)) r = around(b, foot, 0);     // they stand right at it
    if (!within(r, from.x, from.y)) rects.push(r);
  }
  const free = (x, y) => !rects.some((r) => within(r, x, y));
  const clear = (a, b) => !rects.some((r) => crosses(r, a.x, a.y, b.x, b.y));
  const goal = free(to.x, to.y) ? to : freeNear(free, to) ?? to;
  if (clear(from, goal) && free(goal.x, goal.y)) return { points: [{ x: goal.x, y: goal.y }], reached: true };
  let best = null;
  for (const cell of CELLS) {
    const found = search(free, clear, from, goal, cell);
    if (found.reached) return found;
    if (!best || found.left < best.left) best = found;
  }
  return best;
}

function freeNear(free, at) {
  for (let far = 0.25; far <= REACH; far += 0.25) {
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8;
      const p = { x: at.x + Math.sin(a) * far, y: at.y - Math.cos(a) * far };   // below first: in front of things
      if (free(p.x, p.y)) return p;
    }
  }
  return null;
}

function search(free, clear, from, goal, cell) {
  const key = (i, j) => (i + 4096) * 8192 + j + 4096;
  const nodes = [{ i: 0, j: 0, x: from.x, y: from.y, cost: 0, from: null, done: false }];
  const known = new Map([[key(0, 0), nodes[0]]]);
  const left = (n) => Math.hypot(goal.x - n.x, goal.y - n.y);
  const heap = [];
  const push = (score, node) => {
    let k = heap.push([score, node]) - 1;
    while (k > 0) {
      const up = (k - 1) >> 1;
      if (heap[up][0] <= heap[k][0]) break;
      [heap[up], heap[k]] = [heap[k], heap[up]];
      k = up;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let k = 0; ;) {
        let m = k;
        for (const c of [2 * k + 1, 2 * k + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top[1];
  };
  push(left(nodes[0]), nodes[0]);
  let nearest = nodes[0], end = null, count = 0;
  while (heap.length && count < MOST_CELLS) {
    const n = pop();
    if (n.done) continue;
    n.done = true;
    count++;
    if (left(n) < left(nearest)) nearest = n;
    if (left(n) <= cell * 1.5 && clear(n, goal)) { end = n; break; }
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      if (!di && !dj) continue;
      const i = n.i + di, j = n.j + dj;
      let to = known.get(key(i, j));
      if (to?.done || to?.taken) continue;
      if (!to) {
        to = { i, j, x: from.x + i * cell, y: from.y + j * cell, cost: Infinity, from: null, done: false };
        to.taken = !free(to.x, to.y);
        known.set(key(i, j), to);
        if (to.taken) continue;
      }
      const cost = n.cost + cell * Math.hypot(di, dj);
      if (cost >= to.cost || !clear(n, to)) continue;
      to.cost = cost;
      to.from = n;
      push(cost + left(to), to);
    }
  }
  // the way back, then only the corners that matter
  const all = [];
  for (let n = end ?? nearest; n?.from; n = n.from) all.unshift({ x: n.x, y: n.y });
  if (end) all.push({ x: goal.x, y: goal.y });
  const points = [];
  let at = from;
  for (let i = 0; i < all.length; i++) {
    let far = i;
    for (let k = all.length - 1; k > i; k--) if (clear(at, all[k])) { far = k; break; }
    points.push((at = all[far]));
    i = far;
  }
  return { points, reached: !!end, left: end ? 0 : left(nearest) };
}
