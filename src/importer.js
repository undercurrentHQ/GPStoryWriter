// Imports an import file (FORMAT.md, "Import file"): conversations written elsewhere (the Notion export), with no
// ids yet, plus optional story scenes (one per page) and UI text. Adds only what the project doesn't have.
import { h, modal, toast, fail } from "./dom.js";
import * as drive from "./drive.js";

const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

// "Scene 14 - The Date (Bookstore)" → "TheDateBookstore"
export function storySceneIdFrom(title) {
  const words = title.replace(/^\s*scene\s*\d+\s*[-–:]\s*/i, "").match(/[A-Za-z0-9]+/g) ?? [];
  const id = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("");
  return /^[A-Za-z]/.test(id) ? id : "Scene" + id;
}

const titleOf = (title) => title.replace(/^\s*scene\s*\d+\s*[-–:]\s*/i, "").trim();

// What the file would add, and what it can't.
export function planImport(data, file) {
  if (file?.kind !== "gpsw-import") throw new Error("This isn't a Story Writer import file.");
  if (file.format > 1) throw new Error(`The file is format ${file.format}; this Story Writer reads 1.`);
  const p = data.project;
  const scenes = new Set(p.scenes.map((s) => s.value));
  const taken = new Set(data.conversations.map((c) => c.data.name.toLowerCase()));
  const conversations = (file.conversations ?? []).map((c) => {
    let problem = "";
    if (!NAME.test(c.name ?? "")) problem = "not a usable name";
    else if (taken.has(c.name.toLowerCase())) problem = "already in the project (left as it is)";
    else if (!scenes.has(c.scene)) problem = `group ${c.scene} doesn't exist`;
    taken.add((c.name ?? "").toLowerCase());
    return { c, problem };
  });
  const storyIds = new Set(p.storyScenes.map((s) => s.id));
  const storyScenes = (file.pages ?? []).map((page) => {
    const first = (page.conversations ?? []).find((name) => conversations.some((x) => x.c.name === name && !x.problem));
    const id = storySceneIdFrom(page.title ?? "");
    return { page, id, title: titleOf(page.title ?? id), opening: first ?? null, make: !!first && !storyIds.has(id) };
  });
  const uiText = Object.entries(file.uiText ?? {}).map(([key, texts]) => ({ key, texts, exists: !!data.uiText.strings[key] }));
  return { file, conversations, storyScenes, uiText, problems: (file.pages ?? []).flatMap((pg) => pg.problems ?? []) };
}

// Gives every row a new LineId (the tool's own counters, as for lines written here).
function assignIds(session, scene, nodes) {
  for (const n of nodes) {
    if (n.kind !== "branchOn") n.lineId = session.newLineId(scene);
    for (const o of n.options ?? []) {
      o.lineId = session.newLineId(scene);
      o.body ??= [];
      assignIds(session, scene, o.body);
    }
    for (const c of n.cases ?? []) assignIds(session, scene, (c.body ??= []));
  }
}

// Moves the text to the project's source locale when the file was written in another.
function relabel(nodes, from, to) {
  if (from === to) return;
  const move = (t) => {
    if (t && from in t && !(to in t)) {
      t[to] = t[from];
      delete t[from];
    }
  };
  for (const n of nodes) {
    move(n.text);
    for (const o of n.options ?? []) {
      move(o.text);
      relabel(o.body ?? [], from, to);
    }
    for (const c of n.cases ?? []) relabel(c.body ?? [], from, to);
  }
}

export async function applyImport(ctx, plan, onProgress) {  // onProgress(done, total) while saving files
  const { data, session } = ctx;
  const p = data.project;
  const src = p.sourceLocale;
  const created = [];
  for (const { c, problem } of plan.conversations) {
    if (problem) continue;
    const body = structuredClone(c.body ?? []);
    relabel(body, plan.file.locale ?? src, src);
    assignIds(session, c.scene, body);
    const id = session.newConversationId(c.scene);
    const conversation = { format: 1, scene: c.scene, id, name: c.name, startsMiniGame: false, body };
    if (c.noteAfter) conversation.noteAfter = c.noteAfter;
    // reserve the name now so a later one in the file can't take it
    const entry = { file: null, data: conversation };
    data.conversations.push(entry);
    created.push(entry);
  }

  if (!data.sample && created.length) data.files.conversationsFolder ??= await drive.createFolder("conversations", data.folder.id);
  await drive.pool(created, 4, async (entry) => {
    const name = `${entry.data.scene}_${entry.data.id}.json`;
    entry.file = data.sample ? { id: name, name }
      : await drive.createFile(name, data.files.conversationsFolder.id, JSON.stringify(entry.data, null, 2) + "\n");
  }, onProgress);

  let scenes = 0;
  for (const s of plan.storyScenes) {
    if (!s.make) continue;
    const before = p.storyScenes[p.storyScenes.length - 1];
    const scene = { id: s.id, nameKey: { table: "UI_Text", key: `story_scene_${s.id}` }, firstLocation: before?.firstLocation ?? null,
      transitionBridge: false, freeMoveAfterStart: false, opening: s.opening };
    p.storyScenes.push(scene);
    data.uiText.strings[scene.nameKey.key] ??= { [src]: s.title };
    session.uiTextChanged(scene.nameKey.key);
    scenes++;
  }

  let keys = 0;
  for (const t of plan.uiText) {
    if (t.exists) continue;
    const texts = { ...t.texts };
    if (plan.file.locale && plan.file.locale !== src && texts[plan.file.locale] != null && texts[src] == null) {
      texts[src] = texts[plan.file.locale];
      delete texts[plan.file.locale];
    }
    data.uiText.strings[t.key] = texts;
    session.uiTextChanged(t.key);
    keys++;
  }

  session.projectChanged();
  await session.flush();
  return { conversations: created.length, scenes, keys };
}

