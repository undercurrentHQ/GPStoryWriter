// Lists of the game's own content that the tool knows nothing about (people who come by, shops, quests…). Unity says in
// unity-game.json which lists there are, the fields their entries have, what can be chosen in them and the signals of the
// game's own code; the entries are written here, in project.json's `gameLists`. FORMAT.md.
import * as drive from "./drive.js";
import { getCached, putCached } from "./store.js";

export const GAME_FILE = "unity-game.json";
const PAGE = "list-";

// ---- unity-game.json ------------------------------------------------------------------------

// Read before the first page is drawn, since it decides which pages there are. A broken file never stops a game opening.
export async function readGameFile(file, offline) {
  if (!file) return null;
  const cached = await getCached(file.id).catch(() => null);
  if (cached && (offline || cached.md5 === file.md5Checksum)) return cached.data;
  if (offline) return null;
  const game = await drive.readJson(file.id).catch(() => null);
  if (game) await putCached(file.id, { md5: file.md5Checksum, data: game }).catch(() => {});
  return game;
}

// Made once per game; Unity fills it in on its next sync, if the game has something to say.
export async function makeGameFile(data) {
  if (data.sample || data.offline || data.files.unityGame) return;
  data.files.unityGame = await drive.createFile(GAME_FILE, data.folder.id, "{}\n");
}

// Unity sent another one since. → null (no), or { pages: the pages on the left are other ones now }
export async function refreshGame(data) {
  if (data.sample || data.offline || !data.files.unityGame) return null;
  const meta = await drive.meta(data.files.unityGame.id);
  if (meta.md5Checksum === data.files.unityGame.md5Checksum) return null;
  const pages = () => JSON.stringify(gameSections(data));
  const before = pages();
  const game = await readGameFile(meta, false);
  if (!game) return null;
  data.files.unityGame = meta;
  data.unityGame = game;
  return { pages: pages() !== before };
}

// ---- The lists ------------------------------------------------------------------------------

export const isListPage = (section) => !!section?.startsWith(PAGE);
export const listPage = (key) => PAGE + key;

// The lists Unity described, and any the game has entries for that it hasn't described (yet): those are only named.
export function gameLists(data) {
  const lists = (data.unityGame?.lists ?? []).filter((l) => l.key);
  const known = new Set(lists.map((l) => l.key));
  const rest = Object.keys(data.project.gameLists ?? {}).filter((k) => !known.has(k)).map((key) => ({ key, name: words(key, true), fields: null }));
  return [...lists, ...rest];
}
export const gameSections = (data) => gameLists(data).map((l) => [listPage(l.key), l.name ?? words(l.key, true)]);
export const listOfPage = (data, section) => gameLists(data).find((l) => listPage(l.key) === section) ?? null;
export const entriesOf = (data, key) => data.project.gameLists?.[key] ?? [];
export const oneOf = (list) => list.one ?? "entry";

// "rightFloor" → "right floor"
export const words = (key, capital = false) => {
  const s = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return capital ? s[0].toUpperCase() + s.slice(1) : s;
};

// What can be chosen `from` a list (its entries) or from what Unity sent: [{ id, name, hint, picture }]. null: not known.
export function choicesOf(data, from) {
  const sent = data.unityGame?.choices?.[from];
  const mine = data.project.gameLists?.[from];
  const list = (data.unityGame?.lists ?? []).find((l) => l.key === from);
  if (!sent && !mine && !list) return null;
  const own = (mine ?? []).map((e) => ({ id: e.id, name: e.id, hint: list ? summaryOf(data, list, e) : "", picture: list ? pictureOf(data, list, e) : null }));
  const ids = new Set(own.map((c) => c.id));
  return [...own, ...(sent ?? []).filter((c) => !ids.has(String(c.id)))];
}
const choice = (data, from, id) => (id == null || id === "" ? null : choicesOf(data, from)?.find((c) => String(c.id) === String(id)) ?? null);

