// A text field that shows dialogue markup as what it means and writes it back: [c1]…[c] is red text,
// [$wait:0.5] a pause chip. Text is kept as atoms (one per character, or one per command chip) so coloring a
// selection or inserting a chip never has to untangle the browser's HTML.
import { h } from "./dom.js";

const COLOR_CLASS = { c1: "red", c2: "green", c3: "blue" };
const TOKEN = /\[(c[123])\]|\[c\]|\[\$([A-Za-z_]+)(?::([^\]]*))?\]/g;

// ---- Atoms ------------------------------------------------------------------------------------

// "Hi [c1]there[c][$wait:1]" → [{ ch: "H" }, …, { ch: "t", color: "c1" }, …, { cmd: "wait", param: "1" }]
export function toAtoms(text) {
  const atoms = [];
  let color = null;
  let last = 0;
  const chars = (s) => { for (const ch of s) atoms.push(color ? { ch, color } : { ch }); };
  for (const m of (text ?? "").matchAll(TOKEN)) {
    chars(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) color = m[1];
    else if (m[0] === "[c]") color = null;
    else atoms.push({ cmd: m[2], param: m[3] });
  }
  chars((text ?? "").slice(last));
  return atoms;
}

// The text alone, without markup.
export const plainText = (text) => toAtoms(text).map((a) => a.ch ?? "").join("");

export function fromAtoms(atoms) {
  let out = "";
  let color = null;
  for (const a of atoms) {
    const c = a.cmd ? color : a.color ?? null;     // a chip doesn't end a color run
    if (c !== color) {
      if (color) out += "[c]";
      if (c) out += `[${c}]`;
      color = c;
    }
    out += a.cmd ? `[$${a.cmd}${a.param != null && a.param !== "" ? ":" + a.param : ""}]` : a.ch;
  }
  if (color) out += "[c]";
  return out;
}

// ---- The field --------------------------------------------------------------------------------

