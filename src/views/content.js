// The game's content pages: overview, story scenes, characters, items, flags & states, signals, sounds, cut-ins, UI text;
// locations and mini games are in world.js. Every change saves itself (project.json / ui-text.json), and
// Unity's sync builds the assets from them.
import { playStory } from "./player.js";
import { h, hue, fail, toast } from "../dom.js";
import { hasPage, parseSignals, gpUiText, uiTextOrder, uiTextByName, placeUiText, isTopdown, isOther, TYPES, typeOf } from "../project.js";
import { pick, menu, ask, confirm } from "../pickers.js";
import { sourceHash } from "../hash.js";
import { renameNames, portraitUses } from "../rename.js";
import { localePicker, SECTIONS } from "./project.js";
import { imageSlot, portraitDialog, portraitPreview, layersOf, soundButton, chooseFile } from "./media-ui.js";
import { importMedia, uploadMedia, adoptCutIns, cutInPath, mediaUrl } from "../media.js";
import * as drive from "../drive.js";
import { locations, miniGames } from "./world.js";
import { stages } from "./stages.js";
import { translateView, addLanguage, moveLanguage, removeLanguage, draftUiTexts, isDraft, sourceArrived } from "./translate.js";
import { searchView } from "./search.js";
import { storyScenesOf, stageConditions, bringsLight } from "../storyflow.js";
import { storyOutline, sceneHref } from "../outline.js";
import { walk } from "../lint.js";
import { marksView } from "./marks.js";
import { mapView } from "./map.js";
import { exportScript } from "../export.js";
import { copyable } from "./home.js";
import { downloadBackup } from "../backup.js";
import { notInUnityYet, ago } from "../unity.js";
import { recordProgress, progressSummary, setGoal } from "../progress.js";
import { characterLines } from "./voice.js";
import { lookDialog, lookThumb, bringInCard } from "./look-ui.js";
import { hasPictures } from "../looks.js";

const ID = /^[A-Za-z][A-Za-z0-9]*$/;
const FLAG = /^[A-Za-z][A-Za-z0-9_]*$/;
const ARG_KINDS = [
  ["Text", "Any text"], ["Number", "A number, e.g. 0.5"], ["WholeNumber", "A whole number"], ["Conversation", "A conversation"],
  ["Location", "A location"], ["StoryScene", "A story scene"], ["Sound", "A sound"], ["Sprite", "A picture"],
];
const TOPDOWN_ARG_KINDS = [
  ...ARG_KINDS.filter(([k]) => k !== "Location" && k !== "StoryScene"),
  ["Stage", "A stage"], ["StartPoint", "A start point of the stage before it"], ["Marker", "Someone or something on a map"], ["Walker", "Someone who can walk"], ["Emote", "An emote"],
  ["Action", "One of the characters' own actions"],
];

export function contentView(root, ctx) {
  if (ctx.section === "map" && hasPage(ctx.data.project, "story")) ctx = { ...ctx, section: "story" };     // an old link
  const pages = { conversations: overview, stages, story, characters, locations, items, minigames: miniGames, flags, signals, sounds, cutins: cutIns, text: uiText, translate: translateView, search: searchView, marks: marksView, map: mapView };
  const title = SECTIONS.find(([id]) => id === ctx.section)?.[1] ?? "Overview";
  const draw = () => {
    const scroll = document.scrollingElement.scrollTop;
    root.replaceChildren(h("div.page-head",
      pages[ctx.section] && ctx.section !== "conversations" ? h("h1", title)
        : h("h1", gameTitle(ctx), typeBadge(ctx)),
      localePicker(ctx)));
    (pages[ctx.section] ?? overview)(root, { ...ctx, redraw: draw });
    document.scrollingElement.scrollTop = scroll;
  };
  draw();
  const onReloaded = () => (root.isConnected ? draw() : removeEventListener("gpsw:reloaded", onReloaded));
  addEventListener("gpsw:reloaded", onReloaded);
  const onUnity = () => (!root.isConnected ? removeEventListener("gpsw:unity", onUnity) : (ctx.section === "conversations" || ctx.section === "map" || ctx.section === "stages" || (["characters", "locations"].includes(ctx.section) && !document.querySelector("dialog[open]") && !root.contains(document.activeElement))) ? draw() : null);
  addEventListener("gpsw:unity", onUnity);
}

// ---- Shared editing helpers -----------------------------------------------------------------

const projectChanged = (ctx) => ctx.session.projectChanged();

export function setText(ctx, key, locale, value) {
  const strings = ctx.data.uiText.strings;
  const t = (strings[key] ??= {});
  const src = ctx.data.project.sourceLocale;
  const from = ctx.data.uiText.translatedFrom?.[key];
  if (locale === src && value && !t[src]) sourceArrived(from, value);
  if (value) t[locale] = value;
  else delete t[locale];
  // Claude's draft, now edited by hand: checked
  if (from?.[locale]?.startsWith("draft:")) {
    if (value && locale !== src) from[locale] = sourceHash(t[src] ?? "");
    else delete from[locale];
  }
  ctx.session.uiTextChanged(key);
}

// An input for a UI text key in the chosen language; the source text shows as the placeholder while translating.
export function textField(ctx, key, { multiline = false, placeholder = "" } = {}) {
  const value = ctx.data.uiText.strings[key]?.[ctx.locale] ?? "";
  const source = ctx.locale !== ctx.data.project.sourceLocale ? ctx.data.uiText.strings[key]?.[ctx.data.project.sourceLocale] : null;
  const el = h(multiline ? "textarea.input.text-field" : "input.input.text-field", {
    placeholder: source || placeholder, spellcheck: false, rows: multiline ? 2 : undefined,
    onchange: () => setText(ctx, key, ctx.locale, el.value.trim()),
  });
  el.value = value;
  return el;
}

function plainField(value, onCommit, placeholder = "") {
  const el = h("input.input.text-field", { placeholder, spellcheck: false, onchange: () => onCommit(el.value.trim()) });
  el.value = value ?? "";
  return el;
}

export function toggle(label, checked, onChange, title = "") {
  const box = h("input", { type: "checkbox", checked, onchange: () => onChange(box.checked) });
  return h("label.toggle", { title }, box, " ", label);
}

// Unity adds a name constant (public const string X = "X") to the game's constants class for content code refers to;
// constants already there are kept either way.
export function codeToggle(item, onChange, label = "Used in code") {
  return toggle(label, !!item.code, (v) => {
    if (v) item.code = true;
    else delete item.code;
    onChange();
  }, "Unity adds a name constant for it to the game's code (existing constants are never removed)");
}

const unique = (list, value, what) => (list.some((x) => x.toLowerCase() === value.toLowerCase()) ? `There is already ${what} called ${value}.` : "");

export const validId = (list, what) => (v) => (!v ? "Give it a name." : !ID.test(v) ? "Letters and digits only, starting with a letter." : unique(list, v, what));

export function pickerButton(label, empty, onClick) {
  return h(`button.pick-btn${label ? "" : ".empty"}`, { type: "button", onclick: (e) => onClick(e.currentTarget).catch(fail) }, label || empty);
}

// ---- Usage, gathered once per project (reset when anything changes) ---------------------------

function usage(ctx) {
  if (ctx.data.usage) return ctx.data.usage;
  const u = { lines: 0, speakers: new Map(), flagsSet: new Map(), flagsRead: new Map(), signals: new Map(), translated: new Map(), words: new Map() };
  const bump = (map, key, where) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(where);
  };
  const conditionNames = (cond) => (cond ?? "").split(/[|%]/).map((p) => p.trim().replace(/^!/, "").trim()).filter((p) => p && p !== "else" && p !== "Otherwise");
  const texts = (text) => {
    if (!text) return;
    u.lines++;
    for (const l of ctx.data.project.locales) {
      if (!text[l.code]) continue;
      u.translated.set(l.code, (u.translated.get(l.code) ?? 0) + 1);
      u.words.set(l.code, (u.words.get(l.code) ?? 0) + wordCount(text[l.code], l.code));
    }
  };
  const walk = (list, name) => {
    for (const n of list ?? []) {
      if (n.kind === "line") {
        bump(u.speakers, n.speaker || "(narration)", name);
        texts(n.text);
      }
      for (const holder of [n, n.header ?? {}]) {
        if (holder.flag) bump(u.flagsSet, holder.flag, name);
        for (const s of parseSignals(holder.signal, ctx.data.signals)) bump(u.signals, s.name, name);
      }
      for (const o of n.options ?? []) {
        if (o.flag) bump(u.flagsSet, o.flag, name);
        for (const s of parseSignals(o.signal, ctx.data.signals)) bump(u.signals, s.name, name);
        for (const f of conditionNames(o.when)) bump(u.flagsRead, f, name);
        if (n.kind === "choice") {
          texts(o.text);
          if (o.speaker) bump(u.speakers, o.speaker, name);
        }
        walk(o.body, name);
      }
      for (const c of n.cases ?? []) walk(c.body, name);
    }
  };
  for (const c of ctx.data.conversations) walk(c.data.body, c.data.name);
  for (const loc of ctx.data.project.locations) {
    for (const r of loc.arrivalRules ?? []) for (const q of r.when?.requirements ?? []) if (q.kind === "Flag" || q.kind === "State") bump(u.flagsRead, q.value, "arrival at " + loc.id);
  }
  for (const { when, where } of stageConditions(ctx.data.project)) for (const q of when.requirements ?? []) if (q.kind === "Flag" || q.kind === "State") bump(u.flagsRead, q.value, where);
  return (ctx.data.usage = u);
}

// Where a flag or "Category.Value" is set or checked.
const usesOf = (u, name) => new Set([...(u.flagsSet.get(name) ?? []), ...(u.flagsRead.get(name) ?? [])]);

export const convLink = (ctx, name) => {
  const c = ctx.data.byName.get(name);
  return c ? h("a", { href: `${ctx.base}/conversations/${encodeURIComponent(c.file.name)}` }, name) : h("span.bad", { title: "No conversation with this name" }, name);
};

const used = (set) => h("span.dim", { title: set?.size ? [...set].join(", ") : "" }, set?.size ? `used in ${set.size}` : "unused");

