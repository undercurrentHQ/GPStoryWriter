// "Try walking": a character walks around on one of the game's stages, as on the map in the game.
import { h, modal } from "../dom.js";
import { PLAYER } from "../markers.js";
import { setOf, ownActions, hasAction } from "../looks.js";
import { stageView } from "./stage-view.js";

let last = null;   // the stage tried last

export function tryWalking(ctx, id, look) {
  const { stages } = ctx.data.project;
  const view = stageView(ctx, { later: (ms) => new Promise((ok) => setTimeout(ok, ms)), whenMet: () => true, taken: () => false, use() {} }, { look, preview: true });
  const none = { id: "", objects: [] };
  const show = (s) => { last = s.id; view.show(s); view.draw(true); room.focus({ preventScroll: true }); };
  const room = h("div.pl-stage.try-stage", { tabIndex: 0, role: "application", "aria-label": `${id} on a stage: arrow keys walk` }, view.el);
  const onKey = (e) => { if (!e.target.closest("select, .modal-actions") && view.key(e)) e.preventDefault(); };
  const body = h("div.try-walking", { onkeydown: onKey, onkeyup: onKey },
    h("div.look-tools",
      ownActions(setOf(ctx.data.project, look)).filter((a) => hasAction(look, a.id)).map((a) => h("button.btn", { type: "button", onclick: () => { view.act(PLAYER, a.id); room.focus({ preventScroll: true }); } }, a.id)),
      stages.length ? h("label.pl-field", "Stage ", h("select.input", { onchange: (e) => show(stages.find((s) => s.id === e.target.value)) },
        stages.map((s) => h("option", { value: s.id, selected: s.id === last }, s.id)))) : null,
      stages.length ? h("label.pl-field", h("input", { type: "checkbox", onchange: (e) => { view.setWhole(e.target.checked); room.focus(); } }), " Whole map") : null),
    room,
    h("p.hint", "Arrow keys or WASD walk; so does a click or a tap on the ground.",
      stages.length && !Object.values(ctx.data.maps?.stages ?? {}).some((m) => m.walls) ? " Walls come with Unity's next sync." : ""));
  const done = modal({ title: `${id} walks`, body, wide: true, actions: [{ label: "Done", kind: "primary", value: true }] });
  show(stages.find((s) => s.id === last) ?? stages[0] ?? none);
  return done;
}
