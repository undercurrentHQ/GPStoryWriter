// Pop-up pickers: a searchable list next to what you clicked, a small menu, and a one-field question.
import { h, modal } from "./dom.js";

let open = null;   // the popover showing now (one at a time)

export function closePopover() {
  open?.close();
}

// Shows content in a box under (or above) anchor. Closes on Escape, a click outside, or close().
export function popover(anchor, content, { onClose } = {}) {
  closePopover();
  const box = h("div.popover", { role: "dialog" }, content);
  (anchor.closest("dialog") ?? document.body).append(box);   // inside an open dialog, or it would sit behind it
  place(box, anchor);

  const outside = (e) => {
    if (!box.contains(e.target) && !anchor.contains(e.target)) close();
  };
  const key = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      anchor.focus?.({ preventScroll: true });
    }
  };
  const close = () => {
    if (open !== handle) return;
    open = null;
    box.remove();
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", key, true);
    onClose?.();
  };
  setTimeout(() => document.addEventListener("pointerdown", outside, true));
  document.addEventListener("keydown", key, true);
  const handle = { box, close };
  open = handle;
  return handle;
}

function place(box, anchor) {
  const r = anchor.getBoundingClientRect();
  const w = Math.min(box.offsetWidth || 320, innerWidth - 16);
  box.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  const below = innerHeight - r.bottom - 12;
  const above = r.top - 12;
  if (below < 260 && above > below) {
    box.style.bottom = `${innerHeight - r.top + 4}px`;
    box.style.maxHeight = `${Math.min(440, above)}px`;
  } else {
    box.style.top = `${r.bottom + 4}px`;
    box.style.maxHeight = `${Math.min(440, below)}px`;
  }
}

// A searchable list. items: [{ value, label, hint, icon (Node or text), group, danger, disabled }].
// Resolves with the picked value, or undefined when closed. custom: (typed) => value|undefined lets Enter accept
// typed text that matches nothing (numbers, free text).
export function pick(anchor, { title, items, current, search = items.length > 8, custom, placeholder, emptyText = "Nothing to pick." }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      handle.close();
      resolve(v);
    };
    const input = search || custom ? h("input.input.pick-search", { type: "text", placeholder: placeholder ?? (custom ? "Type or pick…" : "Search…"), autocomplete: "off" }) : null;
    const listEl = h("div.pick-list", { role: "listbox" });
    let shown = [];
    let active = 0;

    const render = () => {
      const q = (input?.value ?? "").trim().toLowerCase();
      shown = items.filter((it) => !q || `${it.label} ${it.value} ${it.hint ?? ""}`.toLowerCase().includes(q));
      listEl.replaceChildren();
      let group = null;
      shown.forEach((it, i) => {
        if (it.group && it.group !== group) listEl.append(h("div.pick-group", (group = it.group)));
        listEl.append(h(`button.pick-item${i === active ? ".active" : ""}${it.value === current ? ".current" : ""}${it.danger ? ".danger" : ""}`, {
          type: "button", role: "option", disabled: it.disabled,
          onclick: () => finish(it.value),
          onpointermove: () => { if (active !== i) { active = i; mark(); } },
        },
        it.icon != null ? h("span.pick-icon", it.icon) : null,
        h("span.pick-text", h("span.pick-label", it.label), it.hint ? h("span.pick-hint", it.hint) : null),
        it.value === current ? h("span.pick-check", "✓") : null));
      });
      if (!shown.length) {
        const typed = input?.value.trim();
        listEl.append(h("p.pick-empty", custom && typed ? `Press Enter to use “${typed}”` : emptyText));
      }
    };
    const mark = () => [...listEl.querySelectorAll(".pick-item")].forEach((b, i) => {
      b.classList.toggle("active", i === active);
      if (i === active) b.scrollIntoView({ block: "nearest" });
    });

    const content = h("div.pick", title ? h("div.pick-title", title) : null, input, listEl);
    const handle = popover(anchor, content, { onClose: () => finish(undefined) });

    content.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        active = (active + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(1, shown.length);
        mark();
      } else if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        const typed = input?.value.trim() ?? "";
        const exact = shown.find((it) => it.label.toLowerCase() === typed.toLowerCase());
        if (custom && typed && !exact && (!shown.length || shown[active]?.label.toLowerCase().indexOf(typed.toLowerCase()) !== 0)) {
          const v = custom(typed);
          if (v !== undefined) finish(v);
        } else if (shown[active] && !shown[active].disabled) finish(shown[active].value);
      }
    });
    input?.addEventListener("input", () => { active = 0; render(); });
    const start = shown.length ? 0 : 0;
    active = Math.max(start, items.findIndex((it) => it.value === current));
    if (active < 0) active = 0;
    render();
    if (input) {
      if (custom && current != null && !items.some((it) => it.value === current)) input.value = current;
      input.focus();
      input.select();
    } else listEl.querySelector(".pick-item.active, .pick-item")?.focus();
    mark();
  });
}

// A menu of actions: [{ label, icon, hint, run, danger, disabled }]. Runs the chosen one.
export async function menu(anchor, actions, title) {
  const list = actions.filter(Boolean);
  const i = await pick(anchor, { title, items: list.map((a, i) => ({ ...a, value: i })), search: false });
  if (i !== undefined) await list[i].run();
}

// One field in a dialog. Resolves with the text, or null when cancelled. validate(text) returns an error or "".
export function ask({ title, label, value = "", placeholder = "", hint, validate, ok = "OK", type = "text" }) {
  return new Promise((resolve) => {
    const input = h("input.input", { type, value, placeholder, autocomplete: "off", spellcheck: false });
    const error = h("p.bad.small");
    const finish = (v) => {
      d.close();
      d.remove();
      resolve(v);
    };
    const submit = () => {
      const text = input.value.trim();
      const problem = validate?.(text);
      if (problem) {
        error.textContent = problem;
        input.focus();
      } else finish(text);
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        submit();
      }
    });
    input.addEventListener("input", () => (error.textContent = ""));
    const d = h("dialog.modal",
      h("h2", title),
      h("div.modal-body.form", label ? h("label.field-label", label) : null, input, hint ? h("p.hint", hint) : null, error),
      h("div.modal-actions",
        h("button.btn", { type: "button", onclick: () => finish(null) }, "Cancel"),
        h("button.btn.primary", { type: "button", onclick: submit }, ok)));
    d.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(null);
    });
    document.body.append(d);
    d.showModal();
    input.focus();
    input.select();
  });
}

export async function confirm(title, text, ok = "OK", danger = false) {
  return !!(await modal({
    title, body: typeof text === "string" ? h("p", text) : text,
    actions: [{ label: "Cancel", value: false }, { label: ok, kind: danger ? "danger" : "primary", value: true }],
  }));
}
