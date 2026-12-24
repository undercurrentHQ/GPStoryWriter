// Stages (topdown games): Unity owns each map and where things are on it; here is what they say, and when. Doors, things
// to talk to and trigger areas are known by the Ids of their markers in Unity (FORMAT.md, stages).
import { h, fail, toast } from "../dom.js";
import { pick, menu, ask, confirm } from "../pickers.js";
import { parseSignals } from "../project.js";
import { walk } from "../lint.js";
import { ruleList, whenDialog, describeWhen } from "./world.js";
import { soundButton } from "./media-ui.js";
import { codeToggle, pickerButton, convLink, validId } from "./content.js";

const KINDS = {
  Object: { icon: "💬", label: "Things to talk to or use", one: "Thing", hint: "An NPC, a fridge, a sign…" },
  Door: { icon: "🚪", label: "Doors and ways out", one: "Door", hint: "Leads to another stage, or stays closed" },
  Area: { icon: "▦", label: "Areas", one: "Area", hint: "Something happens when the player walks in" },
};
const PLACE_ICONS = { StartPoint: "⚐", Spot: "＋" };

let selected = { stage: null, object: null };

// Where things are on the stage's map: Unity's last report, else what the export brought.
const placesOf = (data, stage) => data.unity?.stagePlaces?.[stage.id] ?? stage.places ?? [];

export function stages(root, ctx) {
  const p = ctx.data.project;
  const list = (p.stages ??= []);
  if (ctx.item && ctx.item !== selected.from) {
    // opened by a link (#/p/<game>/stages/<id>)
    selected = { stage: ctx.item, object: null, from: ctx.item };
  }
  const stage = list.find((s) => s.id === selected.stage) ?? list[0] ?? null;
  const change = () => {
    ctx.session.projectChanged();
    ctx.redraw();
  };
  const select = (id, object = null) => {
    selected = { ...selected, stage: id, object };
    ctx.redraw();
  };

  async function addStage() {
    const id = await ask({ title: "New stage", label: "Id (letters and digits, kept for good once saves exist)", validate: validId(list.map((s) => s.id), "a stage") });
    if (!id) return;
    list.push({ id, arrivalRules: [], objects: [] });
    ctx.session.projectChanged();
    select(id);
  }

  root.append(
    h("div.section-head", h("p.hint", "The maps are made in Unity. Here: what things on them say, and when. A new game starts in the first stage."),
      h("button.btn.small-btn", { type: "button", onclick: () => addStage().catch(fail) }, "＋ Stage")),
    h("div.stage-tabs", { role: "tablist" }, list.map((s, i) => h(`button.chip${s === stage ? ".on" : ""}`, { type: "button", role: "tab", "aria-selected": String(s === stage), onclick: () => select(s.id) },
      `${i + 1}. ${s.id}`))),
    stage ? stageEditor(ctx, stage, { change, select }) : h("p.dim", "No stages yet."));
}

