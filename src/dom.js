// Small DOM helpers shared by every view.

// h("button.btn.primary", { onclick }, "Save"): text children are always text, never HTML.
export function h(spec, attrs, ...children) {
  if (attrs == null || typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs)) {
    children.unshift(attrs);
    attrs = {};
  }
  const [tag, ...classes] = spec.split(".");
  const el = document.createElement(tag || "div");
  if (classes.length) el.className = classes.join(" ");
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className += (el.className ? " " : "") + v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k === "style" && typeof v === "object") for (const [p, x] of Object.entries(v)) p.startsWith("--") ? el.style.setProperty(p, x) : (el.style[p] = x);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

export function toast(message, kind = "ok", ms = 3500) {
  const t = h(`div.toast.${kind}`, message);
  $("#toasts").append(t);
  setTimeout(() => t.classList.add("out"), ms);
  setTimeout(() => t.remove(), ms + 400);
}

export const fail = (e) => {
  console.error(e);
  toast(e?.message ?? String(e), "bad", 8000);
};

// A dialog. actions: [{ label, kind, value }]; resolves with the chosen value (null when dismissed).
export function modal({ title, body, actions = [{ label: "OK", kind: "primary", value: true }], wide = false }) {
  return new Promise((resolve) => {
    const close = (v) => {
      d.close();
      d.remove();
      resolve(v);
    };
    const d = h(`dialog.modal${wide ? ".wide" : ""}`,
      h("h2", title),
      h("div.modal-body", body),
      h("div.modal-actions", actions.map((a) => h(`button.btn${a.kind ? "." + a.kind : ""}`, { type: "button", onclick: () => close(a.value) }, a.label))));
    d.addEventListener("cancel", (e) => {
      e.preventDefault();
      close(null);
    });
    document.body.append(d);
    d.showModal();
  });
}

// A stable color for a name (speakers, branches).
export function hue(name) {
  let n = 0;
  for (const ch of name ?? "") n = (n * 31 + ch.codePointAt(0)) >>> 0;
  return Math.round((n % 97) * 137.508) % 360;   // golden angle: similar names still get far-apart colors
}

export function setCrumbs(...items) {
  $("#crumbs").replaceChildren(...items.filter(Boolean).flatMap((item, i) => (i ? [h("span.sep", "/"), item] : [item])));
}

// Branch colors: option 1, 2, 3… always get the same, clearly different colors.
const BRANCH_HUES = [210, 28, 150, 285, 350, 60, 180, 250];
export function branchHue(value) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? BRANCH_HUES[(n - 1 + BRANCH_HUES.length) % BRANCH_HUES.length] : hue(value);
}
