// The page: routing (#/…), the signed-in state, and the open project.
import { $, h, fail } from "./dom.js";
import * as google from "./google.js";
import { homeView } from "./views/home.js";
import { projectView } from "./views/project.js";

const view = $("#view");

// Routes: #/  ·  #/p/<folderId>  ·  #/p/<folderId>/<section>/<item>  ·  #/p/<folderId>/conversations/<file>/<lineId>
// (the last one opens the conversation at that line: Unity's Content Check links to it)
function route() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  view.replaceChildren();
  $("#crumbs").replaceChildren();
  $("#sync").hidden = true;
  document.querySelector(".popover")?.remove();
  try {
    if (parts[0] === "p" && parts[1]) projectView(view, { folderId: parts[1], section: parts[2], item: parts[3], line: Number(parts[4]) || null });
    else homeView(view);
  } catch (e) {
    fail(e);
  }
}

function updateAuth() {
  const button = $("#signin");
  button.hidden = google.isSignedIn() || !google.isConfigured();
}

$("#signin").addEventListener("click", () => google.signIn("consent").then(route, fail));
google.onAuthChange(updateAuth);
window.addEventListener("hashchange", route);
updateAuth();
route();

if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

// "Install app": Chrome and Edge offer it once the page qualifies (manifest + service worker); hidden once installed
// or when already running as the app.
let installPrompt = null;
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  $("#install").hidden = matchMedia("(display-mode: standalone)").matches;
});
addEventListener("appinstalled", () => {
  installPrompt = null;
  $("#install").hidden = true;
});
$("#install").addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => {});
  installPrompt = null;
  $("#install").hidden = true;
});

