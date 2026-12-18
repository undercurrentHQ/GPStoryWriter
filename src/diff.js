// What changed in a conversation between two versions, line by line (matched by LineId): added, removed, and changed
// text (per language), speaker, signal, flag, sound, condition or branch.
import { h } from "./dom.js";
import { describeCondition } from "./markup.js";

const FIELDS = [["speaker", "Speaker"], ["signal", "Signal"], ["flag", "Flag"], ["sfx", "Sound"], ["portrait", "Portrait"], ["when", "Condition"], ["variable", "Variable"]];

// → Map lineId → { lineId, kind, holder } in tree order
function flatten(body) {
  const out = new Map();
  const visit = (list) => {
    for (const n of list ?? []) {
      if (n.lineId != null) out.set(n.lineId, { lineId: n.lineId, kind: n.kind === "line" || n.kind === "action" ? n.kind : n.kind + " header", holder: n.kind === "choice" || n.kind === "condition" ? { ...(n.header ?? {}) } : n });
      for (const o of n.options ?? []) {
        if (o.lineId != null) out.set(o.lineId, { lineId: o.lineId, kind: n.kind === "choice" ? "option" : "branch", holder: o });
        visit(o.body);
      }
      for (const c of n.cases ?? []) visit(c.body);
    }
  };
  visit(body);
  return out;
}

const plain = (t) => (t ?? "").replace(/\[[^\]]*\]/g, "").trim();

export function diffConversation(oldData, newData, locales) {
  const a = flatten(oldData?.body);
  const b = flatten(newData?.body);
  const rows = [];
  for (const [id, now] of b) {
    const was = a.get(id);
    if (!was) { rows.push({ type: "added", now }); continue; }
    const changes = [];
    for (const l of locales) {
      const x = was.holder.text?.[l.code] ?? "";
      const y = now.holder.text?.[l.code] ?? "";
      if (x !== y) changes.push({ label: l.name, before: x, after: y, text: true });
    }
    for (const [f, label] of FIELDS) {
      const x = was.holder[f] ?? "";
      const y = now.holder[f] ?? "";
      if (JSON.stringify(x) !== JSON.stringify(y)) changes.push({ label, before: typeof x === "string" ? x : JSON.stringify(x), after: typeof y === "string" ? y : JSON.stringify(y) });
    }
    if (changes.length) rows.push({ type: "changed", now, changes });
  }
  for (const [id, was] of a) if (!b.has(id)) rows.push({ type: "removed", was });
  const order = [...a.keys()].filter((k) => b.has(k));
  const orderNow = [...b.keys()].filter((k) => a.has(k));
  const moved = order.some((k, i) => k !== orderNow[i]);
  return { rows, moved, nameChanged: oldData?.name !== newData?.name ? [oldData?.name, newData?.name] : null };
}

// Word-level-ish highlight: common start and end kept plain, the middle marked.
function inline(before, after) {
  const x = plain(before);
  const y = plain(after);
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  return [
    h("div.diff-before", x.slice(0, s), h("del", x.slice(s, x.length - e)), x.slice(x.length - e)),
    h("div.diff-after", y.slice(0, s), h("ins", y.slice(s, y.length - e)), y.slice(y.length - e)),
  ];
}

export function renderDiff(diff, { source, ctx, file }) {
  const { rows, moved, nameChanged } = diff;
  if (!rows.length && !moved && !nameChanged) return h("p.muted", "No differences from what you have now.");
  const say = (holder) => plain(holder.text?.[source]) || (holder.when != null ? describeCondition(holder.when) : "") || "(no text)";
  const link = (id) => (ctx && file ? h("a.dim", { href: `${ctx.base}/conversations/${encodeURIComponent(file)}/${id}` }, `#${id}`) : h("span.dim", `#${id}`));
  const counts = ["added", "changed", "removed"].map((t) => [t, rows.filter((r) => r.type === t).length]).filter(([, n]) => n);
  return h("div.diff",
    h("p.hint", counts.map(([t, n]) => `${n} ${t}`).join(" · ") || "Only the order changed.", moved ? " · lines were moved" : "",
      nameChanged ? ` · renamed ${nameChanged[0]} → ${nameChanged[1]}` : "", " (compared with what you have now)"),
    rows.map((r) => {
      const n = r.now ?? r.was;
      const who = n.holder.speaker ? h("b", n.holder.speaker, " ") : null;
      if (r.type === "added") return h("div.diff-row.added", h("span.diff-tag", "+ added"), link(n.lineId), " ", who, say(n.holder));
      if (r.type === "removed") return h("div.diff-row.removed", h("span.diff-tag", "− removed"), h("span.dim", `#${n.lineId} `), who, say(n.holder));
      return h("div.diff-row.changed", h("span.diff-tag", "~ changed"), link(n.lineId), " ", who, h("span.dim", n.kind !== "line" ? `(${n.kind})` : ""),
        r.changes.map((c) => h("div.diff-change", h("span.diff-field", c.label), c.text ? inline(c.before, c.after) : h("span", h("del", c.before || "—"), " → ", h("ins", c.after || "—")))));
    }));
}