const stat = (n, label) => h("div.stat", h("b", n), h("span.muted", label));

// ---- Overview -------------------------------------------------------------------------------

// The game's name: click to rename it (project.json and the Drive folder).
const TYPE_HINTS = {
  vn: "Story scenes, locations and mini games",
  other: "Any other genre: conversations, characters, items and texts, started by the game's own code",
};

// A topdown game is one because of its stages, which come from Unity; the other two can be switched.
function typeBadge(ctx) {
  const p = ctx.data.project;
  const now = typeOf(p);
  if (now === "topdown") return h("span.badge.type", { title: "What kind of game this is" }, TYPES[now]);
  return h("button.badge.type", { type: "button", title: "What kind of game this is. Click to change it.", onclick: (e) => pick(e.currentTarget, {
    title: "What kind of game is it?", items: Object.entries(TYPE_HINTS).map(([value, hint]) => ({ value, label: TYPES[value], hint })), current: now,
  }).then((v) => {
    if (v === undefined || v === now) return;
    if (v === "other") p.type = v;
    else delete p.type;
    projectChanged(ctx);
    if (!ctx.data.sample) drive.setProperties(ctx.data.folder.id, { type: v }).catch(() => {});
    dispatchEvent(new HashChangeEvent("hashchange"));
  }).catch(fail) }, TYPES[now], " ▾");
}

function gameTitle(ctx) {
  const p = ctx.data.project;
  return h("button.title-edit", { type: "button", title: "Rename the game", onclick: async () => {
    const name = await ask({ title: "Game name", label: "Name (also the name of its Drive folder)", value: p.game ?? "", validate: (v) => (v ? "" : "Give it a name.") });
    if (!name || name === p.game) return;
    p.game = name;
    projectChanged(ctx);
    if (!ctx.data.sample) {
      await drive.rename(ctx.data.folder.id, name).catch(fail);
      ctx.data.folder.name = name;
    }
    dispatchEvent(new HashChangeEvent("hashchange"));
  } }, p.game || "Untitled game", h("span.edit-icon", "✎"));
}

// Words in a text (for Chinese and Japanese, characters), leaving out markup, spaces and punctuation.
const CJK = /^(zh|ja|ko)/;
export function wordCount(text, locale) {
  const plain = (text ?? "").replace(/\[[^\]]*\]/g, " ");
  if (CJK.test(locale)) return (plain.match(/[\p{L}\p{N}]/gu) ?? []).length;
  return (plain.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
}

