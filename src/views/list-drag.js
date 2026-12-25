// Dragging conversations in the story list on the left. Inside its line of linked sections a drop changes the game's order
// (moveSection); a whole line only moves in the reading order (moveRun); one that is in no story scene, or was put in one
// by hand, goes into the scene it is dropped on. The ⋯ menu of a section does the same without a mouse.
import { h, fail, toast } from "../dom.js";
import { moveSection, moveRun, putInScene, takeOut } from "../sections.js";
import { sceneTitle } from "../outline.js";

const TYPE = "application/x-gpsw-conversation";     // not text, so a line's text box doesn't take it

// What dropping a conversation of story scene `from` (null: none) does: { text, run } or { no: why not }; null: nothing.
// to: { scene: id or null (the unplaced ones), gap: before which section, null: on the scene itself }.
export function dropPlan(ctx, outline, name, from, to, done) {
  const { data } = ctx;
  const entry = data.byName.get(name);
  const scene = outline.scenes.find((s) => s.id === to.scene);
  const byHand = !!from && entry.data.storyScene === from;
  if (!scene) return from == null ? null : byHand ? { text: "Take it out of its story scene", run: () => takeOut(ctx, entry, done) } : { no: "The game's data puts it in its story scene" };
  if (from !== scene.id) {
    if (from != null && !byHand) return { no: "The game's data puts it in its story scene, so it can only move inside that one" };
    if (from == null && to.gap == null) return { text: `Put it in ${sceneTitle(data, scene, ctx.locale)}, where it seems to fit`, run: () => putInScene(ctx, entry, scene.id, null, done) };
    const k = to.gap == null ? 0 : runGap(scene, to.gap);
    return { text: `Put it in ${sceneTitle(data, scene, ctx.locale)}`, at: gapOf(scene, k), run: () => putInScene(ctx, entry, scene.id, scene.runs[k - 1]?.[0] ?? "", done) };
  }
  const run = scene.runs.find((r) => r.includes(name));
  if (!run) return { no: "Descriptions have no order" };
  const gap = to.gap ?? 0;
  const start = scene.sections.indexOf(run[0]);
  if (run.length > 1 && gap >= start && gap <= start + run.length) {
    const i = run.indexOf(name);
    const d = gap - start - (gap - start > i ? 1 : 0) - i;
    return d ? { text: "Changes the order in the game", at: gap, run: () => moveSection(ctx, entry, d, () => { toast(`${name} moved: this changes the order in the game. “↶ Undo” is on the page of a story scene.`, "ok", 7000); done(); }) } : null;
  }
  const k = scene.runs.indexOf(run);
  const g = runGap(scene, gap);
  const d = g - (g > k ? 1 : 0) - k;
  return d ? { text: run.length > 1 ? `Moves its ${run.length} linked sections, only in this list` : "Only the reading order: the game stays the same", at: gapOf(scene, g), run: () => moveRun(ctx, scene, run, d, entry, done) } : null;
}
// A line of linked sections isn't split: the nearer of its ends.
const gapOf = (scene, k) => scene.runs.slice(0, k).flat().length;
function runGap(scene, gap) {
  let best = 0;
  for (let k = 0; k <= scene.runs.length; k++) if (Math.abs(gapOf(scene, k) - gap) < Math.abs(gapOf(scene, best) - gap)) best = k;
  return best;
}

// tree: the list's element, its links with data-conv, data-scene and (sections) data-index. done: after a drop.
export function listDrag(ctx, outline, tree, done) {
  let drag = null;     // { name, scene, link }
  let plan = null;
  let opening = null;
  let wait = 0;
  const hint = h("div.drop-hint");
  const clear = () => {
    for (const a of tree.querySelectorAll(".drop-before, .drop-after, .drop-on")) a.classList.remove("drop-before", "drop-after", "drop-on");
  };
  const end = () => {
    clear();
    clearTimeout(wait);
    opening = null;
    hint.remove();
    drag?.link.classList.remove("dragged");
    drag = plan = null;
  };

  function target(e) {
    const a = e.target.closest(".conv-link");
    if (a?.dataset.index) {
      const r = a.getBoundingClientRect();
      return { scene: a.dataset.scene, gap: +a.dataset.index + (e.clientY > r.top + r.height / 2 ? 1 : 0) };
    }
    if (e.target.closest(".desc-group")) return null;
    if (e.target.closest(".loose-group")) return { scene: null, gap: null };
    const id = e.target.closest(".story-group")?.querySelector(".scene-link-name").dataset.scene;
    return id ? { scene: id, gap: null } : null;
  }

  // Waiting over a closed story scene opens it.
  function openLater(details) {
    if (details === opening) return;
    clearTimeout(wait);
    opening = details;
    if (details && !details.open) wait = setTimeout(() => { details.open = true; }, 600);
  }

  tree.addEventListener("dragstart", (e) => {
    const link = e.target.closest?.(".conv-link");
    if (link?.getAttribute("draggable") !== "true") return;     // an ordinary link
    drag = { name: link.dataset.conv, scene: link.dataset.scene || null, link };
    e.dataTransfer.clearData();
    e.dataTransfer.setData(TYPE, drag.name);
    e.dataTransfer.effectAllowed = "move";
    link.classList.add("dragged");
  });
  const over = (e) => {
    if (!drag) return;
    openLater(e.target.closest("summary")?.parentElement ?? null);
    const to = target(e);
    plan = to && dropPlan(ctx, outline, drag.name, drag.scene, to, done);
    clear();
    hint.remove();
    if (!plan) return;
    hint.textContent = plan.no ?? plan.text;
    hint.classList.toggle("no", !!plan.no);
    hint.style.top = `${Math.min(e.clientY + 18, innerHeight - 60)}px`;
    hint.style.left = `${Math.min(e.clientX + 14, Math.max(8, innerWidth - 270))}px`;
    document.body.append(hint);
    if (plan.no) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const links = [...tree.querySelectorAll(".conv-link")].filter((a) => a.dataset.index && a.dataset.scene === to.scene && !a.hidden);
    const before = plan.at == null ? null : links.find((a) => +a.dataset.index === plan.at);
    const after = plan.at == null ? null : links.find((a) => +a.dataset.index === plan.at - 1);
    if (before?.offsetParent) before.classList.add("drop-before");
    else if (after?.offsetParent) after.classList.add("drop-after");
    else e.target.closest(".group")?.querySelector("summary").classList.add("drop-on");
  };
  tree.addEventListener("dragover", over);
  tree.addEventListener("dragenter", over);     // else letting go right as the pointer reaches a row does nothing
  tree.addEventListener("dragleave", (e) => { if (!tree.contains(e.relatedTarget)) { clear(); hint.remove(); plan = null; openLater(null); } });
  tree.addEventListener("drop", (e) => {
    if (!drag) return;
    e.preventDefault();
    const { run } = plan ?? {};
    end();
    try { run?.(); } catch (error) { fail(error); }
  });
  tree.addEventListener("dragend", end);
}
