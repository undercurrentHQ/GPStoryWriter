// Picture slots, the portrait editor with its blink / talk preview, and sound play buttons.
import { h, fail, modal } from "../dom.js";
import { menu } from "../pickers.js";
import { mediaUrl, uploadMedia, soundPath, cutInPath } from "../media.js";

// Opens a file chooser; resolves with the File, or null.
export function chooseFile(accept) {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept, style: { display: "none" } });
    input.addEventListener("change", () => {
      resolve(input.files[0] ?? null);
      input.remove();
    });
    input.addEventListener("cancel", () => {
      resolve(null);
      input.remove();
    });
    document.body.append(input);
    input.click();
  });
}

function setImage(img, ctx, path) {
  img.hidden = !path;
  if (!path) return img.removeAttribute("src");
  mediaUrl(ctx.data, path).then((url) => {
    if (url) img.src = url;
    else img.hidden = true;
  }, fail);
}

// A picture: click to upload or remove; drop a file on it to replace it. onChange(path | null).
export function imageSlot(ctx, { path, folder, label, onChange, size = "" }) {
  const img = h("img", { alt: "" });
  setImage(img, ctx, path);
  const upload = async (file) => {
    if (!file) return;
    if (!/^image\/(png|jpeg)$/.test(file.type)) throw new Error("Use a PNG or JPEG picture.");
    slot.classList.add("busy");
    try {
      onChange(await uploadMedia(ctx.data, folder, file));
    } finally {
      slot.classList.remove("busy");
    }
  };
  const slot = h(`button.slot${size ? "." + size : ""}${path ? "" : ".empty"}`, {
    type: "button", title: path ? path.split("/").pop() : "Add a picture",
    onclick: () => (path
      ? menu(slot, [
        { icon: "⬆", label: "Replace…", run: () => chooseFile("image/png,image/jpeg").then(upload) },
        { icon: "✕", label: "Remove", danger: true, run: () => onChange(null) },
      ], path.split("/").pop())
      : chooseFile("image/png,image/jpeg").then(upload)).catch(fail),
    ondragover: (e) => { e.preventDefault(); slot.classList.add("drop"); },
    ondragleave: () => slot.classList.remove("drop"),
    ondrop: (e) => {
      e.preventDefault();
      slot.classList.remove("drop");
      upload(e.dataTransfer.files[0]).catch(fail);
    },
  }, img, path ? null : h("span.slot-plus", "＋"));
  return h("div.slot-wrap", slot, label ? h("span.slot-label", label) : null);
}

// ---- Portraits ------------------------------------------------------------------------------------

// The layers the game shows for an expression: its picture, eyes (its own or the character's) and talking frames.
export function layersOf(c, e) {
  const ownEyes = !!(e?.eyesOpen || e?.eyesClosed);
  const ownMouth = !!e?.mouth?.length;
  return {
    portrait: e?.portrait ?? null,
    eyesOpen: ownEyes ? e.eyesOpen : c.eyesOpen ?? null,
    eyesClosed: ownEyes ? e.eyesClosed : c.eyesClosed ?? null,
    mouth: e?.disableMouthAnimation ? [] : ownMouth ? e.mouth : c.mouth ?? [],
    blinks: !e?.disableBlinking,
  };
}

// Stacked layers, animated like the game: blinks every 2.5–5 s, and while talking switches every 0.1 s between
// closed (no mouth layer) and a random talking frame.
export function portraitPreview(ctx, layers, { talk = false, blink = true, size = "" } = {}) {
  const base = h("img.layer");
  const eyes = h("img.layer");
  const mouth = h("img.layer");
  const box = h(`div.portrait${size ? "." + size : ""}`, base, eyes, mouth);
  setImage(base, ctx, layers.portrait);
  setImage(eyes, ctx, layers.eyesOpen);
  mouth.hidden = true;

  const urls = {};
  const load = async (path) => (urls[path] ??= await mediaUrl(ctx.data, path));
  let blinkTimer = null;
  let talkTimer = null;
  const state = { talk, blink };

  const scheduleBlink = () => {
    clearTimeout(blinkTimer);
    if (!state.blink || !layers.blinks || !layers.eyesClosed) return;
    blinkTimer = setTimeout(async () => {
      if (!box.isConnected) return;
      eyes.src = (await load(layers.eyesClosed)) ?? "";
      eyes.hidden = false;
      setTimeout(async () => {
        if (layers.eyesOpen) eyes.src = (await load(layers.eyesOpen)) ?? "";
        else eyes.hidden = true;
        scheduleBlink();
      }, 120);
    }, 2500 + Math.random() * 2500);
  };

  const setTalk = (on) => {
    state.talk = on;
    clearInterval(talkTimer);
    mouth.hidden = true;
    if (!on || !layers.mouth?.length) return;
    let open = false;
    talkTimer = setInterval(async () => {
      if (!box.isConnected) return clearInterval(talkTimer);
      open = !open;
      if (open) mouth.src = (await load(layers.mouth[Math.floor(Math.random() * layers.mouth.length)])) ?? "";
      mouth.hidden = !open;
    }, 110);
  };

  box.setTalk = setTalk;
  box.setBlink = (on) => {
    state.blink = on;
    scheduleBlink();
  };
  requestAnimationFrame(() => {
    scheduleBlink();
    setTalk(talk);
  });
  return box;
}