// Reading time at an unhurried pace: 230 words or 400 characters a minute.
function readingTime(count, locale) {
  const minutes = Math.round(count / (CJK.test(locale) ? 400 : 230));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function overview(root, ctx) {
  const u = usage(ctx);
  const p = ctx.data.project;
  const words = u.words.get(p.sourceLocale) ?? 0;
  const unit = (code) => (CJK.test(code) ? "characters" : "words");
  // in the page header, beside the language picker
  const head = root.querySelector(".page-head");
  if (head) head.append(h("div.head-actions",
    h("button.btn", { type: "button", title: "Export the script: the story to read, print or send (printable page or Markdown)", onclick: () => exportScript(ctx).catch(fail) }, "⇩ Script"),
    h("button.btn", { type: "button", title: "Save a copy: a dated zip of project.json, ui-text.json and every conversation, to keep outside Drive", onclick: () => downloadBackup(ctx).catch(fail) }, "⇩ Backup"),
    head.lastElementChild));
  root.append(
    h("div.stats",
      stat(ctx.data.conversations.length, "conversations"),
      stat(u.lines, "lines"),
      stat(words.toLocaleString(), `${unit(p.sourceLocale)} of text`),
      h("div.stat", { title: "At 400 characters or 230 words a minute" }, h("b", readingTime(words, p.sourceLocale)), h("span.muted", "to read")),
      stat(p.characters.length, "characters"),
      ...(isTopdown(p) ? [stat(p.stages.length, "stages")] : isOther(p) ? [stat(p.items.length, "items")] : [stat(p.locations.length, "locations"), stat(p.storyScenes.length, "story scenes")])),
    h("h2", "Translation"),
    h("div.progress-list", p.locales.map((l, i) => {
      const done = u.translated.get(l.code) ?? 0;
      const pct = u.lines ? Math.round((done / u.lines) * 100) : 0;
      return h("div.progress-row",
        h("span", l.name, l.code === p.sourceLocale ? h("span.dim", " source") : null),
        h("span.bar", h("span", { style: { width: pct + "%" } })),
        h("span.dim.progress-count", `${done} / ${u.lines}`, h("span.progress-pct", ` ${pct}%`)),
        h("span.dim.progress-detail", `${(u.words.get(l.code) ?? 0).toLocaleString()} ${unit(l.code)} · ${readingTime(u.words.get(l.code) ?? 0, l.code)} to read`),
        h("span.lang-tools",
          h("button.mini.faint", { type: "button", title: "Earlier in the game's language list", "aria-label": `Move ${l.name} up`, disabled: i === 0, onclick: () => moveLanguage(ctx, l.code, -1) }, "↑"),
          h("button.mini.faint", { type: "button", title: "Later in the game's language list", "aria-label": `Move ${l.name} down`, disabled: i === p.locales.length - 1, onclick: () => moveLanguage(ctx, l.code, 1) }, "↓"),
          l.code === p.sourceLocale ? null : h("button.mini.faint", { type: "button", title: "Remove this language", "aria-label": `Remove ${l.name}`, onclick: () => removeLanguage(ctx, l.code).catch(fail) }, "✕")));
    })),
    h("div.row-actions", h("button.btn", { type: "button", onclick: (e) => addLanguage(ctx, e.currentTarget).catch(fail) }, "＋ Language")),
    h("p.hint", "Pick a conversation on the left to write in it, or make one with ＋ New."),
    // cards that have nothing to show are null, which append would print as text
    ...[writingCard(ctx), unityCard(ctx), ...speakerLabels(ctx), mediaImport(ctx)].filter(Boolean),
  );
}

// Writing progress on this computer: today, this week, the last two weeks, an optional daily goal.
function writingCard(ctx) {
  if (ctx.data.sample || !ctx.folderId) return null;
  recordProgress(ctx.folderId, ctx.data);
  const s = progressSummary(ctx.folderId);
  const unit = CJK.test(ctx.data.project.sourceLocale) ? "characters" : "words";
  const signed = (n) => (n > 0 ? "+" : "") + n.toLocaleString();
  const max = Math.max(1, s.goal, ...s.days.map((d) => d.gained));
  const card = h("section.card.writing-card",
    h("h2", "Writing"),
    h("div.stats",
      stat(signed(s.today), `${unit} today${s.goal ? ` of ${s.goal.toLocaleString()}` : ""}`),
      stat(signed(s.week), `${unit} this week`),
      s.streak > 1 ? stat(s.streak, "days in a row") : null),
    s.goal ? h("div.goal-bar", { title: `${Math.min(100, Math.round((Math.max(0, s.today) / s.goal) * 100))}% of today's goal` },
      h("span", { style: { width: Math.min(100, Math.max(0, (s.today / s.goal) * 100)) + "%" } })) : null,
    h("div.day-bars", { "aria-label": "The last 14 days" }, s.days.map((d) => h("span.day-bar", {
      title: `${d.date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}: ${signed(d.gained)} ${unit}`,
    }, h(`span${d.gained < 0 ? ".neg" : s.goal && d.gained >= s.goal ? ".met" : ""}`, { style: { height: Math.round((Math.min(max, Math.abs(d.gained)) / max) * 100) + "%" } })))),
    h("p.hint", `Text added minus text removed, in the source language, counted on this computer.${s.started ? "" : " Counting starts now."} `,
      h("button.link", { type: "button", onclick: () => askGoal(ctx).catch(fail) }, s.goal ? "Change the daily goal" : "Set a daily goal")));
  return card;
}

async function askGoal(ctx) {
  const unit = CJK.test(ctx.data.project.sourceLocale) ? "characters" : "words";
  const current = progressSummary(ctx.folderId).goal;
  const v = await ask({ title: "Daily goal", label: `${unit[0].toUpperCase() + unit.slice(1)} a day (empty: no goal)`, value: current ? String(current) : "", type: "number",
    validate: (t) => (t.trim() && !(Number(t) > 0) ? "A number above 0, or empty." : null) });
  if (v === undefined || v === null) return;
  setGoal(ctx.folderId, Math.round(Number(v) || 0));
  dispatchEvent(new HashChangeEvent("hashchange"));
}

// What Unity reported: its last sync, what was saved here since, and the Content Check's findings with links to the lines.
function unityCard(ctx) {
  const { data } = ctx;
  if (data.sample && !data.unity) return null;
  // what Unity's Story Writer Settings need to find this game (the folder in Drive)
  const folderLine = data.sample || !ctx.folderId ? null
    : h("p.folder-id", h("span.dim", "Drive Folder Id "), copyable(ctx.folderId),
      h("span.dim.small", " · paste it in Unity's Tools › GP Tools › Story Writer › Settings"));
  const r = data.unity;
  if (!r?.unity) {
    return h("section.card.unity-card", h("h2", "Unity"), folderLine,
      h("p.hint", "Unity hasn't reported back yet. After its next Story Writer sync it says here when it synced and what its Content Check found."));
  }
  const pending = notInUnityYet(data);
  const check = r.check;
  const issues = check?.issues ?? [];
  const lineHref = (i) => {
    const c = i.conversation && data.byName.get(i.conversation);
    return c ? `${ctx.base}/conversations/${encodeURIComponent(c.file.name)}${i.lineId != null ? "/" + i.lineId : ""}` : null;
  };
  const byCategory = new Map();
  for (const i of issues) (byCategory.get(i.category) ?? byCategory.set(i.category, []).get(i.category)).push(i);
  return h("section.card.unity-card",
    h("h2", "Unity"),
    folderLine,
    h("p", `${r.unity.project ? r.unity.project + " " : ""}synced ${ago(r.unity.syncedAt)}.`,
      pending.length ? h("span.warn", ` ${pending.length} file(s) saved here since: `) : h("span.ok", " It has everything saved here."),
      pending.length ? h("span.dim", pending.slice(0, 8).map((p) => p.name).join(", ") + (pending.length > 8 ? "…" : "")) : null),
    pending.length ? h("p.hint.small", "Unity picks changes up when its window gets focus and before play mode (with Sync Automatically on).") : null,
    check ? h("p", `Content Check ${ago(check.ranAt)}: `,
      h(check.errors ? "b.bad" : "span.ok", `${check.errors} error(s)`), ", ", h(check.warnings ? "span.warn" : "span.ok", `${check.warnings} warning(s)`), ".") : h("p.dim", "No Content Check results yet."),
    Object.entries(r.tests ?? {}).map(([test, t]) => {
      const findings = t.findings ?? [];
      const errors = findings.filter((f) => f.severity === "Error");
      return [
        h("p", `${test} ${t.ranAt ? "ran " + t.ranAt : ""}: `, h(t.failed ? "b.bad" : "span.ok", t.outcome ?? "?"),
          t.warnings ? h("span.warn", `, ${t.warnings} with warnings`) : null, "."),
        findings.length ? h("details.unity-issues", { open: errors.length > 0 && errors.length <= 10 },
          h("summary", h("b", test), h("span.dim", ` ${errors.length} error(s), ${findings.length - errors.length} warning(s)`)),
          h("ul", findings.slice(0, 200).map((f) => {
            const c = f.conversation && data.byName.get(f.conversation);
            return h(`li.${f.severity === "Error" ? "bad" : "warn"}`, c ? h("a", { href: `${ctx.base}/conversations/${encodeURIComponent(c.file.name)}` }, f.conversation) : h("span.dim", f.label ?? ""),
              f.label && c && f.label !== f.conversation ? h("span.dim", ` (${f.label})`) : null, " — ", h("span.issue-text", f.message));
          }))) : null];
    }),
    [...byCategory].map(([category, list]) => h("details.unity-issues", { open: list.some((i) => i.severity === "Error") && list.length <= 20 },
      h("summary", h("b", category), h("span.dim", ` ${list.length}`)),
      h("ul", list.slice(0, 200).map((i) => {
        const href = lineHref(i);
        const where = i.conversation ? `${i.conversation}${i.lineId != null ? " · line " + i.lineId : ""}` : i.where ?? "";
        return h(`li.${i.severity === "Error" ? "bad" : "warn"}`, href ? h("a", { href }, where) : h("span.dim", where), where ? " — " : "", h("span.issue-text", i.message));
      }), list.length > 200 ? h("li.dim", `${list.length - 200} more in Unity's Logs/ContentCheck.md`) : null))));
}

// "A：哥……" — a speaker label typed into the text (left by a script pasted with names). A prefix counts when it starts
// at least two lines in the game, always the same speaker's, or it is the speaker's name; and the line has a speaker.
const LABEL = /^\s*([^\s:：\[\]]{1,6})\s*[:：]\s*/;
function findSpeakerLabels(ctx) {
  const all = [];
  for (const entry of ctx.data.conversations) {
    const lines = [];
    const visit = (nodes) => {
      for (const n of nodes ?? []) {
        for (const holder of [n, n.header ?? {}]) {
          if (!holder.speaker || !holder.text) continue;
          for (const [locale, t] of Object.entries(holder.text)) {
            const m = LABEL.exec(t ?? "");
            if (m) lines.push({ holder, locale, label: m[1], cut: m[0].length });
          }
        }
        for (const o of n.options ?? []) visit(o.body);
        for (const c of n.cases ?? []) visit(c.body);
      }
    };
    visit(entry.data.body);
    if (lines.length) all.push({ entry, lines });
  }
  const speakers = new Map();
  for (const l of all.flatMap((f) => f.lines)) {
    const key = `${l.locale}|${l.label}`;
    if (!speakers.has(key)) speakers.set(key, { who: new Set(), n: 0 });
    speakers.get(key).who.add(l.holder.speaker);
    speakers.get(key).n++;
  }
  const counts = (l) => {
    if (ctx.data.uiText.strings[l.holder.speaker]?.[l.locale] === l.label) return true;
    const s = speakers.get(`${l.locale}|${l.label}`);
    return s.n >= 2 && s.who.size === 1;
  };
  return all.map((f) => ({ entry: f.entry, lines: f.lines.filter(counts) })).filter((f) => f.lines.length);
}

function speakerLabels(ctx) {
  const found = findSpeakerLabels(ctx);
  if (!found.length) return [];
  const total = found.reduce((n, f) => n + f.lines.length, 0);
  const sample = (f) => [...new Set(f.lines.map((l) => l.label + "："))].join(" ");
  return [h("section.card.media-import",
    h("h2", "Speaker labels in the text"),
    h("p", `${total} line(s) start with the speaker's name, like “${found[0].lines[0].label}：”, though the line already says who speaks. The game would show the label too.`),
    h("ul.import-list", found.map((f) => h("li", convLink(ctx, f.entry.data.name), h("span.dim", ` ${f.lines.length} · ${sample(f)}`)))),
    h("button.btn.primary", { type: "button", onclick: () => {
      for (const f of found) {
        for (const l of f.lines) l.holder.text[l.locale] = l.holder.text[l.locale].slice(l.cut);
        ctx.session.changed(f.entry);
      }
      ctx.data.usage = null;
      toast(`Removed ${total} speaker label(s) in ${found.length} conversation(s).`);
      ctx.redraw();
    } }, "Remove the labels"))];
}

// Pictures and sounds that are still only in Unity: Unity's Export Project copies them into StoryWriterExport/media.
function mediaImport(ctx) {
  const p = ctx.data.project;
  const status = h("p.muted");
  const input = h("input", { type: "file", webkitdirectory: true, style: { display: "none" }, onchange: async () => {
    status.textContent = "Reading…";
    try {
      const n = await importMedia(ctx.data, input.files, (done, total) => (status.textContent = `Uploading ${done} / ${total}…`));
      projectChanged(ctx);
      toast(`Added ${n} picture and sound file(s) from Unity.`);
      ctx.redraw();
    } catch (e) {
      status.textContent = "";
      fail(e);
    }
  } });
  return h("section.card.media-import",
    h("h2", p.media ? "Pictures and sounds" : "Bring in the pictures and sounds"),
    h("p", p.media
      ? "Pictures and sounds live in this game's Drive folder. To add ones made in Unity since, export again and choose the folder: only what's missing is added."
      : "Portraits, icons, cover pictures and sounds are still only in Unity. In Unity choose Tools › GP Tools › Story Writer › Export Project, then choose its StoryWriterExport folder here. Until then Unity keeps its own pictures."),
    h("button.btn" + (p.media ? "" : ".primary"), { type: "button", disabled: ctx.data.sample, onclick: () => input.click() }, "Choose the StoryWriterExport folder…"),
    input, status);
}

// ---- Story scenes -----------------------------------------------------------------------------

function story(root, ctx) {
  const p = ctx.data.project;
  const scenes = p.storyScenes;
  const conversationItems = () => [{ value: null, label: "None", icon: "∅" },
    ...[...ctx.data.byName.keys()].sort().map((name) => ({ value: name, label: name }))];

  const set = (s, key, value) => {
    if (value === undefined) return;
    if (value === null) delete s[key];
    else s[key] = value;
    projectChanged(ctx);
    ctx.redraw();
  };

  async function addScene(at) {
    const id = await ask({ title: "New story scene", label: "Id (letters and digits, kept for good once saves exist)", validate: validId(scenes.map((s) => s.id), "a story scene") });
    if (!id) return;
    const before = scenes[at - 1];
    const scene = { id, nameKey: { table: "UI_Text", key: `story_scene_${id}` }, firstLocation: before?.firstLocation ?? p.locations[0]?.id ?? null, transitionBridge: false, freeMoveAfterStart: true, branchGroup: null, endings: [] };
    scenes.splice(at, 0, scene);
    setText(ctx, scene.nameKey.key, p.sourceLocale, id);
    projectChanged(ctx);
    ctx.redraw();
  }

  // branchGroup and endings stay in the file once set (null / [] included): absent means "keep Unity's value".
  const keep = (s, key, value) => {
    if (value === undefined) return;
    s[key] = value;
    projectChanged(ctx);
    ctx.redraw();
  };
  const groups = () => [...new Set(scenes.map((s) => s.branchGroup).filter(Boolean))].sort();
  // A group's scenes must sit next to each other in the list.
  const groupSplit = (g) => {
    const at = scenes.map((s, i) => (s.branchGroup === g ? i : -1)).filter((i) => i >= 0);
    return at.length > 1 && at[at.length - 1] - at[0] !== at.length - 1;
  };
  const endingIds = () => scenes.flatMap((s) => (s.endings ?? []).map((e) => e.id));

  async function addEnding(s) {
    const id = await ask({ title: "New ending", label: "Id (as the game's code reaches it; kept for good once saves exist)", validate: validId(endingIds(), "an ending") });
    if (!id) return;
    const ending = { id, nameKey: { table: "UI_Text", key: `ending_${id}` }, cover: null };
    s.endings = [...(s.endings ?? []), ending];
    setText(ctx, ending.nameKey.key, p.sourceLocale, id);
    projectChanged(ctx);
    ctx.redraw();
  }

  function endingsField(s) {
    const all = endingIds();
    return [
      ...(s.endings ?? []).map((e, k) => h("div.row-actions", { style: { justifyContent: "flex-start", marginBottom: "6px" } },
        imageSlot(ctx, { path: e.cover, folder: "media/covers", size: "cover", onChange: (v) => { if (v === undefined) return; e.cover = v ?? null; projectChanged(ctx); ctx.redraw(); } }),
        e.nameKey?.key ? textField(ctx, e.nameKey.key, { placeholder: "Name shown on the ending's card" }) : null,
        h("span.dim", e.id),
        all.filter((x) => x === e.id).length > 1 ? h("span.warn", "another ending has this Id") : null,
        h("button.mini", { type: "button", title: "Remove this ending", onclick: async () => {
          if (!(await confirm("Remove ending", `Remove the ending ${e.id} from ${s.id}? The game's code that reaches it stays.`, "Remove", true))) return;
          s.endings.splice(k, 1);
          projectChanged(ctx);
          ctx.redraw();
        } }, "✕"))),
      h("button.pick-btn.empty", { type: "button", onclick: () => addEnding(s).catch(fail) }, "add"),
    ];
  }

  function move(i, d) {
    const j = i + d;
    if (j < 0 || j >= scenes.length) return;
    [scenes[i], scenes[j]] = [scenes[j], scenes[i]];
    projectChanged(ctx);
    ctx.redraw();
  }

  // All story scenes at a glance: the picture opens the scene's page, the name goes to the scene's card below.
  function sceneGrid() {
    const toCard = (i) => {
      const el = root.querySelectorAll(".scene-card")[i];
      el.scrollIntoView({ block: "center" });
      el.classList.remove("flash");
      void el.offsetWidth;     // so the flash plays again
      el.classList.add("flash");
    };
    const outline = storyOutline(ctx.data);
    return h("div.scene-grid", scenes.map((s, i) => {
      const key = s.nameKey?.key;
      const name = ctx.data.uiText.strings[key]?.[ctx.locale] || ctx.data.uiText.strings[key]?.[p.sourceLocale] || s.id;
      const has = outline.scenes[i].sections.length;
      const picture = s.cover ?? p.locations.find((l) => l.id === s.firstLocation)?.picture;
      const cover = has
        ? h("a.scene-cover", { href: sceneHref(ctx.base, s.id), title: `${s.id}: read it from the start` })
        : h("button.scene-cover", { type: "button", title: `${s.id} has no conversations yet: see its settings`, onclick: () => toCard(i) });
      cover.append(h("span.scene-number", String(i + 1)));
      if (picture) mediaUrl(ctx.data, picture).then((url) => url && cover.prepend(h("img", { src: url, alt: "" })), () => {});
      return h("div.scene-tile", cover, h("button.scene-name", { type: "button", title: `${s.id}: its settings, below`, onclick: () => toCard(i) }, name));
    }));
  }

  const card = (s, i) => {
    const nameKey = s.nameKey?.key;
    const openingKey = s.openingTextKey?.key;
    return h("li.card.scene-card",
      p.demoEndsBefore === s.id ? h("div.demo-end", "— the long demo ends here —") : null,
      h("div.card-head",
        nameKey ? textField(ctx, nameKey, { placeholder: "Name shown in chapter select" }) : h("span", s.id),
        h("span.dim", s.id),
        h("span.spacer"),
        h("button.mini", { type: "button", title: "Earlier in the story", disabled: i === 0, onclick: () => move(i, -1) }, "↑"),
        h("button.mini", { type: "button", title: "Later in the story", disabled: i === scenes.length - 1, onclick: () => move(i, 1) }, "↓"),
        h("button.mini", {
          type: "button", title: "More", onclick: (e) => menu(e.currentTarget, [
            { icon: "▶", label: "Play from this story scene", run: () => playStory(ctx, { scene: s.id }) },
            { icon: "＋", label: "Add a story scene after this one", run: () => addScene(i + 1) },
            p.demoEndsBefore === s.id
              ? { icon: "✂", label: "Remove the demo end", run: () => set(p, "demoEndsBefore", null) }
              : { icon: "✂", label: "The long demo ends before this scene", run: () => set(p, "demoEndsBefore", s.id) },
            openingKey ? { icon: "✕", label: "Remove the opening text", run: () => set(s, "openingTextKey", null) } : null,
            { icon: "🗑", label: "Delete this story scene", danger: true, run: async () => {
              if (!(await confirm("Delete story scene", `Delete ${s.id}? Saves made in it will no longer resume there. Its conversations stay.`, "Delete", true))) return;
              scenes.splice(i, 1);
              if (p.demoEndsBefore === s.id) delete p.demoEndsBefore;
              projectChanged(ctx);
              ctx.redraw();
            } },
          ]).catch(fail),
        }, "⋯")),
      h("dl.facts.edit",
        h("dt", "Picture"), h("dd", imageSlot(ctx, { path: s.cover, folder: "media/covers", size: "cover", onChange: (v) => set(s, "cover", v ?? null) })),
        h("dt", "First location"), h("dd", pickerButton(s.firstLocation, "choose…", (a) => pick(a, {
          title: "First location", items: p.locations.map((l) => ({ value: l.id, label: l.id })), current: s.firstLocation,
        }).then((v) => set(s, "firstLocation", v)))),
        h("dt", "Opening banner"), h("dd", openingKey
          ? textField(ctx, openingKey, { multiline: true, placeholder: "Shown full screen at the start" })
          : h("button.pick-btn.empty", { type: "button", onclick: () => {
            s.openingTextKey = { table: "UI_Text", key: `op_text_${s.id.toLowerCase()}` };
            projectChanged(ctx);
            ctx.redraw();
          } }, "add")),
        h("dt", "Opening conversation"), h("dd", pickerButton(s.opening, "none", (a) => pick(a, { title: "Opening conversation", items: conversationItems(), current: s.opening ?? null }).then((v) => set(s, "opening", v))),
          s.opening ? [" ", convLink(ctx, s.opening)] : null,
          s.opening || s.startOnBlack ? h("div.toggles", toggle("Start on black", !!s.startOnBlack, (v) => set(s, "startOnBlack", v || null),
            "It starts over black; the room appears at the line with BlackIn_.")) : null,
          s.startOnBlack && s.opening && ctx.data.byName.has(s.opening) && !bringsLight(ctx.data.byName.get(s.opening).data, ctx.data.signals)
            ? h("div.warn", "No BlackIn_ in it: the room only fades in once it has ended.") : null,
          s.startOnBlack && !s.opening ? h("div.warn", "Pick an opening conversation: with none, the scene starts with the room showing.") : null),
        h("dt", "Opening mini game"), h("dd", pickerButton(s.openingMiniGame, "none", (a) => pick(a, {
          title: "Opening mini game", items: [{ value: null, label: "None", icon: "∅" }, ...p.miniGames.map((m) => ({ value: m.id, label: m.id }))], current: s.openingMiniGame ?? null,
        }).then((v) => set(s, "openingMiniGame", v)))),
        h("dt", "Branch group"), h("dd", pickerButton(s.branchGroup, "none", (a) => pick(a, {
          title: "Branch group: story scenes in one group are alternative branches of one chapter",
          items: [{ value: null, label: "None", icon: "∅" }, ...groups().map((g) => ({ value: g, label: g }))], current: s.branchGroup ?? null,
          custom: (t) => (ID.test(t) ? t : undefined), placeholder: "Pick, or type a new group, then Enter",
        }).then((v) => keep(s, "branchGroup", v))),
          s.branchGroup && groupSplit(s.branchGroup) ? [" ", h("span.warn", "Put this group's story scenes next to each other.")] : null),
        h("dt", "Endings"), h("dd", endingsField(s)),
        h("dt", "Start"), h("dd.toggles",
          toggle("Free move after the start", !!s.freeMoveAfterStart, (v) => set(s, "freeMoveAfterStart", v), "Off: the opening (or code) hands control to the player."),
          toggle("Transition bridge", !!s.transitionBridge, (v) => set(s, "transitionBridge", v), "Show the transition screen between the previous scene and this one.")),
        h("dt", "Code"), h("dd.toggles", codeToggle(s, () => { projectChanged(ctx); ctx.redraw(); }))));
  };

  root.append(
    sceneGrid(),
    h("div.row-actions", h("p.hint", "In story order: a new game starts at the first one. Names and opening banners are written in the language picked above."),
      h("button.btn.primary.small-btn", { type: "button", title: "Play the story in the browser from the first story scene", onclick: () => playStory(ctx) }, "▶ Play the story")),
    h("ol.timeline", scenes.map(card)),
    h("button.btn", { type: "button", onclick: () => addScene(scenes.length).catch(fail) }, "＋ Story scene"));
}

// ---- Characters ---------------------------------------------------------------------------------

// Who speaks how much, and where: lines, words (or characters) in the source language, conversations, story scenes.
function characterStats(ctx) {
  const p = ctx.data.project;
  const src = p.sourceLocale;
  const scenesOf = storyScenesOf(ctx.data);
  const order = new Map(p.storyScenes.map((s, i) => [s.id, i]));
  const stats = new Map(p.characters.map((c) => [c.id, { id: c.id, lines: 0, words: 0, convs: new Set(), scenes: new Set() }]));
  for (const entry of ctx.data.conversations) {
    const count = (holder) => {
      if (!holder?.speaker || holder.speaker === "Logic") return;
      if (!stats.has(holder.speaker)) stats.set(holder.speaker, { id: holder.speaker, lines: 0, words: 0, convs: new Set(), scenes: new Set(), unknown: true });
      const s = stats.get(holder.speaker);
      s.lines++;
      s.words += wordCount(holder.text?.[src], src);
      s.convs.add(entry.data.name);
      for (const sc of scenesOf.get(entry.data.name) ?? []) s.scenes.add(sc);
    };
    walk(entry.data.body, (n) => { count(n); count(n.header); });
  }
  const rows = [...stats.values()].sort((a, b) => b.lines - a.lines || a.id.localeCompare(b.id));
  const total = rows.reduce((t, s) => t + s.lines, 0) || 1;
  const unit = CJK.test(src) ? "Characters" : "Words";
  const sceneList = (s) => [...s.scenes].sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9));
  const silent = rows.filter((s) => !s.lines).length;
  return h("details.card.char-stats",
    h("summary", h("b", "Who speaks"), h("span.dim", ` · ${rows.filter((s) => s.lines).length} speak${silent ? `, ${silent} never do` : ""}`)),
    h("div.table-wrap", h("table.table",
      h("thead", h("tr", h("th", "Character"), h("th.num", "Lines"), h("th.num", unit), h("th.num", "Conversations"), h("th", "Story scenes (first → last)"))),
      h("tbody", rows.map((s) => {
        const scenes = sceneList(s);
        const name = ctx.data.text(s.id, ctx.locale) ?? s.id;
        return h(`tr${s.lines ? "" : ".dim"}`,
          h("td", s.lines ? h("a", { href: `${ctx.base}/characters/${encodeURIComponent(s.id)}`, title: "Read all their lines" }, name) : name, name !== s.id ? h("span.dim", ` ${s.id}`) : null, s.unknown ? h("span.warn", " not a character") : null, !s.lines ? h("span.warn", " never speaks") : null),
          h("td.num", h("span.share", { style: { "--w": `${(s.lines / total) * 100}%` } }), s.lines.toLocaleString()),
          h("td.num", s.words.toLocaleString()),
          h("td.num", { title: [...s.convs].join(", ") }, s.convs.size),
          h("td", { title: scenes.join(", ") }, scenes.length ? (scenes.length > 2 ? `${scenes[0]} → ${scenes.at(-1)} (${scenes.length})` : scenes.join(", ")) : h("span.dim", "—")));
      })))));
}

