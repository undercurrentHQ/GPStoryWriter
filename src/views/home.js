// Home: sign in, the list of games, and importing a game from Unity.
import { h, fail, toast, setCrumbs } from "../dom.js";
import { menu, ask } from "../pickers.js";
import * as google from "../google.js";
import * as drive from "../drive.js";
import { readExportFolder, importExport, LANGUAGES, newProjectFiles, createProject, TYPES, folderType, dropCached } from "../project.js";
import { recentGames, forgetGame } from "./project.js";

const SA_KEY = "gpsw.serviceAccount";

export function homeView(root) {
  setCrumbs();

  if (!google.isConfigured()) {
    root.append(h("section.card.narrow",
      h("h1", "Almost ready"),
      h("p", "This copy of the Story Writer has no Google client id yet. Put it in ", h("code", "src/config.js"), " (the README says how to make one)."),
      sampleLink(),
    ));
    return;
  }

  if (!google.isSignedIn()) {
    const recent = recentGames();
    root.append(h("section.card.narrow",
      h("h1", "GP Story Writer"),
      h("p.muted", "Write your games' stories anywhere. Your scripts stay in your own Google Drive."),
      navigator.onLine ? h("button.btn.primary.big", { type: "button", onclick: () => google.signInByButton().then(() => homeView(root.replaceChildren() || root), fail) }, "Sign in with Google")
        : h("p.warn", "You're offline. Games opened on this computer before still open; your edits are saved to Drive when you're back online."),
      recent.length ? h("div.recent-games", h("h2", "On this computer"), recent.map((g) => h("a.project-tile", { href: `#/p/${g.id}` },
        h("span.title", g.name), typeLabel(g.type), h("span.muted", "Opened " + new Date(g.at).toLocaleString())))) : null,
      sampleLink(),
    ));
    return;
  }

  const list = h("div.projects", h("p.muted", "Loading your games…"));
  root.append(
    h("section.page",
      h("h1", "Your games"),
      list,
      newGameCard(),
      importCard(),
    ),
  );

  drive.projectFolders().then((folders) => {
    folders.sort((a, b) => a.name.localeCompare(b.name));
    const archivedList = h("div.projects");
    const archived = h("details.archived-games", h("summary"), archivedList);
    list.after(archived);
    const isArchived = (f) => f.appProperties?.archived === "1";
    const draw = () => {
      const shown = folders.filter((f) => !isArchived(f));
      const old = folders.filter(isArchived);
      list.replaceChildren(...(shown.length ? shown.map((f) => tile(f, folders, draw))
        : [h("p.muted", old.length ? "Every game is archived." : "No games yet. Start one below, or import one from Unity.")]));
      archived.hidden = !old.length;
      archived.firstElementChild.textContent = `Archived (${old.length})`;
      archivedList.replaceChildren(...old.map((f) => tile(f, folders, draw)));
    };
    draw();
  }, (e) => {
    list.replaceChildren(h("p.bad", e.message));
  });
}

const typeLabel = (type) => (type ? h("span.badge.type", TYPES[type] ?? type) : null);

// ---- A game in the list ---------------------------------------------------------------------------

function tile(folder, folders, redraw) {
  const type = h("span.type-slot", typeLabel(folder.appProperties?.type));
  if (!folder.typeChecked) {
    folder.typeChecked = true;
    folderType(folder).then((t) => {
      if (!t || t === folder.appProperties?.type) return;
      folder.appProperties = { ...folder.appProperties, type: t };
      redraw();
    }, () => {});
  }
  const archived = folder.appProperties?.archived === "1";
  return h("div.tile-wrap",
    h(`a.project-tile${archived ? ".archived" : ""}`, { href: `#/p/${folder.id}` },
      h("span.title", folder.name), type, h("span.muted", "Changed " + new Date(folder.modifiedTime).toLocaleString())),
    h("button.mini.tile-menu", { type: "button", title: archived ? "Restore or remove this game" : "Archive or remove this game", "aria-label": `${folder.name} menu`,
      onclick: (e) => menu(e.currentTarget, [
        archived ? { label: "Restore", icon: "↩", hint: "Back to your games", run: () => archive(folder, false, redraw) }
          : { label: "Archive", icon: "🗄", hint: "Out of the way under Archived. Nothing is deleted; it still opens, and Unity still syncs.", run: () => archive(folder, true, redraw) },
        { label: "Remove…", icon: "✕", danger: true, hint: "Moves its folder to Google Drive's trash", run: () => remove(folder, folders, redraw) },
      ], folder.name).catch(fail) }, "⋯"));
}

async function archive(folder, on, redraw) {
  try {
    await drive.setProperties(folder.id, { archived: on ? "1" : null });
    const { archived, ...rest } = folder.appProperties ?? {};
    folder.appProperties = on ? { ...rest, archived: "1" } : rest;
    if (on) await forgetGame(folder.id);
    redraw();
    toast(on ? `${folder.name} is archived` : `${folder.name} is back in your games`);
  } catch (e) {
    fail(e);
  }
}

async function remove(folder, folders, redraw) {
  const typed = await ask({
    title: `Remove ${folder.name}`, label: `Type the game's name to remove it: ${folder.name}`, ok: "Remove",
    hint: "Its whole folder (story, translations, pictures and sounds) goes to Google Drive's trash. You can restore it there for 30 days; after that it's gone for good. The Unity project keeps what it has, but its sync stops working.",
    validate: (v) => (v.trim() === folder.name.trim() ? null : "That isn't the game's name."),
  });
  if (typed === undefined || typed === null) return;
  try {
    await forgetGame(folder.id, { close: true });
    await drive.trash(folder.id);
    await dropCached(folder.id).catch(() => {});
    folders.splice(folders.indexOf(folder), 1);
    redraw();
    toast(`${folder.name} is in Google Drive's trash`);
  } catch (e) {
    fail(e);
  }
}

