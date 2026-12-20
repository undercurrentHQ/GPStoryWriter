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

$("#signin").addEventListener("click", () => google.signInByButton().then(route, fail));
google.onAuthChange(updateAuth);
window.addEventListener("hashchange", () => {
  arrived();
  route();
  if (history.state?.scrollY) restoreScroll(history.state.scrollY);
});
updateAuth();

// ---- Back: the last page, at the spot you were reading -------------------------------------------
// Each history entry keeps its depth (pages opened before it here) and where the page was scrolled to; Back is the
// browser's own back, so Alt+← and the mouse's back button do the same.

let depth = 0;
let started = false;
let restoring = false;

// A new page gets the next depth; a page come back to keeps its own.
function arrived() {
  const state = history.state;
  if (state?.depth == null) history.replaceState({ ...(state ?? {}), depth: depth = started ? depth + 1 : 0 }, "");
  else depth = state.depth;
  started = true;
  $("#back").disabled = depth === 0;
}

function rememberScroll() {
  if (restoring || history.state?.depth == null) return;
  history.replaceState({ ...history.state, scrollY: Math.round(scrollY) }, "");
}

// Pages draw after loading, so keep putting the scroll back for a moment, until the user scrolls themself.
function restoreScroll(y) {
  restoring = true;
  const until = performance.now() + 2500;
  const stop = () => { restoring = false; removeEventListener("wheel", stop); removeEventListener("keydown", stop); removeEventListener("touchstart", stop); };
  addEventListener("wheel", stop, { passive: true });
  addEventListener("keydown", stop);
  addEventListener("touchstart", stop, { passive: true });
  const step = () => {
    if (!restoring) return;
    if (Math.abs(scrollY - y) > 2) scrollTo(0, y);
    if (performance.now() < until) requestAnimationFrame(step);
    else stop();
  };
  requestAnimationFrame(step);
}

let scrollTimer = 0;
addEventListener("scroll", () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(rememberScroll, 150); }, { passive: true });
// before a click or key opens another page, so the spot is current
addEventListener("pointerdown", rememberScroll, true);
addEventListener("keydown", rememberScroll, true);
$("#back").addEventListener("click", () => { if (depth > 0) history.back(); });

arrived();
route();
if (history.state?.scrollY) restoreScroll(history.state.scrollY);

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