function characters(root, ctx) {
  if (ctx.item) return characterLines(root, ctx, ctx.item);
  const u = usage(ctx);
  const p = ctx.data.project;
  const changed = () => {
    projectChanged(ctx);
    ctx.redraw();
  };

  const topdown = isTopdown(p);
  const openLook = (c) => lookDialog(ctx, c, () => projectChanged(ctx)).then(ctx.redraw);
  const newCharacter = (id, portrait) => {
    if (!ctx.data.uiText.strings[id]?.[p.sourceLocale]) setText(ctx, id, p.sourceLocale, id);
    return { id, hasPortrait: portrait, defaultExpression: "Normal", hasChatIcon: false, expressions: [{ id: "Normal", disableBlinking: false, disableMouthAnimation: false }] };
  };

  async function addCharacter() {
    const id = await ask({ title: "New character", label: "Id (letters and digits; written in every line they say)", hint: "Its name in each language is set on its card.", validate: validId(p.characters.map((c) => c.id), "a character") });
    if (!id) return;
    p.characters.push(newCharacter(id, true));
    changed();
  }

  async function addExpression(c) {
    const id = await ask({ title: `New expression for ${c.id}`, label: "Name, e.g. Smile", validate: validId(c.expressions.map((e) => e.id), "an expression") });
    if (!id) return;
    c.expressions.push({ id, disableBlinking: false, disableMouthAnimation: false });
    changed();
  }

  const expressionMenu = (c, e, anchor) => menu(anchor, [
    e.id !== c.defaultExpression ? { icon: "★", label: "Make it the default", run: () => { c.defaultExpression = e.id; changed(); } } : null,
    { icon: e.disableBlinking ? "☐" : "☑", label: "Blinks", hint: "Off for eyes drawn into the portrait", run: () => { e.disableBlinking = !e.disableBlinking; changed(); } },
    { icon: e.disableMouthAnimation ? "☐" : "☑", label: "Mouth moves while talking", hint: "Off for a mouth drawn into the portrait", run: () => { e.disableMouthAnimation = !e.disableMouthAnimation; changed(); } },
    { icon: "🗑", label: "Remove", danger: true, disabled: e.id === c.defaultExpression, run: async () => {
      const uses = portraitUses(ctx.data, c.id, e.id);
      if (uses.size && !(await confirm("Remove expression", `${c.id}.${e.id} is used in ${[...uses].join(", ")}. Those lines will show an error until changed. Remove it?`, "Remove", true))) return;
      c.expressions.splice(c.expressions.indexOf(e), 1);
      changed();
    } },
  ], `${c.id}.${e.id}`).catch(fail);

  root.append(
    characterStats(ctx),
    h("p.hint", "Names are written in the language picked above. Click a portrait to set its pictures and watch it blink and talk."),
    ...[topdown ? bringInCard(ctx, changed, (id) => newCharacter(id, false)) : null].filter(Boolean),
    h("div.grid", p.characters.map((c) => h("div.card.character",
      (() => {
        const e = c.expressions.find((x) => x.id === c.defaultExpression) ?? c.expressions[0];
        const open = () => portraitDialog(ctx, c, () => projectChanged(ctx)).then(ctx.redraw);
        if (c.hasPortrait && e?.portrait) return h("button.portrait-btn", { type: "button", title: "Pictures", onclick: open }, portraitPreview(ctx, layersOf(c, e), { size: "thumb" }));
        if (topdown && !c.hasPortrait && hasPictures(c.topdown)) return h("button.portrait-btn", { type: "button", title: "Topdown look", onclick: () => openLook(c) }, lookThumb(ctx, c));
        return h("button.avatar.big.avatar-btn", { type: "button", title: c.hasPortrait || c.hasChatIcon ? "Pictures" : "", style: { "--h": hue(c.id) }, onclick: () => (c.hasPortrait || c.hasChatIcon ? open() : null) }, c.id.slice(0, 1).toUpperCase());
      })(),
      h("div.grow",
        h("div.card-head", textField(ctx, c.id, { placeholder: "Name" }), h("span.dim", c.id), h("span.spacer"),
          h("button.mini", { type: "button", title: "More", onclick: (e) => menu(e.currentTarget, [
            c.hasPortrait || c.hasChatIcon ? { icon: "🖼", label: "Pictures…", run: () => portraitDialog(ctx, c, () => projectChanged(ctx)).then(ctx.redraw) } : null,
            topdown ? { icon: "🚶", label: "Topdown look…", run: () => openLook(c) } : null,
            { icon: "🗑", label: "Delete character", danger: true, run: async () => {
              const lines = u.speakers.get(c.id);
              if (lines?.size) return toast(`${c.id} speaks in ${lines.size} conversation(s); change those lines first.`, "bad");
              if (!(await confirm("Delete character", `Delete ${c.id}?`, "Delete", true))) return;
              p.characters.splice(p.characters.indexOf(c), 1);
              changed();
            } },
          ]).catch(fail) }, "⋯")),
        h("p.muted", used(u.speakers.get(c.id)), u.speakers.get(c.id)?.size ? [" · ", h("a", { href: `${ctx.base}/characters/${encodeURIComponent(c.id)}` }, "Read their lines")] : null),
        h("div.toggles",
          toggle("Portrait", c.hasPortrait, (v) => { c.hasPortrait = v; changed(); }, "Off for a speaker shown only by name"),
          toggle("Chat icon", c.hasChatIcon, (v) => { c.hasChatIcon = v; changed(); }, "An icon in phone conversations"),
          codeToggle(c, changed)),
        topdown ? h("button.look-open", { type: "button", onclick: () => openLook(c) },
          hasPictures(c.topdown) && c.hasPortrait ? lookThumb(ctx, c) : null, hasPictures(c.topdown) ? "Topdown look" : "＋ Topdown look") : null,
        c.hasPortrait ? h("div.chips",
          c.expressions.map((e) => h("button.chip.expr", {
            type: "button", title: [e.id === c.defaultExpression ? "Default" : "", e.disableBlinking ? "doesn't blink" : "", e.disableMouthAnimation ? "mouth still" : ""].filter(Boolean).join(", "),
            onclick: (ev) => expressionMenu(c, e, ev.currentTarget),
          }, "🙂 ", e.id, e.id === c.defaultExpression ? " ★" : "")),
          h("button.chip.add", { type: "button", title: "Add an expression", onclick: () => addExpression(c).catch(fail) }, "＋")) : null)))),
    h("button.btn", { type: "button", onclick: () => addCharacter().catch(fail) }, "＋ Character"));
}