export const valueOf = (field, entry) => entry[field.key] ?? field.default ?? null;
export const isShown = (list, field, entry) => {
  if (!field.showIf) return true;
  const other = list.fields.find((f) => f.key === field.showIf.key);
  return (other ? valueOf(other, entry) : entry[field.showIf.key] ?? null) === field.showIf.is;
};

// The entry's picture: of the first choice that has one. A field may say where it comes from while nothing is chosen
// (emptyFrom: choices with the entries' own Ids).
export function pictureOf(data, list, entry) {
  for (const f of list.fields ?? []) {
    if (f.kind !== "Choice") continue;
    const v = valueOf(f, entry);
    const c = v == null || v === "" ? f.emptyFrom ? data.unityGame?.choices?.[f.emptyFrom]?.find((x) => x.id === entry.id) : null : f.from === list.key ? null : choice(data, f.from, v);
    if (c?.picture) return c.picture;
  }
  return null;
}

export function valueText(data, field, v) {
  if (v == null || v === "") return field.empty ?? "";
  if (field.kind === "Select") return field.options?.find((o) => o.id === v)?.name ?? String(v);
  if (field.kind === "Choice") return choice(data, field.from, v)?.name ?? String(v);
  if (field.kind === "Character") return data.text(v) ?? v;
  return String(v);
}
// The fields marked `summary`, in one line.
export const summaryOf = (data, list, entry) => (list.fields ?? []).filter((f) => f.summary && isShown(list, f, entry))
  .map((f) => { const t = f.kind === "Toggle" ? (valueOf(f, entry) ? f.label : "") : valueText(data, f, valueOf(f, entry)); return t && f.summary !== true ? f.summary.replace("{}", t) : t; })
  .filter(Boolean).join(" · ");

// ---- Rules and conditions in them (found by their shape, so they are followed even before Unity described the list) -----

const isRules = (v) => Array.isArray(v) && v.length > 0 && v.every((r) => r && typeof r === "object" && "conversation" in r);
const isWhen = (v) => !!v && typeof v === "object" && Array.isArray(v.requirements);

function* fieldsIn(project) {
  for (const [key, entries] of Object.entries(project.gameLists ?? {})) for (const entry of entries ?? []) for (const [field, value] of Object.entries(entry)) yield { key, entry, field, value };
}

// Every rule: [{ list: key, entry, field, rule }]
export function listRules(project) {
  const out = [];
  for (const { key, entry, field, value } of fieldsIn(project)) if (isRules(value)) for (const rule of value) out.push({ list: key, entry, field, rule });
  return out;
}

// Every condition: [{ when, where }]
export function listConditions(project) {
  const out = [];
  for (const { entry, field, value } of fieldsIn(project)) {
    if (isWhen(value)) out.push({ when: value, where: `${entry.id} (${words(field)})` });
    if (isRules(value)) for (const r of value) if (isWhen(r.when)) out.push({ when: r.when, where: `${entry.id} (${words(field)})` });
  }
  return out;
}

export const ruleHow = (r) => `${r.entry.id} (${words(r.field)})`;

// A conversation got another name: the lists start it, and ask whether it was read, by that. True when any did.
export function renamedInLists(project, old, name) {
  let any = false;
  for (const { rule } of listRules(project)) if (rule.conversation === old) { rule.conversation = name; any = true; }
  for (const { when } of listConditions(project)) for (const q of when.requirements) if (q.kind === "ConversationRead" && q.value === old) { q.value = name; any = true; }
  return any;
}

// Who a conversation belongs to: the entry whose rules start it, itself or through the conversations before it.
// before(name): the conversations that lead to it. → { list, entry, field, how, picture } or null.
export function entryOfConversation(data, name, before = () => []) {
  const starts = listRules(data.project);
  if (!starts.length) return null;
  const seen = new Set([name]), queue = [name];
  while (queue.length) {
    const at = queue.shift();
    const r = starts.find((s) => s.rule.conversation === at);
    if (r) {
      const list = gameLists(data).find((l) => l.key === r.list);
      const label = list.fields?.find((f) => f.key === r.field)?.label ?? words(r.field, true);
      return { list, entry: r.entry, field: r.field, how: `${r.entry.id}: ${label}`, picture: list.fields ? pictureOf(data, list, r.entry) : null };
    }
    for (const n of before(at)) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  }
  return null;
}