// options: { value, placeholder, onInput(text), onKey(e, field) → true when handled, chipLabel(cmd, param),
//            onChipClick(chipEl, atomIndex, field), onCopy(e) (Ctrl+C with nothing selected) and
//            onPaste(e) → true when handled }
export function richField(options) {
  // spell check in the text's own language (the browser's dictionaries; it skips languages it has none for)
  const el = h("div.rich", { contenteditable: "true", spellcheck: options.lang ? "true" : "false", lang: options.lang ?? null, "data-placeholder": options.placeholder ?? "" });
  let atoms = toAtoms(options.value);
  let composing = false;
  // where the caret was last, kept after the field loses focus (a menu button inserts there)
  let lastRange = null;
  const keepRange = () => { lastRange = getSelectionRange(el) ?? lastRange; };
  for (const type of ["keyup", "mouseup", "input", "blur", "focus"]) el.addEventListener(type, keepRange);

  const field = {
    el,
    get value() { return fromAtoms(atoms); },
    get atoms() { return atoms; },
    set(text) { atoms = toAtoms(text); render(); },
    selection: () => getSelectionRange(el),
    // the caret now, or where it was when the field last had it (clamped to the text)
    lastSelection: () => {
      const r = getSelectionRange(el) ?? lastRange;
      return r ? { start: Math.min(r.start, atoms.length), end: Math.min(r.end, atoms.length) } : null;
    },
    select: (start, end = start) => setSelectionRange(el, start, end),
    focus(at = "end") {
      el.focus({ preventScroll: true });
      const n = atoms.length;
      setSelectionRange(el, at === "start" ? 0 : n, at === "start" ? 0 : n);
    },
    // Colors the selection (color null = plain). Returns false when nothing is selected.
    color(color) {
      const range = getSelectionRange(el);
      if (!range || range.start === range.end) return false;
      // a double-clicked word brings its space along: leave spaces at the edges uncolored
      while (range.end > range.start && /\s/.test(atoms[range.end - 1].ch ?? "")) range.end--;
      while (range.start < range.end && /\s/.test(atoms[range.start].ch ?? "")) range.start++;
      if (range.start === range.end) return false;
      for (let i = range.start; i < range.end; i++) {
        const a = atoms[i];
        if (a.cmd) continue;
        if (color) a.color = color;
        else delete a.color;
      }
      commit(range.start, range.end);
      return true;
    },
    insertChip(cmd, param, at) {
      const range = at != null ? { start: at, end: at } : getSelectionRange(el) ?? { start: atoms.length, end: atoms.length };
      atoms.splice(range.start, range.end - range.start, { cmd, param });
      commit(range.start + 1, range.start + 1);
    },
    setChip(index, param, cmd) {
      if (param == null) atoms.splice(index, 1);
      else atoms[index] = { ...atoms[index], param, ...(cmd ? { cmd } : {}) };
      commit(index, index);
    },
    insertText(text) {
      document.execCommand("insertText", false, text);
    },
    isEmpty: () => atoms.length === 0,
    caretAtStart: () => getSelectionRange(el)?.end === 0,
  };

  function render() {
    el.replaceChildren();
    let run = null;
    let runColor = undefined;
    const flush = () => {
      if (run == null) return;
      el.append(runColor ? h(`span.color.${COLOR_CLASS[runColor]}`, { dataset: { c: runColor } }, run) : document.createTextNode(run));
      run = null;
    };
    atoms.forEach((a, i) => {
      if (a.cmd) {
        flush();
        runColor = undefined;
        el.append(chip(a, i));
        return;
      }
      const c = a.color ?? null;
      if (run != null && c !== runColor) flush();
      if (run == null) { run = ""; runColor = c; }
      run += a.ch;
    });
    flush();
    el.classList.toggle("empty", atoms.length === 0);
  }

  function chip(a, index) {
    const label = options.chipLabel?.(a.cmd, a.param) ?? `${a.cmd}${a.param ? ": " + a.param : ""}`;
    return h("span.inline-chip.editable", {
      contenteditable: "false", dataset: { cmd: a.cmd, param: a.param ?? "" }, title: "Click to change",
      onmousedown: (e) => e.preventDefault(),
      onclick: (e) => {
        e.preventDefault();
        e.stopPropagation();
        options.onChipClick?.(e.currentTarget, indexOfChip(e.currentTarget), field);
      },
    }, label);
  }

  const indexOfChip = (chipEl) => atomOffset(el, chipEl.parentNode, [...chipEl.parentNode.childNodes].indexOf(chipEl));

  function commit(start, end) {
    render();
    options.onInput?.(fromAtoms(atoms));
    if (document.activeElement === el || start != null) {
      el.focus({ preventScroll: true });
      setSelectionRange(el, start, end);
    }
  }

  // Typing: read the browser's edit back into atoms.
  function readBack() {
    atoms = domToAtoms(el);
    el.classList.toggle("empty", atoms.length === 0);
    options.onInput?.(fromAtoms(atoms));
  }
  el.addEventListener("input", (e) => {
    if (e.isComposing) return;
    composing = false;     // plain typing: any composition is over, even if its end was never reported
    readBack();
  });
  // An input method (Chinese, Japanese…): its text is read once it is done; the placeholder goes as soon as it starts.
  el.addEventListener("compositionstart", () => {
    composing = true;
    el.classList.remove("empty");
  });
  const composed = () => {
    if (!composing) return;
    composing = false;
    readBack();
  };
  el.addEventListener("compositionend", composed);
  el.addEventListener("blur", composed);     // left in the middle of it, with no end reported
  el.addEventListener("copy", (e) => {
    const r = getSelectionRange(el);
    if (r && r.start === r.end && options.onCopy?.(e)) e.preventDefault();
  });
  el.addEventListener("paste", (e) => {
    if (options.onPaste?.(e)) return e.preventDefault();
    e.preventDefault();
    const text = (e.clipboardData.getData("text/plain") ?? "").replace(/\r\n?/g, "\n");
    document.execCommand("insertText", false, text);
  });
  el.addEventListener("drop", (e) => e.preventDefault());
  el.addEventListener("keydown", (e) => {
    if (e.isComposing || composing || e.keyCode === 229) return;
    if (options.onKey?.(e, field)) {
      e.preventDefault();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) document.execCommand("insertText", false, "\n");
    }
  });

  render();
  return field;
}