// ---- Locations (read-only until phase 5) ------------------------------------------------------

// ---- Items & mini games --------------------------------------------------------------------------

function items(root, ctx) {
  const p = ctx.data.project;
  const u = usage(ctx);

  async function addItem() {
    const id = await ask({ title: "New item", label: "Id (letters and digits; picking it up sets the flag <Id>_Got)", validate: validId(p.items.map((i) => i.id), "an item") });
    if (!id) return;
    p.items.push({ id });
    setText(ctx, id, p.sourceLocale, id);
    setText(ctx, id + "_desc", p.sourceLocale, "");
    projectChanged(ctx);
    ctx.redraw();
  }

  root.append(
    h("p.hint", "Name and description in the language picked above. Click the square to set the icon."),
    h("div.grid", p.items.map((i) => h("div.card.item",
      h("div.card-head", imageSlot(ctx, { path: i.icon, folder: "media/item-icons", size: "small", onChange: (v) => { if (v) i.icon = v; else delete i.icon; projectChanged(ctx); ctx.redraw(); } }),
        textField(ctx, i.id, { placeholder: "Name" }), h("span.dim", i.id), h("span.spacer"),
        h("button.mini", { type: "button", title: "More", onclick: (e) => menu(e.currentTarget, [
          { icon: "🗑", label: "Delete item", danger: true, run: async () => {
            const uses = usesOf(u, i.id + "_Got");
            const givers = (p.stages ?? []).flatMap((s) => (s.objects ?? []).filter((o) => o.pickUp?.item === i.id).map((o) => `${o.id} in ${s.id}`));
            if (givers.length) return toast(`${givers.join(", ")} still gives ${i.id}. Change that on the Stages page first.`, "bad", 6000);
            if (!(await confirm("Delete item", uses.size ? `${i.id}_Got is used in ${[...uses].join(", ")}. Delete ${i.id} anyway?` : `Delete ${i.id}?`, "Delete", true))) return;
            p.items.splice(p.items.indexOf(i), 1);
            projectChanged(ctx);
            ctx.redraw();
          } },
        ]).catch(fail) }, "⋯")),
      textField(ctx, i.id + "_desc", { multiline: true, placeholder: "Description" })))),
    h("button.btn", { type: "button", onclick: () => addItem().catch(fail) }, "＋ Item"),
  );
}

// ---- Flags & states ---------------------------------------------------------------------------------

const LIFETIMES = [
  ["", "play-through", "Until a new game"],
  ["Temp_", "story scene", "Until the story scene ends"],
  ["Route_", "route", "Until the route ends"],
  ["Persistent_", "all play-throughs", "Kept across new games"],
];
const prefixOf = (name) => LIFETIMES.find(([pre]) => pre && name.startsWith(pre))?.[0] ?? "";