// Titles for conversations (FORMAT.md, "Titles file"): only ones without a title get theirs.
async function titlesFlow(ctx, file) {
  const { data, session } = ctx;
  const all = Object.entries(file.titles ?? {}).filter(([, t]) => typeof t === "string" && t.trim());
  const add = all.filter(([name]) => data.byName.has(name) && !data.byName.get(name).data.title);
  const kept = all.filter(([name]) => data.byName.get(name)?.data.title).length;
  const unknown = all.filter(([name]) => !data.byName.has(name)).map(([name]) => name);
  const body = h("div.import-preview",
    h("p", add.length ? `${add.length} conversations without a title get one. Titles are only for you: nothing changes in the game. You can change each one where you read it.` : "Every conversation in the file has a title already."),
    kept ? h("p.muted", `${kept} keep the title they have.`) : null,
    unknown.length ? h("p.warn", `Not in this game: ${unknown.join(", ")}`) : null,
    h("ul.import-list", add.map(([name, title]) => h("li", title, h("span.dim", ` ${name}`)))));
  const go = await modal({ title: "Load titles", body, wide: true, actions: add.length ? [{ label: "Cancel", value: null }, { label: "Load", kind: "primary", value: true }] : [{ label: "Close", kind: "primary", value: null }] });
  if (!go) return;
  for (const [name, title] of add) {
    const entry = data.byName.get(name);
    if (!entry || entry.data.title) continue;
    entry.data.title = title.trim();
    session.changed(entry);
  }
  toast(`Loaded ${add.length} titles.`);
  dispatchEvent(new HashChangeEvent("hashchange"));
}

// The button's flow: pick the file, show what it adds, import.
export function importFlow(ctx) {
  const input = h("input", { type: "file", accept: ".json,application/json", style: { display: "none" }, onchange: async () => {
    const f = input.files[0];
    input.remove();
    if (!f) return;
    try {
      const file = JSON.parse(await f.text());
      if (file?.kind === "gpsw-titles") return await titlesFlow(ctx, file);
      const plan = planImport(ctx.data, file);
      await preview(ctx, plan);
    } catch (e) {
      fail(e);
    }
  } });
  document.body.append(input);
  input.click();
}

async function preview(ctx, plan) {
  const ok = plan.conversations.filter((x) => !x.problem);
  const skipped = plan.conversations.filter((x) => x.problem);
  const count = (nodes) => nodes.reduce((n, x) => n + 1 + (x.options ?? []).reduce((m, o) => m + count(o.body ?? []), 0)
    + (x.cases ?? []).reduce((m, c) => m + count(c.body ?? []), 0), 0);
  const notes = (nodes) => nodes.reduce((n, x) => n + (x.note ? 1 : 0) + (x.options ?? []).reduce((m, o) => m + notes(o.body ?? []), 0)
    + (x.cases ?? []).reduce((m, c) => m + notes(c.body ?? []), 0), 0);
  const groups = new Map(ctx.data.project.scenes.map((s) => [s.value, s.name]));
  const body = h("div.import-preview",
    h("p", `${ok.length} conversations (${ok.reduce((n, x) => n + count(x.c.body ?? []), 0)} rows, ${ok.reduce((n, x) => n + notes(x.c.body ?? []) + (x.c.noteAfter ? 1 : 0), 0)} notes from the draft) will be added.`),
    h("ul.import-list", ok.map(({ c }) => h("li", h("b", c.name), ` · ${groups.get(c.scene) ?? c.scene} · ${count(c.body ?? [])} rows`))),
    skipped.length ? [h("p.warn", "Left out:"), h("ul.import-list", skipped.map(({ c, problem }) => h("li", h("b", c.name ?? "?"), " — " + problem)))] : null,
    plan.storyScenes.some((s) => s.make) ? [h("p", "Story scenes added at the end of the story (opening = the page's first conversation; set the first location and the rest on the Story scenes page):"),
      h("ul.import-list", plan.storyScenes.filter((s) => s.make).map((s) => h("li", h("b", s.id), ` — ${s.title} · opens with ${s.opening}`)))] : null,
    plan.uiText.length ? [h("p", "UI text:"), h("ul.import-list", plan.uiText.map((t) => h("li", h("b", t.key), t.exists ? " — already there (left as it is)" : " — added")))] : null,
    plan.problems.length ? [h("p.warn", "Notes from the export:"), h("ul.import-list", plan.problems.map((x) => h("li", x)))] : null);
  if (!ok.length && !plan.uiText.some((t) => !t.exists)) {
    await modal({ title: "Nothing to import", body, actions: [{ label: "Close", kind: "primary", value: null }], wide: true });
    return;
  }
  const go = await modal({ title: "Import", body, wide: true, actions: [{ label: "Cancel", value: null }, { label: "Import", kind: "primary", value: true }] });
  if (!go) return;
  toast("Importing…");
  try {
    const r = await applyImport(ctx, plan);
    toast(`Imported ${r.conversations} conversations, ${r.scenes} story scenes and ${r.keys} UI texts.`);
    dispatchEvent(new HashChangeEvent("hashchange"));
  } catch (e) {
    fail(e);
  }
}
