// Dragging the chips under a line (signals, the flag it sets, its sound) to another line, action, option or header, also
// in another section of the page; signals can also change their order in a line. A chip's menu does it without a mouse.
import { h, fail } from "../dom.js";

const TYPE = "application/x-gpsw-chip";     // not text, so a line's text box doesn't take it

let drag = null;     // { view, holder, what, el }; what: { type: "signal" | "flag" | "sfx", index (a signal's place) }
const targets = new WeakMap();     // element → the holder its chips belong to
const hint = h("div.drop-hint.no");

// What a holder's signals are, one by one, as they are written.
export const rawSignals = (holder) => (holder.signal ?? "").split("%").filter(Boolean);

export const cannotTake = (holder, what) => (what.type === "flag" && holder.flag ? "It already sets a flag or state (one per line)"
  : what.type === "sfx" && holder.sfx ? "It already plays a sound (one per line)" : null);

export function takesChips(el, holder) {
  targets.set(el, holder);
  el.dataset.takes = "";
  return el;
}
export const holdersIn = (root) => [...new Set([...root.querySelectorAll("[data-takes]")].map((el) => targets.get(el)))];

const clear = () => {
  for (const el of document.querySelectorAll(".chip-drop, .chip-before, .chip-after")) el.classList.remove("chip-drop", "chip-before", "chip-after");
  hint.remove();
};
function end() {
  clear();
  drag?.el.classList.remove("dragged");
  drag = null;
}

export function dragChip(el, view, holder, what) {
  el.draggable = true;
  if (what.type === "signal") el.dataset.k = what.index;
  el.addEventListener("dragstart", (e) => {
    drag = { view, holder, what, el };
    e.dataTransfer.clearData();
    e.dataTransfer.setData(TYPE, what.type);
    e.dataTransfer.effectAllowed = "move";
    el.classList.add("dragged");
  });
  el.addEventListener("dragend", end);
  return el;
}

// view.receive(from, holder, index): puts the dragged chip on the holder (index: before which signal, null: last).
export function chipDrops(root, view) {
  function target(e) {
    const el = e.target.closest?.("[data-takes]");
    if (!el) return null;
    const holder = targets.get(el);
    const chip = drag.what.type === "signal" ? e.target.closest(".chip.signal[data-k]") : null;
    if (!chip) return holder === drag.holder ? null : { el, holder, index: null };
    const r = chip.getBoundingClientRect();
    const after = e.clientX > r.left + r.width / 2;
    const index = +chip.dataset.k + (after ? 1 : 0);
    if (holder === drag.holder && (index === drag.what.index || index === drag.what.index + 1)) return null;     // where it is
    return { el, holder, index, chip, after };
  }
  const over = (e) => {
    if (!drag) return;
    clear();
    const to = target(e);
    if (!to) return;
    const no = to.holder !== drag.holder && cannotTake(to.holder, drag.what);
    if (no) {
      hint.textContent = no;
      hint.style.top = `${Math.min(e.clientY + 18, innerHeight - 60)}px`;
      hint.style.left = `${Math.min(e.clientX + 14, Math.max(8, innerWidth - 270))}px`;
      document.body.append(hint);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (to.chip) to.chip.classList.add(to.after ? "chip-after" : "chip-before");
    else to.el.classList.add("chip-drop");
  };
  root.addEventListener("dragover", over);
  root.addEventListener("dragenter", over);
  root.addEventListener("dragleave", (e) => { if (drag && !root.contains(e.relatedTarget)) clear(); });
  root.addEventListener("drop", (e) => {
    if (!drag) return;
    e.preventDefault();
    const to = target(e);
    const from = drag;
    const drawnAgain = !from.el.isConnected;     // the conversation was loaded again meanwhile
    end();
    if (!to || drawnAgain || (to.holder !== from.holder && cannotTake(to.holder, from.what))) return;
    try { view.receive(from, to.holder, to.index); } catch (error) { fail(error); }
  });
}