// The portrait editor: pick an expression, set its pictures, see it blink and talk.
export function portraitDialog(ctx, c, changed) {
  let current = c.expressions.find((e) => e.id === c.defaultExpression) ?? c.expressions[0];
  let talk = true;
  let blink = true;
  const folder = `media/portraits/${c.id}`;
  const body = h("div.portrait-editor");

  const save = () => {
    changed();
    draw();
  };

  const draw = () => {
    const e = current;
    const layers = layersOf(c, e);
    const preview = portraitPreview(ctx, layers, { talk, blink, size: "large" });
    const ownEyes = !!(e?.eyesOpen || e?.eyesClosed);
    const ownMouth = !!e?.mouth?.length;
    const eyesHolder = ownEyes ? e : c;
    const mouthHolder = ownMouth ? e : c;

    const frames = (holder) => h("div.slots",
      (holder.mouth ?? []).map((path, i) => imageSlot(ctx, { path, folder, label: `Frame ${i + 1}`, onChange: (v) => {
        if (v) holder.mouth[i] = v;
        else holder.mouth.splice(i, 1);
        if (!holder.mouth.length) delete holder.mouth;
        save();
      } })),
      imageSlot(ctx, { path: null, folder, label: "Add a frame", onChange: (v) => {
        (holder.mouth ??= []).push(v);
        save();
      } }));

    body.replaceChildren(
      h("div.chips.expr-tabs", c.expressions.map((x) => h(`button.chip${x === e ? ".on" : ""}`, { type: "button", onclick: () => { current = x; draw(); } },
        x.id, x.id === c.defaultExpression ? " ★" : ""))),
      h("div.portrait-columns",
        h("div.preview-col",
          preview,
          h("div.toggles",
            h("label.toggle", h("input", { type: "checkbox", checked: blink, onchange: (ev) => { blink = ev.target.checked; preview.setBlink(blink); } }), " Blink"),
            h("label.toggle", h("input", { type: "checkbox", checked: talk, onchange: (ev) => { talk = ev.target.checked; preview.setTalk(talk); } }), " Talk")),
          e?.disableBlinking ? h("p.hint", "This expression doesn't blink.") : null,
          e?.disableMouthAnimation ? h("p.hint", "This expression's mouth doesn't move.") : null),
        h("div.layers-col",
          h("h3", `${e?.id ?? "—"} picture`),
          h("div.slots", imageSlot(ctx, { path: e?.portrait, folder, size: "big", onChange: (v) => { if (v) e.portrait = v; else delete e.portrait; save(); } })),
          h("h3", ownEyes ? `Eyes (only ${e.id})` : `Eyes (every expression of ${c.id})`),
          h("div.slots",
            imageSlot(ctx, { path: eyesHolder.eyesOpen, folder, label: "Open", onChange: (v) => { if (v) eyesHolder.eyesOpen = v; else delete eyesHolder.eyesOpen; save(); } }),
            imageSlot(ctx, { path: eyesHolder.eyesClosed, folder, label: "Closed", onChange: (v) => { if (v) eyesHolder.eyesClosed = v; else delete eyesHolder.eyesClosed; save(); } })),
          ownEyes || c.eyesOpen || c.eyesClosed ? h("button.link-btn.small", { type: "button", onclick: () => {
            if (ownEyes) {
              delete e.eyesOpen;
              delete e.eyesClosed;
            } else {
              if (c.eyesOpen) e.eyesOpen = c.eyesOpen;
              if (c.eyesClosed) e.eyesClosed = c.eyesClosed;
            }
            save();
          } }, ownEyes ? `Use ${c.id}'s usual eyes` : "Give this expression its own eyes") : null,
          h("h3", ownMouth ? `Talking frames (only ${e.id})` : `Talking frames (every expression of ${c.id})`),
          frames(mouthHolder),
          ownMouth || c.mouth?.length ? h("button.link-btn.small", { type: "button", onclick: () => {
            if (ownMouth) delete e.mouth;
            else e.mouth = [...c.mouth];
            save();
          } }, ownMouth ? `Use ${c.id}'s usual frames` : "Give this expression its own frames") : null,
          c.hasChatIcon ? [h("h3", "Chat icon (phone conversations)"), h("div.slots", imageSlot(ctx, { path: c.chatIcon, folder: "media/chat-icons", onChange: (v) => { if (v) c.chatIcon = v; else delete c.chatIcon; save(); } }))] : null,
          h("p.hint", "Layers are drawn over the expression picture at the same size: use pictures with the same canvas size."))));
  };

  draw();
  return modal({ title: `${c.id}'s pictures`, body, wide: true, actions: [{ label: "Done", kind: "primary", value: true }] });
}

