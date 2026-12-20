// Shows dialogue markup as what it means: [c1]red[c] as red text, [$wait:0.5] as a pause chip, and so on.
import { h } from "./dom.js";

const COLORS = { c1: "red", c2: "green", c3: "blue" };
const TOKEN = /\[(c[123])\]|\[c\]|\[\$([A-Za-z_]+)(?::([^\]]*))?\]/g;

export function renderText(text) {
  const root = h("span.text");
  let parent = root;
  let last = 0;
  for (const m of (text ?? "").matchAll(TOKEN)) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) {
      const span = h(`span.color.${COLORS[m[1]]}`);
      root.append(span);
      parent = span;
    } else if (m[0] === "[c]") {
      parent = root;
    } else {
      parent.append(commandChip(m[2], m[3]));
    }
  }
  if (last < (text ?? "").length) parent.append(text.slice(last));
  return root;
}

// Picture commands: [$show:Name,0.3,pop] / [$showf:Name,0,shake]: the picture, then options after commas: the fade-in
// seconds (0 = at once; the game's default when left out), "pop" (a cut-in pops out), "shake" (a fullscreen picture
// shakes). Matches GP's PictureCommand.
export const PICTURE_FADE = { show: 0.5, showf: 0.3 };

export function parsePicture(param) {
  const [name, ...options] = (param ?? "").split(",");
  const p = { name: name.trim(), fade: null, pop: false, shake: false, bad: [] };
  for (const o of options.map((x) => x.trim())) {
    if (o === "pop") p.pop = true;
    else if (o === "shake") p.shake = true;
    else if (/^\d+(\.\d+)?$/.test(o)) p.fade = Number(o);
    else p.bad.push(o);
  }
  return p;
}

export const pictureParam = ({ name, fade, pop, shake }) =>
  [name, fade != null ? String(fade) : null, pop ? "pop" : null, shake ? "shake" : null].filter((x) => x != null).join(",");

export function pictureLabel(param) {
  const p = parsePicture(param);
  return [p.name, p.fade != null ? (p.fade ? `${p.fade}s` : "at once") : null, p.pop ? "pop" : null, p.shake ? "shake" : null].filter(Boolean).join(" · ");
}

function commandChip(name, param) {
  if (name === "wait") return h("span.inline-chip.wait", { title: `Pause ${param} s` }, "⏸ ", param, "s");
  if (name.startsWith("show")) return h("span.inline-chip", { title: `[$${name}:${param}]` }, "🖼 ", pictureLabel(param));
  if (name === "play") return h("span.inline-chip", { title: `[$play:${param}]` }, "♪ ", param);
  return h("span.inline-chip", `${name}${param != null ? ": " + param : ""}`);
}

// "FindSister.Yes|!Phone_Got" → "FindSister is Yes or not Phone_Got"
export function describeCondition(condition) {
  const c = (condition ?? "").trim();
  if (!c || c === "else" || c === "Otherwise") return "Otherwise";
  const anyParts = c.split("|");
  const joinWord = anyParts.length > 1 ? " or " : " and ";
  const parts = anyParts.length > 1 ? anyParts : c.split("%");
  return parts.map((p) => {
    let t = p.trim();
    const not = t.startsWith("!");
    if (not) t = t.slice(1).trim();
    const dot = t.indexOf(".");
    const words = dot > 0 ? `${t.slice(0, dot)} is ${t.slice(dot + 1)}` : t;
    return (not ? "not " : "") + words;
  }).join(joinWord);
}