// ---- DOM ↔ atoms ------------------------------------------------------------------------------

function domToAtoms(root) {
  const atoms = [];
  const walk = (node, color) => {
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) {
        for (const ch of n.data.replace(/\u200b/g, "")) atoms.push(color ? { ch, color } : { ch });
      } else if (n.nodeName === "BR") {
        if (n !== root.lastChild) atoms.push({ ch: "\n" });
      } else if (n.dataset?.cmd) {
        atoms.push({ cmd: n.dataset.cmd, param: n.dataset.param || undefined });
      } else {
        if ((n.nodeName === "DIV" || n.nodeName === "P") && atoms.length) atoms.push({ ch: "\n" });
        walk(n, n.dataset?.c ?? color);
      }
    }
  };
  walk(root, null);
  return atoms;
}

const atomLength = (n) => {
  if (n.nodeType === Node.TEXT_NODE) return [...n.data.replace(/\u200b/g, "")].length;
  if (n.nodeName === "BR" || n.dataset?.cmd) return 1;
  let total = 0;
  for (const c of n.childNodes) total += atomLength(c);
  return total;
};

// The atom index of a DOM position (node, offset) inside root.
function atomOffset(root, node, offset) {
  let count = 0;
  const before = (n) => {
    // atoms in everything before n, within root
    for (let p = n; p && p !== root; p = p.parentNode) {
      for (let s = p.previousSibling; s; s = s.previousSibling) count += atomLength(s);
    }
  };
  if (node.nodeType === Node.TEXT_NODE) {
    before(node);
    return count + [...node.data.slice(0, offset).replace(/\u200b/g, "")].length;
  }
  const child = node.childNodes[offset];
  if (child) before(child);
  else {
    before(node);
    if (node !== root) count += atomLength(node);
    else count = atomLength(root);
  }
  return count;
}

function getSelectionRange(root) {
  const sel = getSelection();
  if (!sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!root.contains(r.startContainer) || !root.contains(r.endContainer)) return null;
  const a = atomOffset(root, r.startContainer, r.startOffset);
  const b = atomOffset(root, r.endContainer, r.endOffset);
  return { start: Math.min(a, b), end: Math.max(a, b) };
}

// Puts the selection at atom indexes [start, end).
function setSelectionRange(root, start, end) {
  const find = (index) => {
    let left = index;
    const walk = (node) => {
      for (let i = 0; i < node.childNodes.length; i++) {
        const n = node.childNodes[i];
        const len = atomLength(n);
        if (n.nodeType === Node.TEXT_NODE) {
          if (left <= len) {
            // walk code points to a UTF-16 offset
            let units = 0;
            let k = 0;
            for (const ch of n.data) {
              if (k === left) break;
              units += ch.length;
              k++;
            }
            return [n, units];
          }
          left -= len;
        } else if (n.nodeName === "BR" || n.dataset?.cmd) {
          if (left === 0) return [node, i];
          left -= 1;
        } else {
          if (left <= len) {
            const found = walk(n);
            if (found) return found;
          }
          left -= len;
        }
      }
      return left === 0 ? [node, node.childNodes.length] : null;
    };
    return walk(root) ?? [root, root.childNodes.length];
  };
  const [sn, so] = find(start);
  const [en, eo] = find(end);
  const range = document.createRange();
  range.setStart(sn, so);
  range.setEnd(en, eo);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}
