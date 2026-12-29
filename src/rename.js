// Renaming a flag or a state everywhere it is written: the Flag fields of lines and options, the conditions of
// condition options, and the rules of locations, stages and the game's own lists. Uses of names, for the "used in" counts and delete checks.
import { walk } from "./lint.js";
import { stageConditions } from "./storyflow.js";
import { listConditions } from "./game-lists.js";

// map(token) returns the new name for a flag / "Category.Value", or null to leave it.
export function renameNames(data, session, map) {
  let conversations = 0;
  const one = (value) => (value ? map(value) ?? value : value);
  const condition = (when) => when?.split(/([|%])/).map((part) => {
    const trimmed = part.trim();
    if (!trimmed || trimmed === "|" || trimmed === "%" || trimmed === "else") return part;
    const not = trimmed.startsWith("!");
    const name = not ? trimmed.slice(1).trim() : trimmed;
    const next = map(name);
    return next ? part.replace(name, next) : part;
  }).join("");

  for (const entry of data.conversations) {
    let changed = false;
    const set = (holder, key, fn) => {
      const next = fn(holder[key]);
      if (next !== holder[key]) {
        holder[key] = next;
        changed = true;
      }
    };
    walk(entry.data.body, (node) => {
      set(node, "flag", one);
      for (const o of node.options ?? []) {
        set(o, "flag", one);
        if (node.kind === "condition") set(o, "when", condition);
      }
    });
    if (changed) {
      conversations++;
      session.changed(entry);
    }
  }

  let rules = 0;
  for (const location of data.project.locations ?? []) {
    for (const rule of location.arrivalRules ?? []) {
      for (const q of rule.when?.requirements ?? []) {
        if ((q.kind === "Flag" || q.kind === "State") && map(q.value)) {
          q.value = map(q.value);
          rules++;
        }
      }
    }
  }
  for (const { when } of [...stageConditions(data.project), ...listConditions(data.project)]) {
    for (const q of when.requirements ?? []) {
      if ((q.kind === "Flag" || q.kind === "State") && map(q.value)) {
        q.value = map(q.value);
        rules++;
      }
    }
  }
  return { conversations, rules };
}

// Conversations whose portrait cues name this expression ("Char.Expr"; a bare "Char" means the default one).
export function portraitUses(data, characterId, expression) {
  const found = new Set();
  const wanted = `${characterId}.${expression}`;
  for (const entry of data.conversations) {
    walk(entry.data.body, (node) => {
      if (node.portrait === wanted || node.header?.portrait === wanted) found.add(entry.data.name);
    });
  }
  return found;
}
