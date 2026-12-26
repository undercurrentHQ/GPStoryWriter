// Dragging the rows of a list by their handle (.row-grip): move(key, other, below) on a drop. row: the rows' selector (each
// has data-key); image: what is shown while dragging. Rows need drop-before / drop-after / dragged styles.
export function rowDrag(body, move, { row: rows, image }) {
  let drag = null;     // the row
  let to = null;       // { row, below }
  const clear = () => {
    for (const el of body.querySelectorAll(".drop-before, .drop-after")) el.classList.remove("drop-before", "drop-after");
    to = null;
  };
  const end = () => {
    clear();
    drag?.classList.remove("dragged");
    drag = null;
  };
  body.addEventListener("dragstart", (e) => {
    const row = e.target.closest?.(".row-grip")?.closest(rows);
    if (!row) return;     // selected text in a field
    drag = row;
    e.dataTransfer.clearData();
    e.dataTransfer.setData("application/x-gpsw-row-key", row.dataset.key);     // not text, so a field doesn't take it
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setDragImage(row.querySelector(image), 0, 10);
    row.classList.add("dragged");
  });
  const over = (e) => {
    if (!drag) return;
    clear();
    const row = e.target.closest?.(rows);
    if (!row) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const r = row.getBoundingClientRect();
    const below = e.clientY > r.top + r.height / 2;
    if (row === drag || (below ? row.nextElementSibling : row.previousElementSibling) === drag) return;     // where it is
    to = { row, below };
    row.classList.add(below ? "drop-after" : "drop-before");
  };
  body.addEventListener("dragover", over);
  body.addEventListener("dragenter", over);
  body.addEventListener("dragleave", (e) => { if (!body.contains(e.relatedTarget)) clear(); });
  body.addEventListener("drop", (e) => {
    if (!drag) return;
    e.preventDefault();
    const key = drag.dataset.key;
    const target = to;
    end();
    if (target) move(key, target.row.dataset.key, target.below);
  });
  body.addEventListener("dragend", end);
}
