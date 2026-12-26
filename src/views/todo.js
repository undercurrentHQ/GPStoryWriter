// The to-do list on Overview (planning.js): add, tick off, edit in place, remove, drag to reorder.
import { h, fail } from "../dom.js";
import { menu } from "../pickers.js";
import { rowDrag } from "./row-drag.js";

let typing = "";     // a to-do being typed, kept when the page is drawn again

export function todoCard(ctx) {
  const { planning } = ctx.data;     // its lists can be replaced (another device's changes): always read them from it
  const find = (id) => planning.todos.findIndex((t) => t.id === id);
  const list = h("ol.todo-list");
  const count = h("span.dim");
  const clear = h("button.btn.small-btn", { type: "button", title: "Remove everything ticked off", onclick: () => {
    planning.todos = planning.todos.filter((t) => !t.done);
    changed();
    input.focus();
  } });

  const changed = () => {
    ctx.session.planningChanged();
    draw();
  };
  const focusGrip = (id) => list.querySelector(`[data-key="${id}"] .row-grip`)?.focus({ preventScroll: true });

  const move = (id, other, below) => {
    const [t] = planning.todos.splice(find(id), 1);
    planning.todos.splice(find(other) + (below ? 1 : 0), 0, t);
    changed();
    focusGrip(id);
  };
  const remove = (id) => {
    const i = find(id);
    planning.todos.splice(i, 1);
    changed();
    const next = planning.todos[Math.min(i, planning.todos.length - 1)];
    if (next) focusGrip(next.id);
    else input.focus();
  };

  const row = (t, i) => {
    const text = h("textarea.todo-text", { rows: 1, "aria-label": "To-do", title: "Click to edit", onkeydown: (e) => {
      if (e.isComposing) return;     // Enter that picks a word in a Chinese or Japanese input method
      if (e.key === "Escape") text.value = t.text;
      if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); text.blur(); }
    }, onblur: () => {
      const value = text.value.trim();
      const now = planning.todos[find(t.id)];
      if (!value || !now || value === now.text) { text.value = now?.text ?? ""; return; }
      now.text = value;
      ctx.session.planningChanged();
    } });
    text.value = t.text;
    const todos = planning.todos;
    return h(`li.todo${t.done ? ".done" : ""}`, { dataset: { key: t.id } },
      h("button.mini.row-grip", { type: "button", draggable: "true", title: "Drag to move it, click for more", "aria-label": `Move ${t.text}`, onclick: (e) => menu(e.currentTarget, [
        { icon: "↑", label: "Move up", disabled: i === 0, run: () => move(t.id, todos[i - 1].id, false) },
        { icon: "↓", label: "Move down", disabled: i === todos.length - 1, run: () => move(t.id, todos[i + 1].id, true) },
        { icon: "⤒", label: "Move to the top", disabled: i === 0, run: () => move(t.id, todos[0].id, false) },
        { icon: "🗑", label: "Remove", danger: true, run: () => remove(t.id) },
      ]).catch(fail) }, "⠿"),
      h("input", { type: "checkbox", checked: !!t.done, "aria-label": `Done: ${t.text}`, onchange: (e) => {
        planning.todos[find(t.id)].done = e.target.checked;
        changed();
        list.querySelector(`[data-key="${t.id}"] input`)?.focus({ preventScroll: true });
      } }),
      text,
      h("button.mini", { type: "button", title: "Remove", "aria-label": `Remove ${t.text}`, onclick: () => remove(t.id) }, "✕"));
  };

  const draw = () => {
    const done = planning.todos.filter((t) => t.done).length;
    count.textContent = planning.todos.length ? `${planning.todos.length - done} left, ${done} done` : "";
    clear.textContent = `Clear done (${done})`;
    clear.hidden = !done;
    list.replaceChildren(...planning.todos.map(row));
  };

  const input = h("input.input", { type: "text", placeholder: "Something to do…", "aria-label": "New to-do", oninput: () => { typing = input.value; } });
  input.value = typing;
  const add = h("form.todo-add", { onsubmit: (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    planning.todos.push({ id: crypto.randomUUID().slice(0, 8), text, done: false });
    input.value = typing = "";
    changed();
    input.focus();
  } }, input, h("button.btn", { type: "submit" }, "＋ Add"));

  rowDrag(list, move, { row: ".todo", image: ".todo-text" });
  draw();
  return h("section.card.todo-card", h("div.section-head", h("h2", "To do"), count, h("span.spacer"), clear), list, add);
}
