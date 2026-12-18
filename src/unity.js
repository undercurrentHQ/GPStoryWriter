// What Unity reports back (unity-report.json, FORMAT.md): when it last synced, which version of each file it applied,
// and the last Content Check's issues. The tool makes the file (its Drive access only covers files it made); Unity
// updates it after every sync and Content Check.
import * as drive from "./drive.js";

export const REPORT_FILE = "unity-report.json";

// Checks the Content Check runs that the tool's own check doesn't: shown on the lines themselves.
const UNITY_ONLY = new Set(["Text overflow", "Fonts"]);

export async function loadUnityReport(data) {
  if (data.sample) {
    try { const r = await fetch("sample/" + REPORT_FILE); data.unity = r.ok ? await r.json() : null; } catch { data.unity = null; }
    return;
  }
  if (data.offline) return;
  if (!data.files.unityReport) {
    // made once per game; Unity fills it in on its next sync
    data.files.unityReport = await drive.createFile(REPORT_FILE, data.folder.id, "{}\n");
    data.unity = null;
    return;
  }
  data.unity = await drive.readJson(data.files.unityReport.id).catch(() => null);
}

// Re-reads the report when the page gets focus again (at most every 20 s), and tells the views when it changed.
export function watchUnityReport(data) {
  let last = Date.now();
  addEventListener("focus", async () => {
    if (Date.now() - last < 20000 || !data.files?.unityReport || data.offline) return;
    last = Date.now();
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

// Unity's findings on a conversation's lines that the tool can't see itself, in the editor's problem format.
export function unityProblems(data, entry) {
  const issues = data.unity?.check?.issues;
  if (!issues?.length) return [];
  const stale = unityChanged(data, entry) ? " (as of Unity's last check, before your latest changes)" : "";
  return issues.filter((i) => i.conversation === entry.data.name && UNITY_ONLY.has(i.category))
    .map((i) => ({ lineId: i.lineId ?? null, level: i.severity === "Error" ? "error" : "warn", message: `Unity: ${i.message}${stale}` }));
}

export function ago(iso) {
  if (!iso) return "never";
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleString();
}