function flags(root, ctx) {
  const u = usage(ctx);
  const p = ctx.data.project;
  const allNames = () => [...p.flags.map((f) => f.name), ...p.states.map((s) => s.category)];
  const flagOk = (current) => (v) => (!FLAG.test(v) ? "Letters, digits and _, starting with a letter." : v === current ? "" : unique(allNames(), v, "a flag or state"));

  const changed = () => {
    projectChanged(ctx);
    ctx.redraw();
  };

  function renameEverywhere(map, what) {
    const { conversations, rules } = renameNames(ctx.data, ctx.session, map);
    if (conversations || rules) toast(`${what}: updated ${conversations} conversation(s)${rules ? ` and ${rules} arrival rule(s)` : ""}.`);
  }

  async function renameFlag(f, name) {
    if (name === undefined) {
      name = await ask({ title: "Rename flag", label: "Name (every conversation that uses it is updated)", value: f.name, validate: flagOk(f.name) });
      if (!name || name === f.name) return;
    } else if (flagOk(f.name)(name)) {
      toast(flagOk(f.name)(name), "bad");
      return ctx.redraw();
    }
    const old = f.name;
    f.name = name;
    renameEverywhere((v) => (v === old ? name : null), `${old} → ${name}`);
    changed();
  }

  async function addFlag() {
    const name = await ask({ title: "New flag", label: "Name", hint: "Start it with Temp_ (story scene), Route_ (route) or Persistent_ (all play-throughs) to set how long it lasts; no prefix lasts the play-through.", validate: flagOk(null) });
    if (!name) return;
    p.flags.push({ name, note: "", builtInCode: false });
    changed();
  }

  async function addState() {
    const category = await ask({ title: "New state", label: "Category, e.g. FindSister", hint: "A state has one value at a time, written Category.Value.", validate: (v) => (!ID.test(v) ? "Letters and digits only, starting with a letter." : unique(allNames(), v, "a flag or state")) });
    if (!category) return;
    p.states.push({ category, values: [], note: "" });
    changed();
  }

  const valueOk = (s, current) => (v) => (!FLAG.test(v) ? "Letters, digits and _, starting with a letter." : v === current ? "" : unique(s.values, v, "a value"));

  const valueMenu = (s, v, anchor) => menu(anchor, [
    { icon: "✎", label: "Rename", run: async () => {
      const name = await ask({ title: `Rename ${s.category}.${v}`, label: "Value (every conversation that uses it is updated)", value: v, validate: valueOk(s, v) });
      if (!name || name === v) return;
      s.values[s.values.indexOf(v)] = name;
      renameEverywhere((x) => (x === `${s.category}.${v}` ? `${s.category}.${name}` : null), `${s.category}.${v} → ${name}`);
      changed();
    } },
    { icon: "🗑", label: "Remove", danger: true, run: async () => {
      const uses = usesOf(u, `${s.category}.${v}`);
      if (uses.size && !(await confirm("Remove value", `${s.category}.${v} is used in ${[...uses].join(", ")}. Remove it anyway?`, "Remove", true))) return;
      s.values.splice(s.values.indexOf(v), 1);
      changed();
    } },
  ], `${s.category}.${v}`).catch(fail);

  const stateMenu = (s, anchor) => menu(anchor, [
    { icon: "✎", label: "Rename category", run: async () => {
      const name = await ask({ title: "Rename state", label: "Category (every conversation that uses it is updated)", value: s.category, validate: (v) => (!ID.test(v) ? "Letters and digits only." : v === s.category ? "" : unique(allNames(), v, "a flag or state")) });
      if (!name || name === s.category) return;
      const old = s.category;
      s.category = name;
      renameEverywhere((x) => (x.startsWith(old + ".") ? name + x.slice(old.length) : null), `${old} → ${name}`);
      changed();
    } },
    { icon: "🗑", label: "Delete state", danger: true, run: async () => {
      const uses = new Set(s.values.flatMap((v) => [...usesOf(u, `${s.category}.${v}`)]));
      if (!(await confirm("Delete state", uses.size ? `${s.category} is used in ${[...uses].join(", ")}. Delete it anyway?` : `Delete ${s.category}?`, "Delete", true))) return;
      p.states.splice(p.states.indexOf(s), 1);
      changed();
    } },
  ], s.category).catch(fail);

  root.append(
    h("div.section-head", h("h2", "Flags"), h("button.btn.small-btn", { type: "button", onclick: () => addFlag().catch(fail) }, "＋ Flag")),
    h("table.table.edit-table", h("thead", h("tr", h("th", "Flag"), h("th", "Lasts"), h("th", "Set"), h("th", "Checked"), h("th", "Note"), h("th", { title: "Used in code: Unity adds a name constant" }, "Code"), h("th", ""))),
      h("tbody", p.flags.map((f) => {
        const lifetime = h("select.input.small", {
          title: "How long it lasts (changes its name's prefix)",
          onchange: () => renameFlag(f, lifetime.value + f.name.slice(prefixOf(f.name).length)).catch(fail),
        }, LIFETIMES.map(([pre, label, hint]) => h("option", { value: pre, selected: pre === prefixOf(f.name), title: hint }, label)));
        return h("tr",
          h("td", h("button.link-btn", { type: "button", title: "Rename (updates every conversation)", onclick: () => renameFlag(f).catch(fail) }, h("code", f.name)), f.builtInCode ? h("span.badge", { title: "Its name is built in code" }, "code") : null),
          h("td", lifetime),
          h("td", used(u.flagsSet.get(f.name))),
          h("td", used(u.flagsRead.get(f.name))),
          h("td", plainField(f.note, (v) => { f.note = v; projectChanged(ctx); }, "what sets it, what it's for")),
          h("td", codeToggle(f, () => projectChanged(ctx), "")),
          h("td", h("button.mini", { type: "button", title: "Delete", onclick: async () => {
            const uses = usesOf(u, f.name);
            if (!(await confirm("Delete flag", uses.size ? `${f.name} is used in ${[...uses].join(", ")}. Those will show an error. Delete it anyway?` : `Delete ${f.name}?`, "Delete", true))) return;
            p.flags.splice(p.flags.indexOf(f), 1);
            changed();
          } }, "✕")));
      }))),
    h("div.section-head", h("h2", "States"), h("button.btn.small-btn", { type: "button", onclick: () => addState().catch(fail) }, "＋ State")),
    h("table.table.edit-table", h("thead", h("tr", h("th", "State"), h("th", "Values"), h("th", "Note"), h("th", { title: "Used in code: Unity adds name constants for it and its values" }, "Code"))),
      h("tbody", p.states.map((s) => h("tr",
        h("td", h("button.link-btn", { type: "button", title: "Rename or delete", onclick: (e) => stateMenu(s, e.currentTarget) }, h("code", s.category))),
        h("td", h("div.chips",
          s.values.map((v) => {
            const uses = usesOf(u, `${s.category}.${v}`);
            return h("button.chip", { type: "button", title: uses.size ? "Used in " + [...uses].join(", ") : "Unused", onclick: (e) => valueMenu(s, v, e.currentTarget) }, v, uses.size ? null : h("span.dim", " unused"));
          }),
          h("button.chip.add", { type: "button", title: "Add a value", onclick: async () => {
            const v = await ask({ title: `New value for ${s.category}`, label: "Value", validate: valueOk(s, null) });
            if (!v) return;
            s.values.push(v);
            changed();
          } }, "＋"))),
        h("td", plainField(s.note, (v) => { s.note = v; projectChanged(ctx); }, "what it tracks")),
        h("td", codeToggle(s, () => projectChanged(ctx), "")))))),
  );
}

// ---- Signals ----------------------------------------------------------------------------------------

const TOOL = "StoryWriter";

