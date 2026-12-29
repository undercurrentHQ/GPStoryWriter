// What Unity reports back (unity-report.json, FORMAT.md): when it last synced, which version of each file it applied,
// and the last Content Check's issues. The tool makes the file (its Drive access only covers files it made); Unity
// updates it after every sync and Content Check.
import * as drive from "./drive.js";
import { fits } from "./fit.js";
import { refreshMaps } from "./maps.js";
import { refreshGame } from "./game-lists.js";
import { refreshIndex } from "./project.js";
import { getCached, putCached } from "./store.js";

export const REPORT_FILE = "unity-report.json";

// Checks the Content Check runs that the tool's own check doesn't: shown on the lines themselves.
const UNITY_ONLY = new Set(["Text overflow", "Fonts"]);

export async function loadUnityReport(data) {
  if (data.sample) {
    try { const r = await fetch(`${data.folder.id}/${REPORT_FILE}`); data.unity = r.ok ? await r.json() : null; } catch { data.unity = null; }
    return;
  }
  if (data.offline) return;
  if (!data.files.unityReport) {
    // made once per game; Unity fills it in on its next sync
    data.files.unityReport = await drive.createFile(REPORT_FILE, data.folder.id, "{}\n");
    data.unity = null;
    return;
  }
  // the copy on this computer when it is still the one in Drive
  const { id, md5Checksum: md5 } = data.files.unityReport;
  const cached = await getCached(id).catch(() => null);
  if (md5 && cached?.md5 === md5) { data.unity = cached.data; return; }
  data.unity = await drive.readJson(id).catch(() => null);
  if (md5 && data.unity) putCached(id, { md5, data: data.unity }).catch(() => {});
}

// Re-reads the report when the page gets focus again (at most every 20 s), and tells the views when it changed.
export function watchUnityReport(data) {
  let last = Date.now();
  addEventListener("focus", async () => {
    if (Date.now() - last < 20000 || !data.files?.unityReport || data.offline) return;
    last = Date.now();
    refreshMaps(data).then((changed) => changed && dispatchEvent(new Event("gpsw:unity")), () => {});
    refreshGame(data).then((changed) => {
      if (!changed) return;
      refreshIndex(data);
      // other pages on the left: all of it is drawn again, unless something is being written
      const busy = document.querySelector("dialog[open], .popover") || document.activeElement?.closest?.("input, textarea, [contenteditable]");
      dispatchEvent(changed.pages && !busy ? new HashChangeEvent("hashchange") : new Event("gpsw:unity"));
    }, () => {});
    try {
      const meta = await drive.meta(data.files.unityReport.id);
      if (meta.md5Checksum === data.files.unityReport.md5Checksum) return;
      data.files.unityReport = meta;
      data.unity = await drive.readJson(meta.id);
      dispatchEvent(new Event("gpsw:unity"));
    } catch { /* offline: try on the next focus */ }
  });
}

const applied = (data) => data.unity?.unity?.applied ?? null;

// The files saved here since Unity last applied them: [{ path, name }].
export function notInUnityYet(data) {
  const a = applied(data);
  if (!a) return [];
  const out = [];
  const check = (path, md5, name) => md5 && a[path] !== md5 && out.push({ path, name });
  check("project.json", data.files.project?.md5Checksum, "Game content (characters, story scenes, …)");
  check("ui-text.json", data.files.uiText?.md5Checksum, "UI text");
  for (const c of data.conversations) check("conversations/" + c.file.name, c.file.md5Checksum, c.data.name);
  return out;
}

export const unityChanged = (data, entry) => {
  const a = applied(data);
  return !!a && a["conversations/" + entry.file.name] !== entry.file.md5Checksum;
};

// Unity's findings on a conversation's lines that the tool can't see itself, in the editor's problem format. With
// Unity's measurements, text that doesn't fit is checked here as you type (replacing Unity's overflow results).
export function unityProblems(data, entry) {
  const out = [];
  const layout = data.unity?.layout;
  const issues = data.unity?.check?.issues ?? [];
  const stale = unityChanged(data, entry) ? " (as of Unity's last check, before your latest changes)" : "";
  for (const i of issues) {
    if (i.conversation !== entry.data.name || !UNITY_ONLY.has(i.category)) continue;
    if (layout?.length && i.category === "Text overflow") continue;
    out.push({ lineId: i.lineId ?? null, level: i.severity === "Error" ? "error" : "warn", message: `Unity: ${i.message}${stale}` });
  }
  if (layout?.length) out.push(...fitProblems(data, entry.data.body, layout));
  out.push(...testProblems(data, entry.data.name));
  return out;
}

// The Smoke Test's and Resume Test's findings about a conversation (no line: shown at the top of it).
export function testProblems(data, name) {
  const out = [];
  for (const [test, t] of Object.entries(data.unity?.tests ?? {})) {
    for (const f of t.findings ?? []) {
      if (f.conversation !== name) continue;
      out.push({ lineId: null, level: f.severity === "Error" ? "error" : "warn", message: `${test}${f.label && f.label !== name ? ` (${f.label})` : ""}: ${f.message}` });
    }
  }
  return out;
}

// conversation → "error" | "warn" from the runtime tests
export function testStatus(data) {
  const status = new Map();
  for (const t of Object.values(data.unity?.tests ?? {})) {
    for (const f of t.findings ?? []) {
      if (!f.conversation) continue;
      if (f.severity === "Error") status.set(f.conversation, "error");
      else if (!status.has(f.conversation)) status.set(f.conversation, "warn");
    }
  }
  return status;
}

export function fitProblems(data, body, layout) {
  const out = [];
  const boxes = new Map(layout.map((b) => [`${b.box}|${b.locale}`, b]));
  const names = new Map(data.project.locales.map((l) => [l.code, l.name]));
  const check = (holder, kind, lineId) => {
    if (lineId == null || !holder?.text) return;
    for (const [code, text] of Object.entries(holder.text)) {
      const box = text && boxes.get(`${kind}|${code}`);
      if (!box) continue;
      const r = fits(text, box);
      if (!r.ok) out.push({ lineId, level: "error", message: `${names.get(code) ?? code}: doesn't fit the ${kind}: about ${r.needed} lines, ${r.room} fit.` });
    }
  };
  const visit = (list) => {
    for (const n of list ?? []) {
      if (n.kind === "line") check(n, "dialogue box", n.lineId);
      if (n.header?.text) check(n.header, "dialogue box", n.lineId);
      for (const o of n.options ?? []) {
        if (n.kind === "choice") check(o, "choice button", o.lineId);
        visit(o.body);
      }
      for (const c of n.cases ?? []) visit(c.body);
    }
  };
  visit(body);
  return out;
}

export function ago(iso) {
  if (!iso) return "never";
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleString();
}
