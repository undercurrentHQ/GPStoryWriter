// A character's topdown look: the grid of its pictures, the sprite sheet cutter and the moving preview (looks.js).
import { h, toast, fail, modal } from "../dom.js";
import { menu, pick, ask, confirm } from "../pickers.js";
import { mediaUrl } from "../media.js";
import {
  DIRECTIONS, ARROWS, FRAMES, ROW_ORDERS, ownSets, setOf, setsOf, slotKey, parseSlot, slotsOf, pathAt, setPath, hasPictures, missingOf, imagesOf,
  loadImage, imageOfFile, cut, cellsIn, isEmptyCell, fillSlots, mirrored, frameSize, readName, readFiles, byRows, inOrder, looksToBringIn, bringIn,
  OWN_ACTION, ENDS, isOwnAction, ownActions, endOf, setEnd, hasAction,
} from "../looks.js";
import { signalsIn } from "../storyflow.js";
import { tryWalking } from "./try-walking.js";

const ID = /^[A-Za-z][A-Za-z0-9]*$/;

function chooseFiles(multiple) {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept: FRAMES, multiple, style: { display: "none" } });
    const done = (files) => { input.remove(); resolve(files); };
    input.addEventListener("change", () => done([...input.files]));
    input.addEventListener("cancel", () => done([]));
    document.body.append(input);
    input.click();
  });
}

// ---- The preview ------------------------------------------------------------------------------------------