function signals(root, ctx) {
  const u = usage(ctx);
  const p = ctx.data.project;
  const changed = () => {
    projectChanged(ctx);
    ctx.redraw();
  };
  const taken = () => [...p.signals.map((s) => s.name), ...p.inlineCommands.map((s) => s.name)];

  // Where a signal's code goes: the script of the location (or topdown stage) it is used in, else the whole game's.
  const placeKey = isTopdown(p) ? "stage" : "location";
  const places = isTopdown(p) ? p.stages : isOther(p) ? [] : p.locations;
  const pickPlace = (anchor, title, current) => pick(anchor, {
    title, current, search: places.length > 8, placeholder: `Search ${placeKey}s…`,
    items: [
      { value: null, label: "Anywhere in the game", icon: "🌐", hint: "Code in StoryWriterSignalHandlers (on the level manager's object)" },
      ...places.map((x) => ({ value: x.id, label: x.id, icon: isTopdown(p) ? "🗺" : "📍", hint: x.name || undefined, group: `Only in one ${placeKey}: code in its own script` })),
    ],
  });
  const setPlace = (s, id) => {
    if (id) s[placeKey] = id;
    else delete s[placeKey];
  };

  async function addSignal(anchor) {
    const name = await ask({ title: "New signal", label: "Name, e.g. ShakeScreen", hint: "Unity adds a stub for its code. Until that is written it does nothing (and says so in Debug Mode).", ok: places.length ? "Next" : "OK", validate: validId(taken(), "a signal") });
    if (!name) return;
    const place = places.length ? await pickPlace(anchor, `Where will ${name} be used?`) : null;
    if (place === undefined) return;
    const signal = { name, description: "", args: [], source: TOOL };
    setPlace(signal, place);
    p.signals.push(signal);
    p.signals.sort((a, b) => a.name.localeCompare(b.name));
    changed();
  }

  async function addArg(s, anchor) {
    const kind = await pick(anchor, { title: "What kind of argument?", items: (isTopdown(p) ? TOPDOWN_ARG_KINDS : isOther(p) ? ARG_KINDS.filter(([k]) => k !== "Location" && k !== "StoryScene") : ARG_KINDS).map(([value, hint]) => ({ value, label: value, hint })), search: false });
    if (!kind) return;
    const name = await ask({ title: "Argument name", label: "Name, e.g. seconds", validate: (v) => (!v ? "Give it a name." : !ID.test(v) ? "Letters and digits only." : unique(s.args.map((a) => a.name), v, "an argument")) });
    if (!name) return;
    const arg = { name, kind, values: [] };
    if (kind === "Conversation") {
      const prefix = await ask({ title: "Conversation prefix", label: "Written before the argument (optional)", hint: "e.g. ChatMontage: then 3 means ChatMontage3. Leave empty for the full name." });
      if (prefix) arg.prefix = prefix;
    }
    s.args.push(arg);
    changed();
  }

  const argMenu = (s, a, anchor) => menu(anchor, [
    { icon: "←", label: "Move earlier", disabled: s.args[0] === a, run: () => { const i = s.args.indexOf(a); [s.args[i - 1], s.args[i]] = [s.args[i], s.args[i - 1]]; changed(); } },
    { icon: "🗑", label: "Remove", danger: true, run: () => { s.args.splice(s.args.indexOf(a), 1); changed(); } },
  ], `${a.name} (${a.kind})`).catch(fail);

  const mine = p.signals.filter((s) => s.source === TOOL);
  const theirs = [...ctx.data.signals.values()].filter((s) => s.source !== TOOL).sort((a, b) => a.name.localeCompare(b.name));

  root.append(
    h("div.section-head", h("h2", "Signals made here"), h("button.btn.small-btn", { type: "button", onclick: (e) => addSignal(e.currentTarget).catch(fail) }, "＋ Signal")),
    mine.length ? h("table.table.edit-table", h("thead", h("tr", h("th", "Signal"), places.length ? h("th", "Used in") : null, h("th", "Arguments"), h("th", "What it should do"), h("th", "Uses"), h("th", ""))),
      h("tbody", mine.map((s) => h("tr",
        h("td", h("code", s.name)),
        places.length ? h("td", { title: s[placeKey] ? `Its code goes in ${s[placeKey]}'s script; it does nothing while another ${placeKey} is shown.` : "Its code goes in StoryWriterSignalHandlers." },
          pickerButton(s[placeKey], "Anywhere", (a) => pickPlace(a, `Where is ${s.name} used?`, s[placeKey] ?? null).then((v) => {
            if (v === undefined || v === (s[placeKey] ?? null)) return;
            setPlace(s, v);
            changed();
          }).catch(fail))) : null,
        h("td", h("div.chips", s.args.map((a) => h("button.chip", { type: "button", onclick: (e) => argMenu(s, a, e.currentTarget) }, a.name, h("span.dim", " " + a.kind + (a.prefix ? ` ${a.prefix}…` : "")))),
          h("button.chip.add", { type: "button", title: "Add an argument", onclick: (e) => addArg(s, e.currentTarget).catch(fail) }, "＋"))),
        h("td", plainField(s.description, (v) => { s.description = v; projectChanged(ctx); }, "for whoever writes its code")),
        h("td", used(u.signals.get(s.name))),
        h("td", h("button.mini", { type: "button", title: "Delete", onclick: async () => {
          const uses = u.signals.get(s.name);
          if (!(await confirm("Delete signal", uses?.size ? `${s.name} is used in ${[...uses].join(", ")}. Delete it anyway? Its case stays in the game's code.` : `Delete ${s.name}? Its case stays in the game's code.`, "Delete", true))) return;
          p.signals.splice(p.signals.indexOf(s), 1);
          changed();
        } }, "✕")))))) : h("p.hint", `Signals you make here get a stub in the game's code, ${places.length ? `in the script of the ${placeKey} you use them in, or ` : ""}in StoryWriterSignalHandlers.`),
    h("h2", "Signals from the game's code"),
    h("table.table", h("thead", h("tr", h("th", "Signal"), h("th", "Arguments"), h("th", "What it does"), h("th", "Uses"))),
      h("tbody", theirs.map((s) => h("tr",
        h("td", h("code", s.name), h("div.dim.small", s.source)),
        h("td", h("div.chips", (s.args ?? []).map((a) => h("span.chip", { title: a.values?.length ? a.values.join(", ") : "" }, a.name, h("span.dim", " " + a.kind))))),
        h("td.muted", s.description ?? ""),
        h("td", used(u.signals.get(s.name))))))));
}

// ---- Sounds ----------------------------------------------------------------------------------------

function sounds(root, ctx) {
  const p = ctx.data.project;
  const add = async () => {
    const file = await chooseFile("audio/wav,audio/x-wav,audio/ogg,audio/mpeg,.wav,.ogg,.mp3");
    if (!file) return;
    const stem = file.name.replace(/\.[^.]+$/, "").replace(/[^\w\-.]+/g, "_");
    if (p.sounds.includes(stem)) throw new Error(`There is already a sound called ${stem}: rename the file first.`);
    const path = await uploadMedia(ctx.data, "media/sounds", file, stem + file.name.slice(file.name.lastIndexOf(".")));
    p.sounds.push(path.split("/").pop().replace(/\.[^.]+$/, ""));
    p.sounds.sort((a, b) => a.localeCompare(b));
    projectChanged(ctx);
    ctx.redraw();
  };
  root.append(
    h("div.section-head", h("p.hint", "Sounds for lines (♪) and signals. New ones go to Assets/Sounds/Story Writer in Unity."),
      h("button.btn.small-btn", { type: "button", onclick: () => add().catch(fail) }, "＋ Sound")),
    ...(p.media || ctx.data.sample ? [] : [h("p.hint", "Bring in Unity's sounds from the overview page to play them here.")]),
    h("div.sound-list", p.sounds.map((name) => h("div.sound-row", soundButton(ctx, name), h("code", name)))));
}

// ---- Cut-ins ------------------------------------------------------------------------------------------

// The pictures lines show ([$show:name], [$showi:name], [$showf:name] and Sprite arguments). Unity puts them in the
// Dialogue Sprite Resources; a new picture is imported under Assets/Story Writer Media/cut-ins.
function cutIns(root, ctx) {
  const p = ctx.data.project;
  p.sprites ??= [];
  const usesOf = (name) => {
    const re = new RegExp(`[:_|&]${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[\\]_|&",]|$)`);
    return ctx.data.conversations.filter((c) => re.test(JSON.stringify(c.data))).map((c) => c.data.name);
  };
  const add = async () => {
    const file = await chooseFile("image/png,image/jpeg");
    if (!file) return;
    if (!/^image\/(png|jpeg)$/.test(file.type)) throw new Error("Use a PNG or JPEG picture.");
    const name = file.name.replace(/\.[^.]+$/, "").replace(/[^\w\-.]+/g, "_");
    if (p.sprites.includes(name)) throw new Error(`There is already a cut-in called ${name}: replace its picture, or rename the file first.`);
    await adoptCutIns(ctx.data);
    p.cutIns[name] = await uploadMedia(ctx.data, "media/cut-ins", file);
    p.sprites.push(name);
    p.sprites.sort((a, b) => a.localeCompare(b));
    projectChanged(ctx);
    toast(`Added ${name}: use it as [$show:${name}]`);
    ctx.redraw();
  };
  const remove = async (name) => {
    const uses = usesOf(name);
    const where = uses.length ? ` It's used in ${uses.slice(0, 5).join(", ")}${uses.length > 5 ? ` and ${uses.length - 5} more` : ""}: those lines would show nothing.` : "";
    if (!(await confirm("Delete cut-in", `Delete ${name}?${where} Unity takes it out of the Dialogue Sprite Resources; the picture file stays.`, "Delete", true))) return;
    await adoptCutIns(ctx.data);
    p.sprites = p.sprites.filter((n) => n !== name);
    delete p.cutIns[name];
    projectChanged(ctx);
    ctx.redraw();
  };
  const grid = h("div.cut-in-grid");
  root.append(
    h("div.section-head", h("p.hint", "Pictures a line shows: [$show:name] (cut-in), [$showi:name] (icon), [$showf:name] (fullscreen). New ones go to Assets/Story Writer Media/cut-ins in Unity."),
      h("button.btn.small-btn", { type: "button", onclick: () => add().catch(fail) }, "＋ Cut-in")),
    ...(p.media || ctx.data.sample ? [] : [h("p.hint", "Bring in Unity's pictures from the overview page first: until then Unity keeps its own cut-ins.")]),
    p.sprites.length ? grid : h("p.muted", "No cut-ins yet."));
  for (const name of p.sprites) {
    const cell = h("div.cut-in-cell");
    grid.append(cell);
    cutInPath(ctx.data, name).catch(() => null).then((path) => cell.replaceChildren(
      imageSlot(ctx, { path, folder: "media/cut-ins", size: "cover", label: name, onChange: async (v) => {
        if (!v) return remove(name).catch(fail);
        await adoptCutIns(ctx.data);
        p.cutIns[name] = v;
        projectChanged(ctx);
        ctx.redraw();
      } }),
      h("button.btn.small-btn.danger", { type: "button", title: `Delete ${name}`, onclick: () => remove(name).catch(fail) }, "✕")));
  }
}

// ---- UI text ------------------------------------------------------------------------------------------

let textQuery = "";

// Adds the GP menu and panel texts the game doesn't have yet (a game made before the tool added them by itself).
function gpTextButton(ctx, draw) {
  const p = ctx.data.project;
  const missing = () => gpUiText(p.game, p.sourceLocale, p.locales.map((l) => l.code), ctx.data.uiText.strings);
  const count = Object.keys(missing().strings).length;
  if (!count) return null;
  return h("button.btn.small-btn", { type: "button", title: "Add the texts GP's menus and panels show (title, pause, options, confirm panels…), translated where GP has them", onclick: async (e) => {
    const add = missing();
    const keys = Object.keys(add.strings);
    if (!keys.length) return;
    if (!(await confirm("GP's UI text", `Add ${keys.length} text(s) GP's menus and panels use? Texts the game already has stay as they are.`, "Add"))) return;
    const from = (ctx.data.uiText.translatedFrom ??= {});
    for (const key of keys) {
      ctx.data.uiText.strings[key] = add.strings[key];
      if (add.translatedFrom[key]) from[key] = add.translatedFrom[key];
      ctx.session.uiTextChanged(key);
    }
    e.target.closest("button")?.remove();
    toast(`Added ${keys.length} text(s)`);
    draw();
  } }, `＋ GP's texts (${count})`);
}

const TEXT_SORT = "gpsw:ui-text-sort";
const TEXT_KEY = /^[A-Za-z0-9_.-]+$/;