function stageEditor(ctx, s, { change, select }) {
  const p = ctx.data.project;
  const places = placesOf(ctx.data, s);
  const objects = (s.objects ??= []);
  const index = p.stages.indexOf(s);
  const missing = places.filter((q) => KINDS[q.kind] && !objects.some((o) => o.id === q.id));

  async function deleteStage() {
    const blockers = [
      ...p.stages.filter((x) => x !== s).flatMap((x) => (x.objects ?? []).filter((o) => o.to === s.id).map((o) => `door ${o.id} in ${x.id}`)),
      ...[...signalUses(ctx.data, "Stage", s.id)].map((n) => `conversation ${n}`),
    ];
    if (blockers.length) return toast(`${s.id} is still used: ${blockers.join(", ")}.`, "bad", 6000);
    if (!(await confirm("Delete stage", `Delete ${s.id} and what its things say? Unity removes its asset; its map (the prefab) stays until you delete it.`, "Delete", true))) return;
    p.stages.splice(index, 1);
    ctx.session.projectChanged();
    select(null);
  }

  async function addObject(anchor) {
    const kind = await pick(anchor, { title: "Add to the stage", items: Object.entries(KINDS).map(([k, v]) => ({ value: k, label: v.one, hint: v.hint, icon: v.icon })) });
    if (!kind) return;
    const taken = [...objects, ...places].map((o) => o.id);
    const id = await ask({ title: `New ${KINDS[kind].one.toLowerCase()} in ${s.id}`, label: "Id (letters and digits). Place it in Unity with a Stage Marker of this Id.", validate: validId(taken, "something here") });
    if (!id) return;
    objects.push(newObject(id, kind));
    ctx.session.projectChanged();
    select(s.id, id);
  }

  const move = (by) => {
    p.stages.splice(index, 1);
    p.stages.splice(index + by, 0, s);
    change();
  };

  return h("div",
    stageMap(ctx, s, places, (id) => select(s.id, id)),
    h("section.card",
      h("div.card-head", h("h2", s.id), index === 0 ? h("span.chip", "a new game starts here") : null, h("span.spacer"),
        h("button.mini", { type: "button", title: "More", "aria-label": `${s.id} menu`, onclick: (e) => menu(e.currentTarget, [
          index > 0 ? { icon: "↑", label: "Move earlier", run: () => move(-1) } : null,
          index < p.stages.length - 1 ? { icon: "↓", label: "Move later", run: () => move(1) } : null,
          { icon: "🗑", label: "Delete stage", danger: true, run: () => deleteStage() },
        ].filter(Boolean)).catch(fail) }, "⋯")),
      h("dl.facts.edit",
        h("dt", "Ambience"), h("dd",
          pickerButton(s.ambience, "none", (a) => pick(a, { title: "Ambience (loops while here)", items: [{ value: null, label: "None", icon: "∅" }, ...(p.sounds ?? []).map((x) => ({ value: x, label: x, icon: "♪" }))], current: s.ambience ?? null, search: true })
            .then((v) => { if (v === undefined) return; if (v) s.ambience = v; else delete s.ambience; change(); })),
          s.ambience ? [" ", soundButton(ctx, s.ambience)] : null),
        h("dt", "Code"), h("dd.toggles", codeToggle(s, change)),
        s.prefab ? [h("dt", "Map"), h("dd.dim.stage-path", s.prefab)] : null),
      h("h3", "On arrival"),
      h("p.hint", "Checked top to bottom each time the player arrives; the first that applies starts its conversation."),
      ruleList(ctx, (s.arrivalRules ??= []), () => ctx.session.projectChanged()),
      s.arrivalRules.length ? h("label.stage-delay", "after ", numberField(s.arrivalDelay ?? 0, (v) => { if (v) s.arrivalDelay = v; else delete s.arrivalDelay; ctx.session.projectChanged(); }, "Seconds before the arrival conversation"), " seconds (the player can't move meanwhile)") : null),
    h("div.section-head", h("h2", "On the map"), h("span.spacer"), h("button.btn.small-btn", { type: "button", onclick: (e) => addObject(e.currentTarget).catch(fail) }, "＋ Add")),
    Object.entries(KINDS).map(([kind, k]) => {
      const own = objects.filter((o) => (o.kind ?? "Object") === kind);
      return own.length ? h("section", h("h3", `${k.icon} ${k.label}`), h("div.grid.stage-objects", own.map((o) => objectCard(ctx, s, o, places, { change, select })))) : null;
    }),
    missing.length ? h("section.card", h("h3", "In Unity, not written for yet"), h("p.hint", "Unity keeps what these have until you add them here."),
      h("div.stage-missing", missing.map((q) => h("button.chip.add", { type: "button", onclick: () => { objects.push(newObject(q.id, q.kind)); ctx.session.projectChanged(); select(s.id, q.id); } }, `＋ ${KINDS[q.kind].icon} ${q.id}`)))) : null);
}

const newObject = (id, kind) => (kind === "Door" ? { id, kind } : { id, kind, rules: [] });

// ---- The map: dots where Unity has things -------------------------------------------------------------