// The picture of someone who speaks: of the entry with that character, `first` (an entry) before others.
export function speakerPicture(data, speaker, first = null) {
  if (!speaker) return null;
  for (const list of gameLists(data)) {
    const field = list.fields?.find((f) => f.kind === "Character");
    if (!field) continue;
    const theirs = entriesOf(data, list.key).filter((e) => e[field.key] === speaker);
    for (const e of theirs.includes(first) ? [first, ...theirs] : theirs) {
      const p = pictureOf(data, list, e);
      if (p) return p;
    }
  }
  return null;
}

// Where an entry is named: conversations (their signals) and other entries' fields. each(fn): { get, set } of every place.
export function entryUses(data, key, id, { walk, parseSignals }) {
  const uses = [];
  for (const c of data.conversations) {
    walk(c.data.body, (n) => {
      for (const holder of [n, n.header].filter(Boolean)) {
        const signals = parseSignals(holder.signal, data.signals);
        signals.forEach((s) => s.spec?.args?.forEach((a, i) => {
          if (a.kind !== "Choice" || a.from !== key || s.args[i] !== id) return;
          uses.push({ where: c.data.name, entry: c, set: (v) => { s.args[i] = v; holder.signal = signals.map((x) => [x.name, ...x.args].join("_")).join("%"); } });
        }));
      }
    });
  }
  for (const list of data.unityGame?.lists ?? []) {
    for (const f of (list.fields ?? []).filter((x) => x.kind === "Choice" && x.from === key)) {
      for (const e of entriesOf(data, list.key)) if (e[f.key] === id) uses.push({ where: e.id, entry: null, set: (v) => { e[f.key] = v; } });
    }
  }
  return uses;
}

// ---- Checks -----------------------------------------------------------------------------------

// What is wrong with an entry: ["…"]. Unity's Content Check knows more (and has the last word).
export function entryProblems(data, list, entry) {
  const out = [];
  if (!list.fields) return out;
  const conversation = (r, label) => {
    if (!r.conversation) out.push(`${label}: a rule has no conversation.`);
    else if (!data.byName.has(r.conversation)) out.push(`${label}: there is no conversation called ${r.conversation}.`);
  };
  const extra = (f, r, label) => {
    const v = r[f.key];
    if (v == null) return;
    if (f.kind === "Choice" && choicesOf(data, f.from) && !choice(data, f.from, v)) out.push(`${label}: there is no ${f.what ?? words(f.key)} ${v}.`);
  };
  for (const f of list.fields) {
    if (!isShown(list, f, entry)) continue;
    const v = valueOf(f, entry);
    const empty = v == null || v === "";
    if (f.required && empty) { out.push(`${f.label}: nothing is chosen.`); continue; }
    if (f.kind === "Rules") for (const r of entry[f.key] ?? []) { conversation(r, f.label); for (const x of f.extra ?? []) extra(x, r, f.label); }
    else if (empty) continue;
    else if (f.kind === "Choice" && choicesOf(data, f.from) && !choice(data, f.from, v)) out.push(`${f.label}: there is no ${f.what ?? words(f.key)} ${v}.`);
    else if (f.kind === "Character" && !data.characters.has(v)) out.push(`${f.label}: there is no character called ${v}.`);
    if (f.differsFrom && !empty) {
      const other = list.fields.find((x) => x.key === f.differsFrom.key);
      if (other && isShown(list, other, entry) && valueOf(other, entry) === v) out.push(f.differsFrom.message);
    }
  }
  return out;
}