// Plays a look: frames(action, dir, i) → image or null. state is read on every frame, so changing it is enough.
function player(state, set, imageAt, cls = "") {
  const canvas = h(`canvas.look-canvas${cls}`, { role: "img", "aria-label": "Preview" });
  const g = canvas.getContext("2d");
  const start = performance.now();
  let shown = null;
  const tick = (now) => {
    if (!canvas.isConnected && now - start > 1000) return;
    const s = typeof set === "function" ? set() : set;
    const a = s.actions.find((x) => x.id === state.action) ?? s.actions[0];
    const n = Math.floor(((now - start) / 1000) * a.speed);
    // an action that ends is played again after a moment
    const i = a.loop ? n % a.frames : Math.min(n % (a.frames + Math.ceil(a.speed * 0.8)), a.frames - 1);
    const img = imageAt(a.id, state.dir, i);
    if (img !== shown || canvas.dataset.zoom !== String(state.zoom)) {
      shown = img;
      canvas.dataset.zoom = state.zoom;
      const w = img?.naturalWidth ?? img?.width ?? 32, ht = img?.naturalHeight ?? img?.height ?? 32;
      canvas.width = w;
      canvas.height = ht;
      canvas.style.width = `${w * state.zoom}px`;
      canvas.style.height = `${ht * state.zoom}px`;
      if (img) g.drawImage(img, 0, 0);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return canvas;
}

// The character walking on the spot, for its card.
export function lookThumb(ctx, c) {
  const set = setOf(ctx.data.project, c.topdown);
  const state = { action: set.actions.find((a) => a.frames > 1)?.id, dir: "Down", zoom: 1.6 };
  return h("span.look-thumb", player(state, set, imagesOf(ctx.data, () => c.topdown, () => set)));
}

// ---- A game's own actions ------------------------------------------------------------------------------------

// Asks for an action's name (a new one's), frames and ending. Resolves with { id, frames, end }, or null.
async function actionDialog(set, action) {
  const id = h("input.input", { value: action?.id ?? "", placeholder: "Wave", disabled: !!action, "aria-label": "Name" });
  const frames = h("input.input.look-number", { type: "number", min: 1, max: 16, value: String(action?.frames ?? 2), "aria-label": "Frames" });
  const end = h("select.input", { "aria-label": "At the end" }, ENDS.map(([value, label]) => h("option", { value, selected: value === (action ? endOf(action) : "stand") }, label)));
  const problem = h("p.warn", { hidden: true });
  const body = h("div.action-form",
    h("label.field", h("span", "Name"), id),
    h("p.hint", action ? "The name stays: conversations use it." : "Letters and digits. Conversations use it, as in Act_Mom_Wave."),
    h("label.field", h("span", "Pictures in each direction"), frames),
    h("label.field", h("span", "At the end"), end),
    h("p.hint", `Every character with the ${set.id} animations can have this action, each with their own pictures.`), problem);
  for (;;) {
    const ok = await modal({ title: action ? action.id : "New action", body, actions: [{ label: "Cancel", value: false }, { label: action ? "Save" : "Add", kind: "primary", value: true }] });
    if (!ok) return null;
    const name = id.value.trim(), n = Math.round(+frames.value);
    problem.textContent = action ? "" : !OWN_ACTION.test(name) ? "The name needs letters and digits only, starting with a letter."
      : set.actions.some((a) => a.id.toLowerCase() === name.toLowerCase()) ? `There is already an action called ${name}.` : "";
    if (!problem.textContent && !(n >= 1 && n <= 16)) problem.textContent = "Use 1 to 16 pictures.";
    problem.hidden = !problem.textContent;
    if (!problem.textContent) return { id: name, frames: n, end: end.value };
  }
}

// The conversations that ask for an action.
const usesOf = (data, id) => data.conversations.filter((c) => signalsIn(c.data.body, data.signals).some((s) => s.spec?.args?.some((a, i) => a.kind === "Action" && s.args[i] === id))).map((c) => c.data.name);

// ---- The look ---------------------------------------------------------------------------------------------

const view = { action: "Walk", dir: "Down", zoom: 4 };   // kept while the page is open

export function lookDialog(ctx, c, changed) {
  const { data } = ctx;
  const project = data.project;
  let look = c.topdown ?? { set: setsOf(project)[0].id, frames: {} };
  const set = () => setOf(project, look);
  const body = h("div.look-editor");
  const images = imagesOf(data, () => look, set);
  let busy = false;

  const save = () => {
    if (hasPictures(look) || look.library) {
      ownSets(project);
      c.topdown = look;
    } else delete c.topdown;
    changed();
    draw();
  };

  async function work(run) {
    if (busy) return;
    busy = true;
    body.classList.add("busy");
    try { await run(); } catch (e) { fail(e); } finally {
      busy = false;
      body.classList.remove("busy");
    }
  }

  const fill = async (cells) => {
    if (!cells.size) return;
    await fillSlots(data, c.id, look, cells);
    save();
  };

  const mayReplace = async (cells) => {
    const n = [...cells.keys()].filter((k) => pathAt(look, k)).length;
    return !n || confirm("Replace pictures", `${n} of these places already ${n === 1 ? "has a picture" : "have pictures"}. Replace ${n === 1 ? "it" : "them"}?`, "Replace");
  };

  // One file is a sheet to cut up; several are the frames, by their names.
  const take = (files) => work(async () => {
    files = files.filter(Boolean);
    if (!files.length) return;
    if (files.length === 1) return openSheet(files[0]);
    const { cells, unknown, more } = await readFiles(files, set(), await frameSize(data, look, set()));
    if (unknown.length) toast(`No direction in the name of ${unknown.join(", ")}. Name files like walk_left_2.png.`, "warn", 9000);
    if (more) toast("Some directions have more pictures than the animation has frames: the first ones are used.", "warn", 7000);
    if (await mayReplace(cells)) await fill(cells);
  });

  async function openSheet(file) {
    const img = await imageOfFile(file);
    const result = await sheetDialog(ctx, c, look, set(), img, file.name);
    if (!result) return;
    if (!(await mayReplace(result.cells))) return;
    look.sheet = result.sheet;
    await fill(result.cells);
  }

  const mirror = (from, to) => work(async () => {
    const cells = await mirrored(data, look, set(), from, to);
    if (!cells.size) return toast(`There are no pictures facing ${from.toLowerCase()} yet.`, "warn");
    if (await mayReplace(cells)) await fill(cells);
  });

  const oneSlot = (key, file) => work(async () => {
    if (!file) return;
    const img = await imageOfFile(file);
    await fill(new Map([[key, cut(img, 0, 0, img.naturalWidth, img.naturalHeight)]]));
  });

  const nameOf = (key) => { const s = parseSlot(key); const a = set().actions.find((x) => x.id === s.action); return `${s.action} ${s.dir.toLowerCase()}${a.frames > 1 ? ` ${s.i + 1}` : ""}`; };

  function slot(key) {
    const path = pathAt(look, key);
    const img = h("img", { alt: "", hidden: !path });
    if (path) mediaUrl(data, path).then((url) => { if (url) img.src = url; else img.hidden = true; }, fail);
    const el = h(`button.slot.look-slot${path ? "" : ".empty"}`, {
      type: "button", title: nameOf(key), "aria-label": `${nameOf(key)}${path ? "" : ", empty"}`, dataset: { slot: key },
      onclick: () => menu(el, [
        { icon: "⬆", label: path ? "Replace with a file…" : "Choose a file…", run: async () => oneSlot(key, (await chooseFiles(false))[0]) },
        hasPictures(look) ? { icon: "⧉", label: "Use the same picture as…", run: async () => {
          const items = slotsOf(set()).filter((k) => k !== key && pathAt(look, k)).map((k) => ({ value: k, label: nameOf(k) }));
          const from = await pick(el, { title: `${nameOf(key)} uses the picture of`, items });
          if (from === undefined) return;
          setPath(look, key, pathAt(look, from));
          save();
        } } : null,
        path ? { icon: "✕", label: "Remove", danger: true, run: () => { setPath(look, key, null); save(); } } : null,
      ], nameOf(key)).catch(fail),
      ondragover: (e) => { e.preventDefault(); e.stopPropagation(); el.classList.add("drop"); },
      ondragleave: () => el.classList.remove("drop"),
      ondrop: (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.classList.remove("drop");
        const files = [...e.dataTransfer.files];
        if (files.length > 1) take(files);
        else oneSlot(key, files[0]);
      },
    }, img, path ? null : h("span.slot-plus", "＋"));
    return el;
  }

  async function newAction() {
    const made = await actionDialog(set());
    if (!made) return;
    ownSets(project);
    const a = { id: made.id, frames: made.frames, speed: 6 };
    setEnd(a, made.end);
    set().actions.push(a);
    view.action = a.id;
    if (view.dir !== "Down") view.dir = "Down";
    changed();
    draw();
    body.querySelector(`[data-slot="${slotKey(a.id, "Down", 0)}"]`)?.focus();
  }

  async function editAction(a) {
    const made = await actionDialog(set(), a);
    if (!made) return;
    a.frames = made.frames;
    setEnd(a, made.end);
    changed();
    draw();
  }

  async function removeAction(a) {
    const s = set();
    const uses = usesOf(data, a.id);
    const others = project.characters.filter((x) => x !== c && setOf(project, x.topdown) === s && hasAction(x.topdown, a.id)).map((x) => x.id);
    const text = [`Take ${a.id} out of the ${s.id} animations?`,
      others.length ? `${others.join(", ")} ${others.length === 1 ? "has" : "have"} pictures for it, which go too.` : "",
      uses.length ? `Still used in ${uses.slice(0, 4).join(", ")}${uses.length > 4 ? ` and ${uses.length - 4} more` : ""}: nothing will happen there.` : ""].filter(Boolean).join(" ");
    if (!(await confirm("Remove the action", text, "Remove", true))) return;
    s.actions.splice(s.actions.indexOf(a), 1);
    for (const x of [look, ...project.characters.map((y) => y.topdown)]) {
      if (!x || setOf(project, x) !== s) continue;
      delete x.frames?.[a.id];
      for (const k of Object.keys(x.sheet?.cells ?? {})) if (parseSlot(k).action === a.id) delete x.sheet.cells[k];
    }
    changed();
    draw();
  }

  const choice = (label, on, run, title) => h(`button.chip${on ? ".on" : ""}`, { type: "button", title, "aria-label": title, "aria-pressed": String(on), onclick: () => { run(); draw(); } }, label);

  function draw() {
    const at = document.activeElement?.dataset?.slot;
    const s = set();
    if (!s.actions.some((a) => a.id === view.action)) view.action = s.actions[0].id;
    const action = s.actions.find((a) => a.id === view.action);
    const missing = missingOf(look, s).length;
    const speed = h("input", { type: "range", min: 1, max: 20, step: 1, value: String(action.speed), "aria-label": "Frames a second",
      oninput: (e) => {
        ownSets(project);
        set().actions.find((a) => a.id === view.action).speed = +e.target.value;
        speedText.textContent = `${e.target.value} a second`;
      },
      onchange: () => { changed(); draw(); } });
    const speedText = h("span", `${action.speed} a second`);

    body.replaceChildren(
      h("div.look-columns",
        h("div.look-preview",
          h("div.look-stage", hasPictures(look) ? player(view, set, images) : h("span.dim.small", "Nothing to show yet")),
          h("div.chips.expr-tabs", s.actions.map((a) => choice(a.id, a.id === view.action, () => (view.action = a.id)))),
          h("div.chips.expr-tabs", ["Left", "Down", "Up", "Right"].map((d) => choice(ARROWS[d], d === view.dir, () => (view.dir = d), d))),
          h("div.chips.expr-tabs", [2, 4, 6].map((z) => choice(`${z}×`, z === view.zoom, () => (view.zoom = z), `${z} times the size`))),
          action.frames > 1 ? h("label.look-speed", h("span.small", "Speed: ", speedText), speed, h("span.hint", `For every character with the ${s.id} animations.`)) : null),
        h("div.layers-col",
          h("div.look-tools",
            h("button.btn.primary", { type: "button", onclick: async () => take((await chooseFiles(false)).slice(0, 1)) }, "Cut up a sprite sheet…"),
            h("button.btn", { type: "button", onclick: async () => {
              const files = await chooseFiles(true);
              if (files.length === 1) toast("Choose all the files at once, or click a place in the grid for a single picture.", "warn", 6000);
              else take(files);
            } }, "Add separate files…"),
            h("button.btn", { type: "button", disabled: !hasPictures(look), onclick: (e) => menu(e.currentTarget, [
              { icon: "→", label: "Right = Left mirrored", run: () => mirror("Left", "Right") },
              { icon: "←", label: "Left = Right mirrored", run: () => mirror("Right", "Left") },
            ]).catch(fail) }, "Mirror…"),
            h("button.btn", { type: "button", disabled: !hasPictures(look), title: "Walk around on one of the game's stages", onclick: () => tryWalking(ctx, c.id, look).catch(fail) }, "▶ Try walking…")),
          h("p.hint", "Or drop files here: one sheet, or all the separate files together (named like walk_left_2.png)."),
          s.actions.map((a) => h("div.look-action",
            h("h3", a.id, isOwnAction(a) ? h("button.link-btn.small", { type: "button", "aria-label": `Change ${a.id}`, onclick: (e) => menu(e.currentTarget, [
              { icon: "✎", label: "Pictures and ending…", run: () => editAction(a) },
              { icon: "✕", label: "Remove this action…", danger: true, run: () => removeAction(a) },
            ], a.id).catch(fail) }, "Change…") : null),
            isOwnAction(a) ? h("p.hint", `${ENDS.find(([v]) => v === endOf(a))[1]}. Down is enough: directions without pictures use the ones there are.`) : null,
            h("div.look-grid", { style: { gridTemplateColumns: `auto repeat(${a.frames}, auto)` } },
              DIRECTIONS.map((d) => [h("span.look-dir", `${ARROWS[d]} ${d}`), Array.from({ length: a.frames }, (_, i) => slot(slotKey(a.id, d, i)))])))),
          h("div.look-new", h("button.btn", { type: "button", onclick: () => newAction().catch(fail) }, "＋ New action…"),
            ownActions(s).length ? null : h("span.hint", "Waving, sitting, sleeping…: a conversation plays it with the signal “Someone acts”.")),
          hasPictures(look) && missing ? h("p.hint", `${missing} ${missing === 1 ? "picture is" : "pictures are"} missing: the game shows the nearest one instead.`) : null,
          look.library ? h("p.hint", `Unity's own character: changed pictures go into ${look.library.split("/").pop()}, so it changes wherever the game uses it.`) : null,
          c.topdown ? h("button.link-btn.small", { type: "button", onclick: async () => {
            if (!(await confirm("Remove the look", `Take ${c.id}'s topdown pictures out of the project? What Unity already made stays there.`, "Remove", true))) return;
            look = { set: s.id, frames: {} };
            save();
          } }, "Remove this look") : null)));
    if (at) body.querySelector(`[data-slot="${at}"]`)?.focus();
  }

  body.addEventListener("dragover", (e) => { e.preventDefault(); body.classList.add("drop"); });
  body.addEventListener("dragleave", (e) => { if (!body.contains(e.relatedTarget)) body.classList.remove("drop"); });
  body.addEventListener("drop", (e) => {
    e.preventDefault();
    body.classList.remove("drop");
    take([...e.dataTransfer.files]);
  });

  draw();
  return modal({ title: `${c.id}'s topdown look`, body, wide: true, actions: [{ label: "Done", kind: "primary", value: true }] });
}

// ---- The sheet cutter -----------------------------------------------------------------------------------------

// How often a cut between frames would go through a figure, for every number of columns and rows up to 9.
function cutsThrough(img) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const d = cut(img, 0, 0, W, H).getContext("2d").getImageData(0, 0, W, H).data;
  const solid = (x, y) => d[(y * W + x) * 4 + 3] > 0;
  const count = (length, across, at) => (n) => {
    let hits = 0;
    for (let k = 1; k < n; k++) for (let i = 0; i < across; i++) if (at((k * length) / n, i)) hits++;
    return hits;
  };
  return { cols: count(W, H, (x, y) => solid(x - 1, y) && solid(x, y)), rows: count(H, W, (y, x) => solid(x, y - 1) && solid(x, y)) };
}

function guessSize(img, size, hint) {
  const W = img.naturalWidth, H = img.naturalHeight;
  if (size && W % size.w === 0 && H % size.h === 0) return { ...size };
  const through = cutsThrough(img);
  // the fewest figures cut in two, then the squarest frames, at least 8 pixels
  const options = [];
  const wrongCount = (o) => (o.cells === (hint.frames ?? 4) ? 0 : 1);
  for (const rows of hint.dir ? [1, 2] : [4, 3, 1]) for (let cols = 1; cols <= 9; cols++) {
    const w = W / cols, ht = H / rows;
    if (!Number.isInteger(w) || !Number.isInteger(ht) || w < 8 || ht < 8) continue;
    options.push({ w, h: ht, cuts: through.cols(cols) + through.rows(rows), off: Math.abs(Math.log(w / ht)), rows, cells: cols * rows });
  }
  const best = options.sort((a, b) => a.cuts - b.cuts || (hint.dir ? wrongCount(a) - wrongCount(b) : b.rows - a.rows) || a.off - b.off)[0];
  return best ? { w: best.w, h: best.h } : { w: Math.min(W, 32), h: Math.min(H, 32) };
}

// Resolves with { cells: Map slot → canvas, sheet: { width, height, cells: { slot: [col, row] } } }, or null.
async function sheetDialog(ctx, c, look, set, img, name) {
  const hint = readName(name, set);
  hint.frames = set.actions.find((a) => a.id === hint.action)?.frames;
  const size = guessSize(img, look.sheet ? { w: look.sheet.width, h: look.sheet.height } : await frameSize(ctx.data, look, set), hint);
  const slots = slotsOf(set);
  const walking = set.actions.find((a) => a.frames > 1) ?? set.actions[0];
  let map = {};
  let current = slots[0];
  let cells = new Map();   // "col,row" → canvas
  let empty = new Set();
  const body = h("div.sheet-editor");
  const state = { action: hint.action ?? walking.id, dir: hint.dir ?? "Down", zoom: 3 };

  const cols = () => Math.floor(img.naturalWidth / size.w);
  const rows = () => Math.floor(img.naturalHeight / size.h);
  const full = () => [...cells.keys()].filter((k) => !empty.has(k)).map((k) => k.split(",").map(Number));
  const inside = (m) => Object.fromEntries(Object.entries(m).filter(([k, cell]) => slots.includes(k) && cells.has(cell.join(","))));

  const recut = () => {
    cells = new Map(cellsIn(img, size.w, size.h).map((x) => [`${x.col},${x.row}`, x.canvas]));
    empty = new Set([...cells].filter(([, canvas]) => isEmptyCell(canvas)).map(([k]) => k));
  };
  const suggest = () => {
    if (hint.dir) map = inOrder(set, hint.action ?? (full().length > 1 ? walking.id : set.actions.find((a) => a.frames === 1)?.id ?? walking.id), hint.dir, full());
    else if (hint.action && isOwnAction({ id: hint.action })) map = rows() === 4 ? byRows(set, ROW_ORDERS[0], cols(), rows(), hint.action) : inOrder(set, hint.action, "Down", full());
    else if (rows() >= 3) map = byRows(set, rows() === 3 ? ["Down", "Left", "Up"] : ROW_ORDERS[0], cols(), rows());
    else map = {};
    map = inside(map);
    current = slots.find((k) => !map[k] && parseSlot(k).action === state.action) ?? slots.find((k) => !map[k]) ?? slots[0];
  };
  // an own action's places only when it is the one looked at, or has something
  const listed = () => slots.filter((k) => {
    const { action } = parseSlot(k);
    const own = isOwnAction({ id: action });
    return map[k] || k === current || (own ? action === state.action : !isOwnAction({ id: state.action }));
  });
  const label = (key) => { const s = parseSlot(key); return `${s.action} ${ARROWS[s.dir]}${set.actions.find((a) => a.id === s.action).frames > 1 ? ` ${s.i + 1}` : ""}`; };

  const copies = ctx.data.project.characters.filter((x) => x !== c && x.topdown?.sheet);
  const number = (what, key, max) => h("label.field", h("span", what), h("input.input.look-number", { type: "number", min: 1, max, value: String(size[key]), onchange: (e) => {
    size[key] = Math.max(1, Math.min(max, Math.round(+e.target.value) || size[key]));
    recut();
    suggest();
    draw();
  } }));

  function draw() {
    const focused = document.activeElement?.dataset?.cell;
    const used = new Map();   // cell → slots
    for (const [k, cell] of Object.entries(map)) (used.get(cell.join(",")) ?? used.set(cell.join(","), []).get(cell.join(","))).push(k);
    const zoom = Math.max(1, Math.min(4, Math.floor(480 / img.naturalWidth) || 1));
    const tooMany = cells.size > 400;
    const canvases = new Map(Object.entries(map).map(([k, cell]) => [k, cells.get(cell.join(","))]));
    const imageAt = (action, dir, i) => canvases.get(slotKey(action, dir, i)) ?? canvases.get(slotKey(action, dir, 0)) ?? null;

    body.replaceChildren(
      h("div.look-tools",
        number("Frame width", "w", img.naturalWidth), number("Frame height", "h", img.naturalHeight),
        h("span.dim.small", `${cols()} across × ${rows()} down`, img.naturalWidth % size.w || img.naturalHeight % size.h ? h("span.warn", " (doesn't divide the sheet evenly)") : ""),
        h("button.btn", { type: "button", onclick: (e) => layoutMenu(e.currentTarget).catch(fail) }, "Fill in…")),
      h("p.hint", "Is a frame in the wrong place? Pick the place below, then click the frame for it."),
      h("div.look-columns",
        h("div.look-preview",
          h("div.look-stage.small", canvases.size ? player(state, set, imageAt) : h("span.dim.small", "Nothing yet")),
          h("div.chips.expr-tabs", set.actions.map((a) => h(`button.chip${a.id === state.action ? ".on" : ""}`, { type: "button", onclick: () => { state.action = a.id; current = slotKey(a.id, state.dir, 0); draw(); } }, a.id))),
          h("div.chips.expr-tabs", ["Left", "Down", "Up", "Right"].map((d) => h(`button.chip${d === state.dir ? ".on" : ""}`, { type: "button", "aria-label": d, onclick: () => { state.dir = d; draw(); } }, ARROWS[d])))),
        h("div.sheet-scroll", tooMany ? h("p.warn", "That makes more than 400 frames. Set the size of one frame first.")
          : h("div.sheet", { style: { gridTemplateColumns: `repeat(${cols()}, ${size.w * zoom}px)`, gridAutoRows: `${size.h * zoom}px` } },
            [...cells].map(([k, canvas]) => {
              const tags = used.get(k) ?? [];
              const el = h(`button.sheet-cell${tags.length ? ".used" : ""}${tags.includes(current) ? ".on" : ""}`, {
                type: "button", dataset: { cell: k }, title: tags.map(label).join(", ") || "Not used", "aria-label": `Frame ${k}${tags.length ? `, ${tags.map(label).join(", ")}` : ""}`,
                onclick: () => {
                  map[current] = k.split(",").map(Number);
                  const s = parseSlot(current);
                  Object.assign(state, { action: s.action, dir: s.dir });
                  const all = listed();
                  current = all[(all.indexOf(current) + 1) % all.length];
                  draw();
                },
              }, tags.length ? h("span.sheet-tag", tags.length > 2 ? `${label(tags[0])} +${tags.length - 1}` : tags.map(label).join(", ")) : null);
              el.prepend(canvas);
              return el;
            })))),
      h("div.chips.sheet-slots", listed().map((k) => h(`button.chip${k === current ? ".on" : ""}${map[k] ? "" : ".dim"}`, {
        type: "button", "aria-pressed": String(k === current), onclick: () => { current = k; draw(); },
      }, label(k), map[k] ? " ✓" : ""))));
    if (focused) body.querySelector(`[data-cell="${focused}"]`)?.focus();
  }

  async function layoutMenu(anchor) {
    await menu(anchor, [
      { icon: "▤", label: "A row for each direction…", hint: "Every direction in one sheet", run: async () => {
        const own = ownActions(set);
        const only = own.length ? await pick(anchor, { title: "This sheet is", items: [{ value: null, label: "Standing and walking" }, ...own.map((a) => ({ value: a.id, label: a.id }))] }) : null;
        if (only === undefined) return;
        const order = await pick(anchor, { title: "The rows, from the top", items: ROW_ORDERS.map((o) => ({ value: o, label: o.join(", ") })) });
        if (order) { map = inside(byRows(set, order, cols(), rows(), only)); if (only) state.action = only; }
      } },
      { icon: "▭", label: "One direction only…", hint: "Its frames in reading order", run: async () => {
        const to = await pick(anchor, { title: "This sheet is", items: set.actions.flatMap((a) => DIRECTIONS.map((d) => ({ value: [a.id, d], label: `${a.id} ${d.toLowerCase()}` }))) });
        if (to) { map = inside(inOrder(set, to[0], to[1], full())); Object.assign(state, { action: to[0], dir: to[1] }); }
      } },
      copies.length ? { icon: "⧉", label: "Like another character's sheet…", hint: "Same frame size and places", run: async () => {
        const from = await pick(anchor, { title: "Cut it up like", items: copies.map((x) => ({ value: x, label: x.id })) });
        if (!from) return;
        size.w = Math.min(from.topdown.sheet.width, img.naturalWidth);
        size.h = Math.min(from.topdown.sheet.height, img.naturalHeight);
        recut();
        map = inside(from.topdown.sheet.cells);
      } } : null,
      { icon: "✕", label: "Start empty", run: () => { map = {}; current = slots[0]; } },
    ], "What is in this sheet");
    draw();
  }

  recut();
  suggest();
  draw();
  const ok = await modal({ title: `Cut up ${name}`, body, wide: true, actions: [{ label: "Cancel", value: false }, { label: "Use these frames", kind: "primary", value: true }] });
  if (!ok || !Object.keys(map).length) return null;
  return {
    cells: new Map(Object.entries(map).map(([k, cell]) => [k, cells.get(cell.join(","))])),
    // one direction's strip isn't a layout another sheet could follow
    sheet: new Set(Object.keys(map).filter((k) => !isOwnAction({ id: parseSlot(k).action })).map((k) => parseSlot(k).dir)).size > 1 ? { width: size.w, height: size.h, cells: { ...map } } : look.sheet,
  };
}

// ---- Characters Unity already has ----------------------------------------------------------------------------------

export function bringInCard(ctx, changed, newCharacter) {
  const found = looksToBringIn(ctx.data);
  if (!found.length) return null;
  const p = ctx.data.project;
  let busy = false;

  async function choose(l, anchor) {
    if (busy) return;
    const free = p.characters.filter((c) => !c.topdown);
    let c = await pick(anchor, { title: "Who is this?", items: [
      { value: "new", icon: "＋", label: "A new character…" },
      ...free.map((x) => ({ value: x, label: x.id })),
    ] });
    if (!c) return;
    if (c === "new") {
      const id = await ask({ title: "New character", label: "Id (letters and digits; written in every line they say)", value: l.name.replace(/^Npc(?=[A-Z])/, "").replace(/(?<=.)Walking$/, ""),
        validate: (v) => (!ID.test(v) ? "Letters and digits, starting with a letter." : p.characters.some((x) => x.id.toLowerCase() === v.toLowerCase()) ? "There is already a character with this id." : "") });
      if (!id) return;
      c = { id };
    }
    busy = true;
    anchor.disabled = true;
    anchor.textContent = "Bringing it in…";
    try {
      const isNew = !p.characters.includes(c);
      const made = isNew ? newCharacter(c.id) : c;
      await bringIn(ctx.data, made, l);
      if (isNew) p.characters.push(made);
      changed();
    } catch (e) {
      fail(e);
      ctx.redraw();
    }
  }

  return h("section.card.bring-in",
    h("h3", "Characters in Unity that aren't here yet"),
    h("p.hint", "Bring one in to see it move and change its pictures here. The game keeps using it as it is."),
    h("div.bring-in-list", found.map((l) => {
      const set = setsOf(p).find((s) => s.id === l.set) ?? setsOf(p)[0];
      const images = l.pictures.map((src) => Object.assign(new Image(), { src }));
      const state = { action: "Walk", dir: "Down", zoom: 1.6 };
      return h("div.bring-in-one",
        h("span.look-thumb", player(state, set, (a, d, i) => images[l.frames[a]?.[d]?.[i] ?? l.frames.Idle?.Down?.[0]] ?? null)),
        h("div", h("b", l.name), l.player ? h("p.hint", "The player") : null,
          h("button.btn", { type: "button", onclick: (e) => choose(l, e.currentTarget).catch(fail) }, "Bring in…")));
    })));
}
