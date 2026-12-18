// Google sign-in (Google Identity Services, token model). The access token lasts about an hour; it is kept in
// sessionStorage and renewed without a prompt while your Google session is alive.
import { config } from "./config.js";

const KEY = "gpsw.token";
let tokenClient = null;
let pending = null;
const listeners = new Set();

export const onAuthChange = (fn) => listeners.add(fn);
const notify = () => listeners.forEach((fn) => fn(isSignedIn()));

function saved() {
  try {
    const t = JSON.parse(sessionStorage.getItem(KEY));
    return t && t.expires > Date.now() + 60_000 ? t : null;
  } catch {
    return null;
  }
}

export const isSignedIn = () => !!saved();
export const isConfigured = () => !!config.googleClientId;

async function gis() {
  for (let i = 0; i < 100 && !window.google?.accounts?.oauth2; i++) await new Promise((r) => setTimeout(r, 100));
  if (!window.google?.accounts?.oauth2) throw new Error("Google sign-in didn't load. Are you offline?");
  return window.google.accounts.oauth2;
}

// prompt: "" = silent when possible, "consent" = always show Google's window.
export async function signIn(prompt = "") {
  if (!isConfigured()) throw new Error("No Google client id yet: set googleClientId in src/config.js.");
  if (pending) return pending;
  const oauth2 = await gis();
  pending = new Promise((resolve, reject) => {
    tokenClient ??= oauth2.initTokenClient({ client_id: config.googleClientId, scope: config.scope, callback: () => {} });
    tokenClient.callback = (r) => {
      pending = null;
      if (r.error) return reject(new Error(`Google sign-in: ${r.error_description || r.error}`));
      sessionStorage.setItem(KEY, JSON.stringify({ token: r.access_token, expires: Date.now() + r.expires_in * 1000 }));
      notify();
      resolve(r.access_token);
    };
    tokenClient.error_callback = (e) => {
      pending = null;
      reject(new Error(e?.type === "popup_closed" ? "Sign-in window closed." : `Google sign-in: ${e?.message || e?.type}`));
    };
    tokenClient.requestAccessToken({ prompt });
  });
  return pending;
}

export async function token() {
  const t = saved()?.token;
  if (t) return t;
  // no connection: fail at once as a network error (callers then use the copy on this computer)
  if (!navigator.onLine) throw new TypeError("Offline");
  return signIn("");
}

export function signOut() {
  const t = saved();
  sessionStorage.removeItem(KEY);
  if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t.token, () => {});
  notify();
}

// The token went bad (revoked, expired early): forget it so the next call signs in again.
export function dropToken() {
  sessionStorage.removeItem(KEY);
}
