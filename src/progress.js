// Writing progress: how much source-language text the game gained each day, kept on this computer (localStorage,
// per game). A day starts from the previous day's total, so text written elsewhere in between counts on the next day
// it's opened here; the first day starts from the total at the first open (what was already there doesn't count).
import { wordCount } from "./views/content.js";

const key = (folderId) => "gpsw:words:" + folderId;
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function readProgress(folderId) {
  try { return JSON.parse(localStorage.getItem(key(folderId))) ?? { days: {} }; } catch { return { days: {} }; }
}
const save = (folderId, p) => localStorage.setItem(key(folderId), JSON.stringify(p));

// Source-language words (characters in Chinese / Japanese) in every line, choice and condition header.
export function totalWords(data) {
  const src = data.project.sourceLocale;
  let total = 0;
  const walk = (nodes) => {
    for (const n of nodes ?? []) {
      for (const holder of [n, n.header]) if (holder?.text) total += wordCount(holder.text[src], src);
      for (const o of n.options ?? []) {
        if (o.text) total += wordCount(o.text[src], src);
        walk(o.body);
      }
    }
  };
  for (const c of data.conversations) walk(c.data.body);
  return total;
}

export function recordProgress(folderId, data) {
  if (!folderId || data.sample) return;
  const p = readProgress(folderId);
  const total = totalWords(data);
  const today = dayKey();
  if (!p.days[today]) {
    const earlier = Object.keys(p.days).filter((d) => d < today).sort().at(-1);
    p.days[today] = { start: earlier ? p.days[earlier].end : total, end: total };
  } else p.days[today].end = total;
  // keep a year
  for (const d of Object.keys(p.days).sort().slice(0, -366)) delete p.days[d];
  save(folderId, p);
}

export function setGoal(folderId, goal) {
  const p = readProgress(folderId);
  if (goal > 0) p.goal = goal;
  else delete p.goal;
  save(folderId, p);
}

// { today, week, days: [{ day, gained }] (the last `n` days, oldest first), goal, streak }
export function progressSummary(folderId, n = 14) {
  const p = readProgress(folderId);
  const gained = (d) => (p.days[d] ? p.days[d].end - p.days[d].start : 0);
  const days = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push({ day: dayKey(d), date: d, gained: gained(dayKey(d)) });
  }
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const weekStart = dayKey(monday);
  const week = Object.keys(p.days).filter((d) => d >= weekStart).reduce((s, d) => s + gained(d), 0);
  // days in a row (up to yesterday, plus today once it has words) with something written
  let streak = 0;
  const d = new Date();
  if (gained(dayKey(d)) <= 0) d.setDate(d.getDate() - 1);
  while (gained(dayKey(d)) > 0) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return { today: gained(dayKey()), week, days, goal: p.goal ?? 0, streak, started: Object.keys(p.days).length > 0 };
}