// A free key for a text below this one: story_scene3 → story_scene4 (or the next one free), btn_cancel → btn_
function nextTextKey(strings, key) {
  const [, stem, n] = /^(.*?)(\d+)$/.exec(key) ?? [];
  if (n == null) return key.slice(0, key.lastIndexOf("_") + 1);
  let i = +n + 1;
  while (strings[stem + i]) i++;
  return stem + i;
}

function uiText(root, ctx) {
  const p = ctx.data.project;
  const all = () => ctx.data.uiText.strings;     // a save that merges another device's copy replaces it
  const search = h("input.input.search", { type: "search" });
  search.value = textQuery;
  const body = h("tbody");
  const LIMIT = 500;
  const sort = h("select.input.text-sort", { title: "By name: A to Z. Your own order is kept, and moving a text goes back to it.", "aria-label": "Order of the texts", onchange: () => { localStorage.setItem(TEXT_SORT, sort.value); draw(); } },
    h("option", { value: "own" }, "My order"), h("option", { value: "name" }, "By name (A–Z)"));
  sort.value = localStorage.getItem(TEXT_SORT) === "name" ? "name" : "own";
  const adopt = h("button.btn.small-btn", { type: "button", title: "Put My order in A to Z order too (off when it already is)", onclick: async () => {
    if (!(await confirm("Sort my order", "Put your own order in A to Z order too? The order you made by hand is lost.", "Sort"))) return;
    delete ctx.data.uiText.order;     // no order made: by name
    ctx.session.uiTextOrderChanged();
    sort.value = "own";
    localStorage.setItem(TEXT_SORT, "own");
    draw();
    toast("My order is now A to Z");
  } }, "Use as my order");
  let shown = [];
  let found = [];     // every text the search finds
  const drafts = () => found.flatMap((key) => p.locales.filter((l) => isDraft(ctx, key, l.code)).map((l) => ({ key, loc: l.code })));
  const allRight = h("button.btn.small-btn", { type: "button", title: "Accept every draft of Claude's in the texts shown", onclick: async () => {
    const list = drafts();
    if (!(await confirm("All look right", `Mark ${list.length} draft(s) of Claude's as checked, in every language${search.value.trim() ? ", in the texts your search shows" : ""}?`, "Looks right"))) return;
    for (const { key, loc } of list) setText(ctx, key, loc, all()[key]?.[loc] ?? "");
    draw();
    toast(`${list.length} draft(s) marked as checked.`);
  } });
  const countDrafts = () => {
    const n = drafts().length;
    allRight.hidden = !n;
    allRight.textContent = `✓ All look right (${n})`;
  };

  // Moving a text or adding one below another is about the writer's own order: shows it.
  const showOwn = () => {
    if (sort.value === "own") return;
    sort.value = "own";
    localStorage.setItem(TEXT_SORT, "own");
    if (!adopt.disabled) toast("Back in My order, which isn't A to Z");
  };

  const rowOf = (key) => [...body.children].find((tr) => tr.dataset.key === key);

  const newText = async (below) => {
    const strings = all();
    const key = await ask({
      title: below ? `New UI text below ${below}` : "New UI text", label: "Key, e.g. menu_continue", value: below ? nextTextKey(strings, below) : "",
      validate: (v) => (!v ? "Give it a key." : !TEXT_KEY.test(v) ? "Letters, digits, _ . and - only." : all()[v] ? `${v} already exists.` : ""),
    });
    if (!key) return;
    all()[key] = {};
    ctx.session.uiTextChanged(key);
    if (below) {
      placeUiText(ctx.data.uiText, key, below);
      ctx.session.uiTextOrderChanged();
      showOwn();
      if (!key.toLowerCase().includes(search.value.trim().toLowerCase())) search.value = "";
    } else search.value = key;
    draw();
    const row = rowOf(key);
    row?.scrollIntoView({ block: "nearest" });
    row?.querySelector("textarea")?.focus({ preventScroll: true });
  };

  const move = (key, other, below) => {
    placeUiText(ctx.data.uiText, key, other, below);
    ctx.session.uiTextOrderChanged();
    showOwn();
    draw();
    const row = rowOf(key);
    row?.scrollIntoView({ block: "nearest" });
    row?.querySelector(".text-grip").focus({ preventScroll: true });
  };

  const gripMenu = (anchor, key) => {
    const i = shown.indexOf(key);
    menu(anchor, [
      { icon: "＋", label: "New text below", run: () => newText(key) },
      { icon: "↑", label: "Move up", disabled: i === 0, run: () => move(key, shown[i - 1], false) },
      { icon: "↓", label: "Move down", disabled: i === shown.length - 1, run: () => move(key, shown[i + 1], true) },
      { icon: "⤵", label: "Move below…", run: async () => {
        const other = await pick(anchor, { title: `Move ${key} below`, items: uiTextOrder(ctx.data.uiText).filter((k) => k !== key).map((k) => ({ value: k, label: k, hint: all()[k][ctx.locale] ?? "" })) });
        if (other) move(key, other, true);
      } },
    ], key);
  };

  const draw = () => {
    const strings = all();
    const own = sort.value === "own";
    adopt.hidden = own;
    adopt.disabled = uiTextOrder(ctx.data.uiText).join() === uiTextByName(ctx.data.uiText).join();
    const q = (textQuery = search.value.trim()).toLowerCase();
    search.placeholder = `Search ${Object.keys(strings).length} texts…`;
    const keys = (own ? uiTextOrder : uiTextByName)(ctx.data.uiText)
      .filter((key) => !q || key.toLowerCase().includes(q) || Object.values(strings[key]).some((v) => v?.toLowerCase().includes(q)));
    found = keys;
    countDrafts();
    shown = keys.slice(0, LIMIT);
    body.replaceChildren(...shown.map((key) => h("tr", { dataset: { key } },
      h("td.key",
        h("button.mini.text-grip", { type: "button", draggable: "true", title: "Drag to move it, click for more", "aria-label": `Move ${key}`, onclick: (e) => gripMenu(e.currentTarget, key) }, "⠿"),
        h("code", key),
        h("button.mini.row-del", { type: "button", title: "New text below this one", onclick: () => newText(key) }, "＋"),
        h("button.mini.row-del", { type: "button", title: "Delete this text", onclick: async () => {
          if (!(await confirm("Delete UI text", `Delete ${key} in every language? Anything in Unity that shows it will show nothing.`, "Delete", true))) return;
          delete all()[key];
          ctx.session.uiTextChanged(key);
          draw();
        } }, "✕")),
      p.locales.map((l) => {
        const el = h("textarea.input.cell", { rows: 1, spellcheck: false, onchange: () => {
          setText(ctx, key, l.code, el.value.trim());
          el.classList.toggle("missing", !el.value.trim());
          markDraft();
          countDrafts();
        } });
        const markDraft = () => {
          const draft = isDraft(ctx, key, l.code);
          el.classList.toggle("draft", draft);
          el.title = draft ? "Claude's draft, not checked yet" : "";
          right.hidden = !draft;
        };
        const right = h("button.link-btn.small.draft-right", { type: "button", "aria-label": `${key}, ${l.name}: looks right`, onclick: () => { setText(ctx, key, l.code, el.value.trim()); markDraft(); countDrafts(); el.focus(); } }, "✓ Looks right");
        markDraft();
        el.value = strings[key][l.code] ?? "";
        if (!el.value) el.classList.add("missing");
        return h("td", el, right);
      }))),
    ...(keys.length > LIMIT ? [h("tr", h("td.dim", { colSpan: p.locales.length + 1 }, `${keys.length - LIMIT} more: search to find them.`))] : []));
  };

  search.addEventListener("input", draw);
  textDrag(body, move);
  draw();
  root.append(
    h("div.section-head", search, sort, adopt, h("button.btn.small-btn", { type: "button", onclick: () => newText() }, "＋ Text"),
      p.locales.length > 1 ? h("button.btn.small-btn", { type: "button", title: "Translate the missing and changed texts shown with Claude", onclick: (e) => draftUiTexts(ctx, e.currentTarget, found).then((n) => { if (n) draw(); }).catch(fail) }, "✦ Draft with Claude") : null,
      allRight,
      gpTextButton(ctx, draw)),
    h("div.table-wrap", h("table.table.text-table", h("thead", h("tr", h("th", "Key"), p.locales.map((l) => h("th", l.name)))), body)));
}

// Dragging a row by its ⠿. move(key, other, below)
function textDrag(body, move) {
  let drag = null;     // the row
  let to = null;       // { row, below }
  const clear = () => {
    for (const tr of body.querySelectorAll(".drop-before, .drop-after")) tr.classList.remove("drop-before", "drop-after");
    to = null;
  };
  const end = () => {
    clear();
    drag?.classList.remove("dragged");
    drag = null;
  };
  body.addEventListener("dragstart", (e) => {
    const row = e.target.closest?.(".text-grip")?.closest("tr");
    if (!row) return;     // selected text in a cell
    drag = row;
    e.dataTransfer.clearData();
    e.dataTransfer.setData("application/x-gpsw-ui-text", row.dataset.key);     // not text, so a cell doesn't take it
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setDragImage(row.querySelector("code"), 0, 10);
    row.classList.add("dragged");
  });
  const over = (e) => {
    if (!drag) return;
    clear();
    const row = e.target.closest?.("tr[data-key]");
    if (!row) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const r = row.getBoundingClientRect();
    const below = e.clientY > r.top + r.height / 2;
    if (row === drag || (below ? row.nextElementSibling : row.previousElementSibling) === drag) return;     // where it is
    to = { row, below };
    row.classList.add(below ? "drop-after" : "drop-before");
  };
  body.addEventListener("dragover", over);
  body.addEventListener("dragenter", over);
  body.addEventListener("dragleave", (e) => { if (!body.contains(e.relatedTarget)) clear(); });
  body.addEventListener("drop", (e) => {
    if (!drag) return;
    e.preventDefault();
    const key = drag.dataset.key;
    const target = to;
    end();
    if (target) move(key, target.row.dataset.key, target.below);
  });
  body.addEventListener("dragend", end);
}
