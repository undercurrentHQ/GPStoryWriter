// Google sign-in (Google Identity Services, token model). Google gives a browser app an access token that lasts about
// an hour and no refresh token, so:
// - the token is kept in localStorage: every tab shares it, and it survives closing the browser until it runs out;
// - the account is remembered (login_hint), so signing in again asks Google quietly instead of showing its window;
// - when the token is close to running out, the next click or key press renews it: Google's renewal opens a pop-up,
//   which the browser allows only right after the user's own action.
import { config } from "./config.js";

const KEY = "gpsw.token";
const ACCOUNT_KEY = "gpsw.account";
const RENEW_BEFORE = 10 * 60_000; // renew on activity in the token's last 10 minutes
let tokenClient = null;
let pending = null;
const listeners = new Set();

export const onAuthChange = (fn) => listeners.add(fn);
const notify = () => listeners.forEach((fn) => fn(isSignedIn()));

function stored() {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

function saved() {
  const t = stored();
  return t && t.expires > Date.now() + 60_000 ? t : null;
}

export const isSignedIn = () => !!saved();
export const isConfigured = () => !!config.googleClientId;
const account = () => localStorage.getItem(ACCOUNT_KEY) || "";

async function gis() {
  for (let i = 0; i < 100 && !window.google?.accounts?.oauth2; i++) await new Promise((r) => setTimeout(r, 100));
  if (!window.google?.accounts?.oauth2) throw new Error("Google sign-in didn't load. Are you offline?");
  return window.google.accounts.oauth2;
}

// The signed-in account's email, kept on this computer as the next sign-in's hint (Drive's about.get works with the
// drive.file scope).
async function rememberAccount(accessToken) {
  try {
    const r = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)", { headers: { Authorization: `Bearer ${accessToken}` } });
    const email = r.ok ? (await r.json()).user?.emailAddress : null;
    if (email) localStorage.setItem(ACCOUNT_KEY, email);
  } catch {
    // only a hint
  }
}

// prompt: "" = quiet when Google allows it (the remembered account, consent already given); "select_account" = let the
// user pick an account; "consent" = always show Google's window.
export async function signIn(prompt = "") {
  if (!isConfigured()) throw new Error("No Google client id yet: set googleClientId in src/config.js.");
  if (pending) return pending;
  const oauth2 = await gis();
  pending = new Promise((resolve, reject) => {
    tokenClient ??= oauth2.initTokenClient({ client_id: config.googleClientId, scope: config.scope, callback: () => {} });
    tokenClient.callback = (r) => {
      pending = null;
      if (r.error) return reject(new Error(`Google sign-in: ${r.error_description || r.error}`));
      localStorage.setItem(KEY, JSON.stringify({ token: r.access_token, expires: Date.now() + r.expires_in * 1000 }));
      rememberAccount(r.access_token);
      notify();
      resolve(r.access_token);
    };
    tokenClient.error_callback = (e) => {
      pending = null;
      reject(new Error(e?.type === "popup_closed" ? "Sign-in window closed."
        : e?.type === "popup_failed_to_open" ? "The browser blocked Google's sign-in window: click Sign in."
        : `Google sign-in: ${e?.message || e?.type}`));
    };
    const hint = account();
    tokenClient.requestAccessToken(hint ? { prompt, login_hint: hint } : { prompt });
  });
  return pending;
}

// What a Sign in button does: quiet with the remembered account, else Google's account chooser.
export const signInByButton = () => signIn(account() ? "" : "select_account");

export async function token() {
  const t = saved()?.token;
  if (t) return t;
  // no connection: fail at once as a network error (callers then use the copy on this computer)
  if (!navigator.onLine) throw new TypeError("Offline");
  return signIn("");
}

export function signOut() {
  const t = saved();
  localStorage.removeItem(KEY);
  localStorage.removeItem(ACCOUNT_KEY);
  if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t.token, () => {});
  notify();
}

// The token went bad (revoked, expired early): forget it so the next call signs in again.
export function dropToken() {
  localStorage.removeItem(KEY);
}

// Renews the token on the user's own click or key press in its last minutes, so a save after the hour doesn't ask.
function renewOnActivity() {
  const t = stored();
  if (!t || pending || !navigator.onLine || !isConfigured() || !window.google?.accounts?.oauth2) return;
  if (t.expires - Date.now() > RENEW_BEFORE) return;
  signIn("").catch(() => {}); // a failure keeps the old token; the next Drive call signs in as before
}
addEventListener("pointerdown", renewOnActivity, true);
addEventListener("keydown", renewOnActivity, true);

// another tab signed in or out
addEventListener("storage", (e) => {
  if (e.key === KEY) notify();
});

// a tab opened before this change holds its token per tab: keep it
try {
  const old = sessionStorage.getItem(KEY);
  if (old && !localStorage.getItem(KEY)) localStorage.setItem(KEY, old);
  sessionStorage.removeItem(KEY);
} catch {
  // storage unavailable
}
