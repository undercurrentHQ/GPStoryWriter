// Google Drive REST calls. With the drive.file scope the app sees only the files it created, which is why projects
// are imported through the app (never uploaded by hand).
import { config } from "./config.js";
import { token, dropToken } from "./google.js";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
export const FOLDER = "application/vnd.google-apps.folder";
const FIELDS = "id,name,mimeType,md5Checksum,createdTime,modifiedTime,version,appProperties";

const RATE_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);
const MAX_TRIES = 6;

// Retries what Drive says to retry: an expired token once, and rate limits (429, or 403 with a rate-limit reason) and
// server errors with exponential backoff (1, 2, 4, 8, 16 s, plus jitter), as Google's docs ask.
async function call(url, init = {}, attempt = 0, reauthed = false) {
  const r = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${await token()}` } });
  if (r.status === 401 && !reauthed) {
    dropToken();
    return call(url, init, attempt, true);
  }
  if (r.ok) return r;

  const body = await r.json().catch(() => ({}));
  const reason = body.error?.errors?.[0]?.reason ?? body.error?.status;
  const retryable = r.status === 429 || r.status >= 500 || (r.status === 403 && RATE_REASONS.has(reason));
  if (retryable && attempt < MAX_TRIES - 1) {
    await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt + Math.random() * 500));
    return call(url, init, attempt + 1, reauthed);
  }
  throw new Error(`Drive: ${body.error?.message || r.status + " " + r.statusText}`);
}

const q = (s) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export async function list(query) {
  const files = [];
  let pageToken = "";
  do {
    const url = `${API}/files?q=${encodeURIComponent(query + " and trashed = false")}&pageSize=1000&fields=nextPageToken,files(${FIELDS})${pageToken ? "&pageToken=" + pageToken : ""}`;
    const data = await (await call(url)).json();
    files.push(...data.files);
    pageToken = data.nextPageToken;
  } while (pageToken);
  return files;
}

export const children = (folderId) => list(`'${q(folderId)}' in parents`);

export async function meta(fileId) {
  return (await call(`${API}/files/${fileId}?fields=${FIELDS}`)).json();
}

export async function readText(fileId) {
  return (await call(`${API}/files/${fileId}?alt=media`)).text();
}

export async function readBlob(fileId) {
  return (await call(`${API}/files/${fileId}?alt=media`)).blob();
}

export async function readJson(fileId) {
  return JSON.parse(await readText(fileId));
}

export async function createFolder(name, parentId, appProperties) {
  const body = { name, mimeType: FOLDER, parents: parentId ? [parentId] : undefined, appProperties };
  return (await call(`${API}/files?fields=${FIELDS}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
}

export async function createFile(name, parentId, content, mimeType = "application/json") {
  const boundary = "gpsw" + Math.random().toString(36).slice(2);
  const metaPart = JSON.stringify({ name, parents: [parentId], mimeType });
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaPart}\r\n`,
    `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`, content, `\r\n--${boundary}--`,
  ]);
  return (await call(`${UPLOAD}/files?uploadType=multipart&fields=${FIELDS}`, {
    method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body,
  })).json();
}

// Replaces a file's content. expected: the file as you read it, { version, md5 } (or just a version); if its content
// changed since (another device), nothing is written and the error says so. Drive's version also counts changes Drive
// makes by itself after an upload, so a newer version with the same checksum is not a change.
export async function updateFile(fileId, content, expected, mimeType = "application/json") {
  const { version, md5 } = expected != null && typeof expected === "object" ? expected : { version: expected };
  if (version != null) {
    const now = await meta(fileId);
    if (String(now.version) !== String(version) && !(md5 && now.md5Checksum === md5)) {
      const e = new Error("This file was changed somewhere else since you opened it.");
      e.conflict = now;
      throw e;
    }
  }
  return (await call(`${UPLOAD}/files/${fileId}?uploadType=media&fields=${FIELDS}`, {
    method: "PATCH", headers: { "Content-Type": mimeType }, body: content,
  })).json();
}

export async function share(fileId, email) {
  await call(`${API}/files/${fileId}/permissions?sendNotificationEmail=false`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role: "writer", type: "user", emailAddress: email }),
  });
}

// The app's root folder ("GP Story Writer"), made on first use.
export async function rootFolder() {
  const found = await list(`mimeType = '${FOLDER}' and appProperties has { key='gpsw' and value='root' }`);
  if (found.length) return found[0];
  return createFolder(config.rootFolderName, null, { gpsw: "root" });
}

export async function projectFolders() {
  return list(`mimeType = '${FOLDER}' and appProperties has { key='gpsw' and value='project' }`);
}

// Runs fn over items, n at a time (Drive dislikes bursts).
export async function pool(items, n, fn, onProgress) {
  let next = 0;
  let done = 0;
  const results = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
      onProgress?.(++done, items.length);
    }
  }));
  return results;
}

// Moves a file or folder from one folder to another.
export async function move(fileId, fromId, toId) {
  return (await call(`${API}/files/${fileId}?addParents=${toId}&removeParents=${fromId}&fields=${FIELDS}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}",
  })).json();
}

export async function rename(fileId, name) {
  return (await call(`${API}/files/${fileId}?fields=${FIELDS}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
  })).json();
}

// Adds to a file's or folder's appProperties (null takes one away).
export async function setProperties(fileId, appProperties) {
  return (await call(`${API}/files/${fileId}?fields=${FIELDS}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ appProperties }),
  })).json();
}

// Moves a file to Drive's trash (it can be restored there for 30 days).
export async function trash(fileId) {
  return (await call(`${API}/files/${fileId}?fields=${FIELDS}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }),
  })).json();
}

// Earlier versions of a file, oldest first. Drive keeps them for 30 days (up to 100 per file).
export async function revisions(fileId) {
  const data = await (await call(`${API}/files/${fileId}/revisions?pageSize=200&fields=revisions(id,modifiedTime,size)`)).json();
  return data.revisions ?? [];
}

export async function readRevision(fileId, revisionId) {
  return (await call(`${API}/files/${fileId}/revisions/${revisionId}?alt=media`)).json();
}