const serviceAccountInput = () => h("input.input", {
  type: "email", placeholder: "…@….iam.gserviceaccount.com",
  value: localStorage.getItem(SA_KEY) ?? "",
});

async function shareWithUnity(folder, email) {
  const sa = email.value.trim();
  if (!sa) return false;
  localStorage.setItem(SA_KEY, sa);
  await drive.share(folder.id, sa);
  return true;
}

function connectUnity(folder, shared, setUp) {
  return [
    h("span.ok", setUp ? "Created. " : "Imported. "),
    "In Unity, open ", h("b", "Tools › GP Tools › Story Writer › Settings"), " and paste this Drive Folder Id: ",
    copyable(folder.id),
    setUp ? h("span", " Then ", h("b", "Tools › GP Tools › Story Writer › Set Up New Game"), " makes the lists, languages and text tables the story needs. ") : "",
    shared ? "" : h("span.warn", " (not shared with Unity's service account yet: share the folder with it in Drive.)"),
  ];
}

function newGameCard() {
  const status = h("p.hint");
  const name = h("input.input", { placeholder: "e.g. The Lighthouse Keeper" });
  const source = h("select.input", LANGUAGES.map(([code, n]) => h("option", { value: code }, n)));
  const boxes = LANGUAGES.map(([code, n]) => {
    const box = h("input", { type: "checkbox", value: code });
    return { code, n, box, label: h("label.check", box, " ", n) };
  });
  const sync = () => boxes.forEach((b) => {
    const isSource = b.code === source.value;
    b.box.disabled = isSource;
    if (isSource) b.box.checked = true;
  });
  source.addEventListener("change", sync);
  sync();
  const kind = h("select.input", h("option", { value: "vn" }, "Visual Novel (rooms, story scenes)"), h("option", { value: "topdown" }, "Topdown (stages the player walks in)"), h("option", { value: "other" }, "Other (any other genre: conversations and texts)"));
  const email = serviceAccountInput();
  const button = h("button.btn.primary", { type: "button", onclick: create }, "Create the game");

  async function create() {
    const game = name.value.trim();
    if (!game) { name.focus(); return; }
    const codes = [source.value, ...boxes.filter((b) => b.box.checked && b.code !== source.value).map((b) => b.code)];
    const locales = codes.map((c) => ({ code: c, name: LANGUAGES.find(([code]) => code === c)[1] }));
    button.disabled = true;
    status.textContent = "Creating…";
    try {
      const folder = await createProject(newProjectFiles(game, source.value, locales, { type: kind.value }));
      const shared = await shareWithUnity(folder, email);
      status.replaceChildren(...connectUnity(folder, shared, true), " ", h("a", { href: `#/p/${folder.id}` }, "Open it and start writing →"));
      toast("Game created");
    } catch (e) {
      status.textContent = "";
      fail(e);
    } finally {
      button.disabled = false;
    }
  }

  return h("section.card",
    h("h2", "Start a new game"),
    h("p.hint", "Write the story here first; make the Unity project whenever you're ready. The game starts with one place (a visual novel's room “Room1”, a topdown game's stage “Stage1”; none in any other genre) and the conversation “Opening”."),
    h("div.form-grid",
      h("label", "Name"), name,
      h("label", "Kind"), kind,
      h("label", "Written in"), source,
      h("label", "Languages"), h("div.checks", boxes.map((b) => b.label)),
      h("label", "Unity's service account"), h("div", email, h("p.hint.small", "Optional: the ", h("code", "client_email"), " in the Unity project's key file, so Unity can read the story."))),
    h("div.row-actions", button),
    status,
  );
}

function importCard() {
  const status = h("p.hint");
  const email = serviceAccountInput();
  const picker = h("input", { type: "file", webkitdirectory: true, hidden: true });
  const button = h("button.btn.primary", { type: "button", onclick: () => picker.click() }, "Choose the StoryWriterExport folder…");

  picker.addEventListener("change", async () => {
    if (!picker.files.length) return;
    button.disabled = true;
    try {
      const exported = await readExportFolder(picker.files);
      status.textContent = `Uploading ${exported.project.game}: ${exported.conversations.length} conversations…`;
      const folder = await importExport(exported, (done, total) => (status.textContent = `Uploading… ${done} / ${total}`));

      const shared = await shareWithUnity(folder, email);
      status.replaceChildren(...connectUnity(folder, shared, false));
      toast("Game imported");
    } catch (e) {
      status.textContent = "";
      fail(e);
    } finally {
      button.disabled = false;
      picker.value = "";
    }
  });

  return h("section.card",
    h("h2", "Import a game from Unity"),
    h("ol.steps",
      h("li", "In Unity: ", h("b", "Tools › GP Tools › Story Writer › Export Project"), ". It writes a StoryWriterExport folder in the project folder."),
      h("li", "Unity's service account (the ", h("code", "client_email"), " in its key file), so Unity can read the story:", h("div", email)),
      h("li", button, picker),
    ),
    status,
  );
}

const sampleLink = () => h("p.hint", h("a", { href: "#/p/sample" }, "Look around a sample game"), " or ", h("a", { href: "#/p/sample-topdown" }, "a topdown one"), " (no sign-in needed).");

export function copyable(text) {
  return h("button.copy", { type: "button", title: "Copy", onclick: () => navigator.clipboard.writeText(text).then(() => toast("Copied")) }, h("code", text), " ⧉");
}
