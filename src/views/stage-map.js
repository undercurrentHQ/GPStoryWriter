// The story map of a topdown game: the ways between its stages, and for each stage what starts its conversations, what
// those lead to, and what they open elsewhere (the flags, states, items and read conversations other things wait for).
import { h } from "../dom.js";
import { walk } from "../lint.js";
import { signalsIn, conversationArgs, stageStarts, stageConditions } from "../storyflow.js";
import { placesOf, pickUpOf } from "../markers.js";
import { describeWhen } from "./world.js";
import { playStage } from "./player.js";

const always = (when) => !when?.requirements?.length;
const itemOf = (flag) => (flag.endsWith("_Got") ? flag.slice(0, -4) : null);

// Flags and states a conversation sets, wherever in it.
function setsOf(conv) {
  const out = new Set();
  walk(conv.body, (n) => { for (const holder of [n, n.header]) if (holder?.flag) out.add(holder.flag); });
  return [...out];
}

export function stageMap(root, ctx, { link, coverage }) {
  const { data } = ctx;
  const p = data.project;
  const starts = stageStarts(p).filter((s) => data.byName.has(s.name));
  const reached = new Set();

  // what waits for something: name → [where]. A pick-up counts for its item and its item's flag.
  const waits = new Map();
  for (const { when, where } of stageConditions(p)) {
    for (const q of when.requirements ?? []) {
      if (q.not || !q.value) continue;
      const key = q.kind === "Item" ? `item:${q.value}` : q.kind === "ConversationRead" ? `read:${q.value}` : itemOf(q.value) ? `item:${itemOf(q.value)}` : q.value;
      (waits.get(key) ?? waits.set(key, new Set()).get(key)).add(where);
    }
  }
  const opens = (keys) => [...new Set(keys.flatMap((k) => [...(waits.get(k) ?? [])]))];
  const opensTag = (keys) => { const to = opens(keys); return to.length ? h("span.map-tag.opens", { title: "Something there waits for this" }, `🔓 ${to.join(", ")}`) : null; };

  function chain(name, seen) {
    reached.add(name);
    if (seen.has(name)) return h("li", link(name), h("span.dim", " (again, above)"));
    seen.add(name);
    const conv = data.byName.get(name).data;
    const signals = signalsIn(conv.body, data.signals);
    const next = [...new Set(signals.flatMap((s) => conversationArgs(s, data)))];
    const goes = [...new Set(signals.flatMap((s) => (s.spec?.args ?? []).flatMap((a, i) => (a.kind === "Stage" && s.args[i] ? [s.args[i]] : []))))];
    const sets = setsOf(conv);
    return h("li", link(name),
      goes.map((id) => h("span.map-tag.next", "→ ", stageLink(id))),
      sets.map((f) => h("span.map-tag", `⚑ ${f}`)),
      opensTag([...sets, `read:${name}`]),
      next.length ? h("ul", next.map((n) => chain(n, seen))) : null);
  }
  const stageLink = (id) => (p.stages.some((s) => s.id === id) ? h("a", { href: `${ctx.base}/stages/${id}` }, id) : h("span.bad", { title: "No stage with this Id" }, id));

  // ---- Ways between the stages: doors, and conversations that go there ----
  const ways = [];
  for (const s of p.stages) for (const o of s.objects ?? []) if (o.to) ways.push({ from: s.id, to: o.to, by: o.id, when: o.when });
  const stagesOf = new Map();
  for (const s of starts) {
    const visit = (name, seen = new Set()) => {
      if (seen.has(name)) return;
      seen.add(name);
      (stagesOf.get(name) ?? stagesOf.set(name, new Set()).get(name)).add(s.stage);
      for (const sig of signalsIn(data.byName.get(name).data.body, data.signals)) for (const n of conversationArgs(sig, data)) visit(n, seen);
    };
    visit(s.name);
  }
  for (const [name, from] of stagesOf) {
    for (const s of signalsIn(data.byName.get(name).data.body, data.signals)) {
      (s.spec?.args ?? []).forEach((a, i) => { if (a.kind === "Stage" && s.args[i]) for (const f of from) if (f !== s.args[i]) ways.push({ from: f, to: s.args[i], by: name, conversation: true }); });
    }
  }
  const canReach = new Set(p.stages.length ? [p.stages[0].id] : []);
  for (let grew = true; grew;) {
    grew = false;
    for (const w of ways) if (canReach.has(w.from) && !canReach.has(w.to)) { canReach.add(w.to); grew = true; }
  }

  root.append(h("p.hint", "Where conversations start on each stage, what they lead to, and what they open elsewhere (🔓), as the story data says it. The game's code can start others."),
    coverage() ?? "",
    h("section.card.map-ways", h("div.card-head", h("b", "Ways between stages")),
      h("ul.map-tree", p.stages.map((s, i) => {
        const out = ways.filter((w) => w.from === s.id);
        return h("li", stageLink(s.id), i === 0 ? h("span.dim", " (a new game starts here)") : null,
          canReach.has(s.id) ? null : h("span.warn", " no way here from the first stage"),
          out.length ? h("ul", out.map((w) => h("li", "→ ", stageLink(w.to), h("span.dim", w.conversation ? " in the conversation " : " by "), w.conversation ? link(w.by) : w.by,
            always(w.when) ? null : h("span.map-tag", `if ${describeWhen(w.when)}`)))) : null);
      }))));

  // ---- Each stage ----
  p.stages.forEach((s, i) => {
    const seen = new Set();
    const groups = new Map();
    for (const e of starts.filter((x) => x.stage === s.id)) (groups.get(e.how) ?? groups.set(e.how, []).get(e.how)).push(e);
    const places = placesOf(data, s);
    const given = places.filter((q) => pickUpOf((s.objects ?? []).find((o) => o.id === q.id), q)).map((q) => ({ id: q.id, item: pickUpOf((s.objects ?? []).find((o) => o.id === q.id), q).item }));
    for (const o of s.objects ?? []) if (o.pickUp?.item && !places.some((q) => q.id === o.id)) given.push({ id: o.id, item: o.pickUp.item });
    const conditionOf = (e) => {
      const o = (s.objects ?? []).find((x) => x.id === e.object);
      const all = [o?.visibleWhen, o?.kind === "Door" ? null : o?.when, e.rule?.when].filter((w) => !always(w)).map(describeWhen);
      return all.length ? h("span.map-when", `if ${all.join(", and ")}: `) : null;
    };
    root.append(h("section.card.map-scene",
      h("div.card-head", h("b", `${i + 1}. `, stageLink(s.id)), h("span.spacer"),
        h("button.btn.small-btn", { type: "button", title: "Play from this stage, with the flags and items of the last play", onclick: () => playStage(ctx, { stage: s.id }) }, "▶ Play")),
      groups.size ? [...groups].map(([how, list]) => h("div.map-start", h("div.map-how", how), h("ul.map-tree", list.map((e) => {
        const li = chain(e.name, seen);
        const when = conditionOf(e);
        if (when) li.prepend(when);
        return li;
      })))) : h("p.dim", "Nothing starts a conversation here."),
      given.length ? h("div.map-start", h("div.map-how", "to pick up"), h("ul.map-tree", given.map((g) => h("li", `◇ ${g.item}`, h("span.dim", ` from ${g.id}`), opensTag([`item:${g.item}`]))))) : null));
  });

  // ---- The rest ----
  const loose = data.conversations.map((c) => c.data.name).filter((n) => !reached.has(n));
  if (loose.length) {
    root.append(h("section.card.map-scene",
      h("div.card-head", h("b", "Not reached from a stage"), h("span.dim", `${loose.length}`)),
      h("p.hint.small", "Nothing on a stage starts these, or leads to them (the game's code may)."),
      h("div.map-loose", loose.map(link))));
  }
}
