// The writer's own planning: the to-do list (Overview) and the story scenes marked as done (Story scenes). It is in the
// folder's tool/planning.json, which Unity's sync never looks at, so ticking something off doesn't start a sync.
import * as drive from "./drive.js";

export const TOOL_FOLDER = "tool", PLANNING_FILE = "planning.json";

export function normalPlanning(p) {
  const out = { format: 1, ...p };
  out.todos ??= [];
  out.scenesDone ??= [];
  return out;
}

// { folder, file } in Drive; null for what isn't there yet. top: the game folder's files, when they are already listed.
export async function findPlanning(folderId, top = null) {
  const folder = (top ?? await drive.children(folderId)).find((f) => f.name === TOOL_FOLDER && f.mimeType === drive.FOLDER) ?? null;
  const file = folder ? (await drive.children(folder.id)).find((f) => f.name === PLANNING_FILE) ?? null : null;
  return { folder, file };
}

// Puts together what was changed here and on another device since both had `base`: per to-do and per story scene, the
// change made here wins; the order is the one made here if it was changed here.
export function mergePlanning(base, mine, theirs) {
  const [b, m, t] = [base, mine, theirs].map(normalPlanning);
  const byId = (p) => new Map(p.todos.map((x) => [x.id, x]));
  const [B, M, T] = [b, m, t].map(byId);
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const todo = (id) => {
    const [was, here, there] = [B.get(id), M.get(id), T.get(id)];
    if (!was) return here ?? there;                                                  // new on one side
    if (!here || !there) return null;                                                // removed on one side
    return same(was, here) ? there : here;
  };
  const inBase = (list) => list.map((x) => x.id).filter((id) => B.has(id) && M.has(id)).join();
  const [first, second] = inBase(m.todos) !== inBase(b.todos) ? [m, t] : [t, m];
  const ids = [...new Set([...first.todos, ...second.todos].map((x) => x.id))];

  const [bs, ms, ts] = [b, m, t].map((p) => new Set(p.scenesDone));
  const scenes = [...new Set([...ts, ...ms])].filter((s) => (bs.has(s) === ms.has(s) ? ts.has(s) : ms.has(s)));
  return { ...t, todos: ids.map(todo).filter(Boolean), scenesDone: scenes };
}
