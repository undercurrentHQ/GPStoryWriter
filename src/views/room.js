// A room's clickable things (hotspots) drawn over its background: drag to move, drag the corner to resize, click to edit.
// Coordinates are canvas units from the background's top left (512 × 288). Unity's sync builds them into the room's prefab.
import { h, fail, toast } from "../dom.js";
import { pick, menu, ask, confirm } from "../pickers.js";
import { mediaUrl } from "../media.js";
import { imageSlot, soundButton } from "./media-ui.js";
import { textField, setText, toggle, pickerButton } from "./content.js";
import { whenDialog, ruleList, describeWhen } from "./world.js";

const CANVAS_W = 512, CANVAS_H = 288;
const NAME = /^[A-Za-z0-9][A-Za-z0-9 _\-()]*$/;
let selected = null;   // "<location>/<hotspot id>"

const projectChanged = (ctx) => ctx.session.projectChanged();
const r2 = (v) => Math.round(v * 100) / 100;

export function roomSection(ctx, l) {
  if (l.is2D) return [h("h3", "In the room"), h("p.hint", "A 2D scene: its clickable things are placed in Unity.")];
  if (l.hotspots == null) {
    if (l.prefab) return [h("h3", "In the room"), h("p.hint", "Bring in this room from Unity first: export again in Unity, then on the overview page choose its StoryWriterExport folder.")];
    return [h("h3", "In the room"), h("button.btn.small-btn", { type: "button", onclick: () => { l.hotspots = []; projectChanged(ctx); ctx.redraw(); } }, "Start placing clickable things")];
  }
  const current = l.hotspots.find((s) => `${l.id}/${s.id}` === selected);
  return [
    h("div.section-head", h("h3", "In the room"),
      h("button.btn.small-btn", { type: "button", onclick: () => addHotspot(ctx, l).catch(fail) }, "＋ Clickable thing")),
    h("p.hint", "Drag to move, drag the corner to resize, click to edit. Dashed: a click area (no picture drawn); faint: hidden at the start."),
    canvas(ctx, l),
    current ? inspector(ctx, l, current) : null,
  ];
}

async function addHotspot(ctx, l) {
  const id = await ask({
    title: "New clickable thing", label: "Name (unique in this room)",
    validate: (v) => (!v ? "Give it a name." : !NAME.test(v) ? "Letters, digits, spaces, _ - ( )." : l.hotspots.some((s) => s.id.toLowerCase() === v.toLowerCase()) ? "That name is taken." : ""),
  });
  if (!id) return;
  l.hotspots.push({ id, x: CANVAS_W / 2 - 30, y: CANVAS_H / 2 - 20, w: 60, h: 40, invisible: true });
  selected = `${l.id}/${id}`;
  projectChanged(ctx);
  ctx.redraw();
}

// ---- Canvas -------------------------------------------------------------------------------------------

function canvas(ctx, l) {
  const bg = h("img.room-bg", { alt: "", draggable: false });
  if (l.picture) mediaUrl(ctx.data, l.picture).then((u) => { if (u) bg.src = u; }, () => {});
  const stage = h("div.room-stage", bg);
  const wrap = h("div.room-canvas", stage);
  const scale = () => stage.clientWidth / CANVAS_W;

  for (const s of l.hotspots) {
    const img = h("img", { alt: "", draggable: false, hidden: true });
    if (s.picture) mediaUrl(ctx.data, s.picture).then((u) => { if (u) { img.src = u; img.hidden = false; } }, () => {});
    const handle = s.locked ? null : h("span.hs-resize");
    const box = h(`div.hotspot${`${l.id}/${s.id}` === selected ? ".on" : ""}${s.invisible ? ".area" : ""}${s.hidden || s.visibleWhen ? ".faint" : ""}${s.locked ? ".locked" : ""}`,
      { title: s.id }, img, h("span.hs-name", s.id), handle);
    const place = () => Object.assign(box.style, { left: `${(s.x / CANVAS_W) * 100}%`, top: `${(s.y / CANVAS_H) * 100}%`, width: `${(s.w / CANVAS_W) * 100}%`, height: `${(s.h / CANVAS_H) * 100}%` });
    place();

    box.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      const resizing = ev.target === handle;
      const start = { x: ev.clientX, y: ev.clientY, sx: s.x, sy: s.y, sw: s.w, sh: s.h };
      let moved = false;
      try { box.setPointerCapture(ev.pointerId); } catch { /* not an active pointer */ }
      const onMove = (e) => {
        if (s.locked) return;
        const dx = (e.clientX - start.x) / scale(), dy = (e.clientY - start.y) / scale();
        if (!moved && Math.abs(dx) + Math.abs(dy) < 1.5) return;
        moved = true;
        if (resizing) {
          s.w = Math.max(4, Math.round(start.sw + dx));
          s.h = Math.max(4, Math.round(start.sh + dy));
        } else {
          s.x = Math.round(start.sx + dx);
          s.y = Math.round(start.sy + dy);
        }
        place();
      };
      const onUp = () => {
        box.removeEventListener("pointermove", onMove);
        box.removeEventListener("pointerup", onUp);
        selected = `${l.id}/${s.id}`;
        if (moved) projectChanged(ctx);
        ctx.redraw();
      };
      box.addEventListener("pointermove", onMove);
      box.addEventListener("pointerup", onUp);
    });
    stage.append(box);
  }
  return wrap;
}

