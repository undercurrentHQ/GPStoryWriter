// Home: sign in, the list of games, and importing a game from Unity.
import { h, fail, toast, setCrumbs } from "../dom.js";
import * as google from "../google.js";
import * as drive from "../drive.js";
import { readExportFolder, importExport } from "../project.js";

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
    root.append(h("section.card.narrow",
      h("h1", "GP Story Writer"),
      h("p.muted", "Write your games' stories anywhere. Your scripts stay in your own Google Drive."),
      h("button.btn.primary.big", { type: "button", onclick: () => google.signIn("consent").then(() => homeView(root.replaceChildren() || root), fail) }, "Sign in with Google"),
      sampleLink(),
    ));
    return;
  }

  const list = h("div.projects", h("p.muted", "Loading your games…"));
  root.append(
    h("section.page",
      h("h1", "Your games"),
      list,
      importCard(),
    ),
  );

  drive.projectFolders().then((folders) => {
    list.replaceChildren(...(folders.length
      ? folders.sort((a, b) => a.name.localeCompare(b.name)).map((f) => h("a.project-tile", { href: `#/p/${f.id}` },
          h("span.title", f.name), h("span.muted", "Changed " + new Date(f.modifiedTime).toLocaleString())))
      : [h("p.muted", "No games yet. Import one from Unity below.")]));
  }, (e) => {
    list.replaceChildren(h("p.bad", e.message));
  });
}

function importCard() {
  const status = h("p.hint");
  const email = h("input.input", {
    type: "email", placeholder: "…@….iam.gserviceaccount.com",
    value: localStorage.getItem(SA_KEY) ?? "",
  });
  const picker = h("input", { type: "file", webkitdirectory: true, hidden: true });
  const button = h("button.btn.primary", { type: "button", onclick: () => picker.click() }, "Choose the StoryWriterExport folder…");

  picker.addEventListener("change", async () => {
    if (!picker.files.length) return;
    button.disabled = true;
    try {
      const exported = await readExportFolder(picker.files);
      status.textContent = `Uploading ${exported.project.game}: ${exported.conversations.length} conversations…`;
      const folder = await importExport(exported, (done, total) => (status.textContent = `Uploading… ${done} / ${total}`));

      const sa = email.value.trim();
      if (sa) {
        localStorage.setItem(SA_KEY, sa);
        await drive.share(folder.id, sa);
      }

      status.replaceChildren(
        h("span.ok", "Imported. "),
        "In Unity, open ", h("b", "Tools › GP Tools › Story Writer › Settings"), " and paste this Drive Folder Id: ",
        copyable(folder.id),
        sa ? "" : h("span.warn", " (not shared with Unity's service account yet: add its email and import again, or share the folder in Drive.)"),
      );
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

const sampleLink = () => h("p.hint", h("a", { href: "#/p/sample" }, "Look around a sample game"), " (no sign-in needed).");

export function copyable(text) {
  return h("button.copy", { type: "button", title: "Copy", onclick: () => navigator.clipboard.writeText(text).then(() => toast("Copied")) }, h("code", text), " ⧉");
}