function stageMap(ctx, s, places, onPick) {
  if (!places.length) return h("p.hint", "Unity's next sync shows here where things are on the map.");
  const xs = places.map((q) => q.x), ys = places.map((q) => q.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const w = Math.max(maxX - minX, 1), ht = Math.max(maxY - minY, 1);
  // the map's own proportions, within limits so a long corridor stays readable
  const ratio = Math.min(4, Math.max(1.2, w / ht));
  return h("div.stage-map", { style: { aspectRatio: String(ratio) }, role: "group", "aria-label": `Map of ${s.id}` },
    places.map((q) => {
      const o = (s.objects ?? []).find((x) => x.id === q.id);
      const style = { left: `${6 + ((q.x - minX) / w) * 88}%`, top: `${10 + ((maxY - q.y) / ht) * 78}%` };
      const kind = KINDS[q.kind];
      if (!kind) return h("span.stage-dot.point", { style, title: q.kind === "StartPoint" ? `Start point ${q.id}: the player arrives here, facing ${(q.facing ?? "down").toLowerCase()}` : `Spot ${q.id}: used by the stage's code` }, PLACE_ICONS[q.kind] ?? "·", h("span.stage-dot-name", q.id));
      const says = o && (o.rules?.length || o.default || o.locked || o.to);
      return h(`button.stage-dot${selected.object === q.id ? ".on" : ""}${says ? "" : ".silent"}`, { type: "button", style, title: `${kind.one} ${q.id}${q.name ? ` (${q.name})` : ""}`, onclick: () => onPick(q.id) },
        kind.icon, h("span.stage-dot-name", q.id));
    }));
}

// ---- One thing on the map -----------------------------------------------------------------------------

const always = (when) => !when?.requirements?.length;

function objectCard(ctx, s, o, places, { change }) {
  const p = ctx.data.project;
  const kind = o.kind ?? "Object";
  const place = places.find((q) => q.id === o.id);
  const isDoor = kind === "Door";
  const whenButton = (key, empty) => h("button.btn.cond-value", { type: "button", onclick: async () => {
    const v = await whenDialog(ctx, o[key]);
    if (!v) return;
    if (always(v)) delete o[key];
    else o[key] = v;
    change();
  } }, always(o[key]) ? empty : describeWhen(o[key]));
  const conversations = (none) => [{ value: null, label: none, icon: "∅" }, ...[...ctx.data.byName.keys()].sort().map((n) => ({ value: n, label: n, icon: "💬" }))];
  const conversation = (key, empty, title) => [
    pickerButton(o[key], empty, (a) => pick(a, { title, items: conversations("None"), current: o[key] ?? null, search: true })
      .then((v) => { if (v === undefined) return; if (v) o[key] = v; else delete o[key]; change(); })),
    o[key] ? [" ", convLink(ctx, o[key])] : null];

  const card = h(`div.card.stage-object${selected.object === o.id ? ".on" : ""}`,
    h("div.card-head", h("h3", o.id), place?.name ? h("span.dim", place.name) : null, h("span.spacer"),
      h("button.mini", { type: "button", title: "More", "aria-label": `${o.id} menu`, onclick: (e) => menu(e.currentTarget, [
        { icon: "✕", label: place ? "Stop writing for it here" : "Remove", hint: place ? "Unity keeps what it has now" : undefined, danger: true, run: () => { s.objects.splice(s.objects.indexOf(o), 1); change(); } },
      ]).catch(fail) }, "⋯")),
    place || !places.length ? null : h("p.warn.small", "Not on the map yet: place it in Unity with a Stage Marker of this Id."),
    h("dl.facts.edit",
      isDoor ? [
        h("dt", "Leads to"), h("dd", o.toDoor ? h("span", `door ${o.toDoor}`, h("span.dim", " (set in Unity)")) : destination(ctx, o, change)),
        o.to || o.toDoor ? [h("dt", "Can go through"), h("dd", whenButton("when", "always"))] : null,
        h("dt", "When closed"), h("dd", conversation("locked", "nothing is said", "Conversation when they can't go through")),
      ] : [
        kind === "Object" ? [h("dt", "There"), h("dd", whenButton("visibleWhen", "always"))] : null,
        h("dt", kind === "Area" ? "Triggers" : "Can be used"), h("dd", whenButton("when", "always")),
      ],
      o.unity?.length ? [h("dt", "In Unity"), h("dd.dim", o.unity.join(", "))] : null),
    isDoor ? null : [
      h("div.side-head", kind === "Area" ? "When the player walks in" : "When used"),
      ruleList(ctx, (o.rules ??= []), () => ctx.session.projectChanged()),
      h("p.stage-default", h("span.dim", "otherwise "), conversation("default", "nothing", "When no rule applies"))]);
  if (selected.object === o.id && selected.scrolled !== o.id) {
    selected.scrolled = o.id;
    requestAnimationFrame(() => card.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }
  return card;
}

function destination(ctx, o, change) {
  const p = ctx.data.project;
  const target = p.stages.find((x) => x.id === o.to);
  const points = target ? placesOf(ctx.data, target).filter((q) => q.kind === "StartPoint") : [];
  return [
    pickerButton(o.to, "nowhere (always closed)", (a) => pick(a, { title: "Leads to", items: [{ value: null, label: "Nowhere (always closed)", icon: "∅" }, ...p.stages.map((x) => ({ value: x.id, label: x.id, icon: "🗺" }))], current: o.to ?? null })
      .then((v) => { if (v === undefined || v === (o.to ?? null)) return; if (v) o.to = v; else delete o.to; delete o.startPoint; change(); })),
    o.to && !target ? h("span.bad", ` no stage called ${o.to}`) : null,
    target ? [" at ", pickerButton(o.startPoint, "its first start point", (a) => pick(a, {
      title: `Where in ${o.to}`, items: [{ value: null, label: "Its first start point", icon: "∅" }, ...points.map((q) => ({ value: q.id, label: q.id, hint: `facing ${(q.facing ?? "down").toLowerCase()}`, icon: "⚐" }))], current: o.startPoint ?? null,
      emptyText: "Unity's next sync lists its start points.",
    }).then((v) => { if (v === undefined) return; if (v) o.startPoint = v; else delete o.startPoint; change(); })),
    o.startPoint && points.length && !points.some((q) => q.id === o.startPoint) ? h("span.bad", " not on its map") : null] : null];
}

function numberField(value, onCommit, title) {
  const el = h("input.input.number", { type: "number", min: 0, step: 0.5, title, onchange: () => onCommit(Math.max(0, Number(el.value) || 0)) });
  el.value = value;
  return el;
}

// Conversations with a signal whose argument of this kind names the id.
function signalUses(data, kind, id) {
  const found = new Set();
  for (const c of data.conversations) {
    walk(c.data.body, (n) => {
      for (const holder of [n, n.header].filter(Boolean)) {
        for (const s of parseSignals(holder.signal, data.signals)) (s.spec?.args ?? []).forEach((a, i) => { if (a.kind === kind && s.args[i] === id) found.add(c.data.name); });
      }
    });
  }
  return found;
}