// ---- Sounds -------------------------------------------------------------------------------------

let playing = null;
let playingName = null;
export function soundButton(ctx, name) {
  const btn = h("button.mini.play", { type: "button", title: "Play", onclick: async () => {
    try {
      if (playing) {
        playing.pause();
        const was = playingName;
        playing = playingName = null;
        if (was === name) return;
      }
      const path = await soundPath(ctx.data, name);
      if (!path) return btn.replaceWith(h("span.dim.small", { title: "Not in the Drive folder yet" }, "—"));
      const audio = new Audio(await mediaUrl(ctx.data, path));
      playing = audio;
      playingName = name;
      btn.textContent = "■";
      audio.addEventListener("ended", () => (btn.textContent = "▶"));
      audio.addEventListener("pause", () => (btn.textContent = "▶"));
      await audio.play();
    } catch (e) {
      fail(e);
    }
  } }, "▶");
  return btn;
}

// ---- Previews ---------------------------------------------------------------------------------------

// Shows make() (a Node, or a promise of one) next to el while the pointer rests on it.
export function hoverPreview(el, make) {
  let timer = null;
  let box = null;
  let watch = null;
  const hide = () => {
    clearTimeout(timer);
    clearInterval(watch);
    box?.remove();
    box = null;
  };
  el.addEventListener("pointerenter", () => {
    timer = setTimeout(async () => {
      const content = await make();
      if (!content || !el.isConnected || !el.matches(":hover")) return;
      hide();
      box = h("div.hover-preview", content);
      (el.closest("dialog") ?? document.body).append(box);
      const r = el.getBoundingClientRect();
      const w = box.offsetWidth, ht = box.offsetHeight;
      box.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
      box.style.top = `${r.bottom + 6 + ht < innerHeight ? r.bottom + 6 : Math.max(8, r.top - ht - 6)}px`;
      watch = setInterval(() => { if (!el.isConnected || !el.matches(":hover")) hide(); }, 300);   // the page changed under it
    }, 250);
  });
  el.addEventListener("pointerleave", hide);
  el.addEventListener("pointerdown", hide);
  return el;
}

// A cut-in picture by its name, as an <img>, or a note when it isn't in the Drive folder yet.
export async function cutInImage(ctx, name, cls = "") {
  const path = await cutInPath(ctx.data, name).catch(() => null);
  const url = path ? await mediaUrl(ctx.data, path).catch(() => null) : null;
  if (!url) return h("p.dim.small", `${name}: no picture yet. Add one on the Cut-ins page.`);
  return h(`img.cut-in${cls}`, { src: url, alt: name });
}

export async function showCutIn(ctx, name) {
  const body = await cutInImage(ctx, name, ".large");
  return modal({ title: name, body, wide: true, actions: [{ label: "Close", kind: "primary", value: true }] });
}

// Unity makes a sound loop when its file name has "loop" in it (a tick in its Sound Library can say otherwise).
export const isLoop = (name) => name.includes("loop");

// Plays a sound by name (again: stops it).
export async function playSound(ctx, name) {
  if (playing) {
    playing.pause();
    const was = playingName;
    playing = playingName = null;
    if (was === name) return;
  }
  const path = await soundPath(ctx.data, name);
  if (!path) throw new Error(`${name} isn't in the Drive folder yet.`);
  const audio = new Audio(await mediaUrl(ctx.data, path));
  playing = audio;
  playingName = name;
  await audio.play();
}