// ---- Inspector -------------------------------------------------------------------------------------------

function inspector(ctx, l, s) {
  const p = ctx.data.project;
  const change = () => {
    projectChanged(ctx);
    ctx.redraw();
  };
  const setOrDelete = (key, value) => {
    if (value == null || value === "" || value === false) delete s[key];
    else s[key] = value;
    change();
  };
  const number = (key) => {
    const el = h("input.input.num", { type: "number", step: 1, disabled: !!s.locked, onchange: () => {
      const v = Number(el.value);
      if (!Number.isFinite(v)) return;
      s[key] = r2(key === "w" || key === "h" ? Math.max(1, v) : v);
      change();
    } });
    el.value = s[key] ?? 0;
    return h("label.num-field", key.toUpperCase(), " ", el);
  };

  const stateRow = (ruleKey, flagKey, labels) => {
    const mode = s[ruleKey] ? "when" : s[flagKey] ? "off" : "on";
    return h("dd",
      h("select.input", { onchange: async (e) => {
        if (e.target.value === "when") {
          const v = await whenDialog(ctx, s[ruleKey]);
          if (!v) return ctx.redraw();
          s[ruleKey] = v;
          delete s[flagKey];
        } else {
          delete s[ruleKey];
          if (e.target.value === "off") s[flagKey] = true;
          else delete s[flagKey];
        }
        change();
      } }, h("option", { value: "on", selected: mode === "on" }, labels[0]), h("option", { value: "off", selected: mode === "off" }, labels[1]),
      h("option", { value: "when", selected: mode === "when" }, "Only when…")),
      s[ruleKey] ? h("button.btn.cond-value", { type: "button", onclick: async () => {
        const v = await whenDialog(ctx, s[ruleKey]);
        if (v) { s[ruleKey] = v; change(); }
      } }, describeWhen(s[ruleKey])) : null);
  };

  const tooltipKey = s.tooltip?.key;
  const pickUp = s.pickUp;
  const usedByCode = (s.unity ?? []).some((u) => u.startsWith("used by"));

  async function remove() {
    if (usedByCode) return toast(`${s.id} is ${s.unity.find((u) => u.startsWith("used by"))}: remove it in Unity.`, "bad", 6000);
    if (s.id.includes("/")) return toast(`${s.id} is inside another object: remove it in Unity.`, "bad", 6000);
    if (!(await confirm("Delete", `Delete ${s.id} from ${l.id}?`, "Delete", true))) return;
    l.hotspots.splice(l.hotspots.indexOf(s), 1);
    selected = null;
    change();
  }

  return h("section.card.hotspot-editor",
    h("div.card-head", h("h3", s.id), s.locked ? h("span.chip", "placed in Unity") : null, h("span.spacer"),
      h("button.mini", { type: "button", title: "More", onclick: (e) => menu(e.currentTarget, [
        { icon: "🗑", label: "Delete", danger: true, run: remove },
      ]).catch(fail) }, "⋯"),
      h("button.mini", { type: "button", title: "Close", onclick: () => { selected = null; ctx.redraw(); } }, "✕")),
    s.unity?.length ? h("div.chips", s.unity.map((u) => h("span.chip.unity-only", { title: "Only Unity changes this; the tool keeps it" }, "⚙ ", u))) : null,
    h("dl.facts.edit",
      h("dt", "Picture"), h("dd.picture-row", imageSlot(ctx, { path: s.picture, folder: `media/rooms/${l.id}`, onChange: (v) => setOrDelete("picture", v) }),
        toggle("Click area only (not drawn)", !!s.invisible, (v) => setOrDelete("invisible", v))),
      h("dt", "Place"), h("dd.nums", number("x"), number("y"), number("w"), number("h")),
      h("dt", "Visible"), stateRow("visibleWhen", "hidden", ["Always", "Hidden at the start"]),
      h("dt", "Clickable"), stateRow("clickableWhen", "notClickable", ["Always", "Not at the start"]),
      h("dt", "Tooltip"), h("dd", tooltipKey
        ? [textField(ctx, tooltipKey, { placeholder: "Shown on hover" }), " ", h("button.mini", { type: "button", title: "No tooltip", onclick: () => setOrDelete("tooltip", null) }, "✕")]
        : h("button.pick-btn.empty", { type: "button", onclick: () => {
          const key = `tooltip_${l.id}_${s.id}`.toLowerCase().replace(/[^a-z0-9_]+/g, "_");
          s.tooltip = { table: "UI_Text", key };
          if (!ctx.data.uiText.strings[key]) setText(ctx, key, p.sourceLocale, s.id);
          change();
        } }, "add"))),
    h("h4", "When clicked"),
    h("p.hint", "The first rule that applies starts its conversation; none: the default conversation."),
    ruleList(ctx, s.rules ??= [], () => { if (!s.rules.length) delete s.rules; projectChanged(ctx); }),
    h("dl.facts.edit",
      h("dt", "Default conversation"), h("dd", pickerButton(s.default, "none", (a) => pick(a, { title: "When no rule applies", items: [{ value: null, label: "None", icon: "∅" }, ...[...ctx.data.byName.keys()].sort().map((n) => ({ value: n, label: n }))], current: s.default ?? null, search: true })
        .then((v) => { if (v !== undefined) setOrDelete("default", v); }))),
      h("dt", "Go to"), h("dd", pickerButton(s.location, "stay", (a) => pick(a, { title: "Go to location", items: [{ value: null, label: "Stay", icon: "∅" }, ...p.locations.filter((x) => x.id !== l.id).map((x) => ({ value: x.id, label: x.id, icon: "📍" }))], current: s.location ?? null, search: true })
        .then((v) => { if (v !== undefined) setOrDelete("location", v); }))),
      h("dt", "Pick up"), h("dd", pickerButton(pickUp?.item, "nothing", (a) => pick(a, { title: "Pick up item", items: [{ value: null, label: "Nothing", icon: "∅" }, ...p.items.map((i) => ({ value: i.id, label: i.id, icon: "◇" }))], current: pickUp?.item ?? null, search: true })
        .then((v) => { if (v === undefined) return; setOrDelete("pickUp", v ? { item: v, amount: pickUp?.amount ?? 1, inventory: pickUp?.inventory ?? true, tempFlag: pickUp?.tempFlag ?? false, persistentFlag: pickUp?.persistentFlag ?? false } : null); })),
        pickUp ? [" ",
          toggle("to inventory", !!pickUp.inventory, (v) => { pickUp.inventory = v; change(); }),
          toggle(`Temp_${pickUp.item}_Got`, !!pickUp.tempFlag, (v) => { pickUp.tempFlag = v; change(); }, "Also set the story-scene flag"),
          toggle(`${pickUp.item}_Got`, !!pickUp.persistentFlag, (v) => { pickUp.persistentFlag = v; change(); }, "Also set the flag that lasts for the play-through")] : null),
      h("dt", "Sound"), h("dd", pickerButton(s.sound, "none", (a) => pick(a, { title: "Click sound", items: [{ value: null, label: "None", icon: "∅" }, ...(p.sounds ?? []).map((n) => ({ value: n, label: n, icon: "♪" }))], current: s.sound ?? null, search: true })
        .then((v) => { if (v !== undefined) setOrDelete("sound", v); })), s.sound ? [" ", soundButton(ctx, s.sound)] : null)),
    s.locked ? null : [
      h("h4", "Moves when…"),
      h("p.hint", "The first rule that applies puts its top-left corner there; none: where it is placed above."),
      h("ol.rules.edit", (s.positions ?? []).map((r, i) => h("li.rule-row",
        h("button.btn.cond-value", { type: "button", onclick: async () => { const v = await whenDialog(ctx, r.when); if (v) { r.when = v; change(); } } }, "if ", describeWhen(r.when)),
        h("span.dim", "→"),
        ...["x", "y"].map((k) => {
          const el = h("input.input.num", { type: "number", step: 1, onchange: () => { const v = Number(el.value); if (Number.isFinite(v)) { r[k] = r2(v); change(); } } });
          el.value = r[k];
          return h("label.num-field", k.toUpperCase(), " ", el);
        }),
        h("span.spacer"),
        h("button.mini", { type: "button", title: "Remove", onclick: () => { s.positions.splice(i, 1); if (!s.positions.length) delete s.positions; change(); } }, "✕")))),
      h("button.btn.small-btn", { type: "button", onclick: async () => {
        const v = await whenDialog(ctx, { match: "All", requirements: [] });
        if (!v) return;
        (s.positions ??= []).push({ when: v, x: s.x, y: s.y });
        change();
      } }, "＋ Move rule")]);
}
