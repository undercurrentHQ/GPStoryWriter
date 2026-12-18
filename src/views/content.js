// The game's content pages: overview, story scenes, characters, locations, items, flags, signals, UI text.
// Read-only for now; each becomes an editor in a later phase.
import { h, hue } from "../dom.js";
import { describeCondition } from "../markup.js";
import { parseSignals } from "../project.js";
import { localePicker, SECTIONS } from "./project.js";

export function contentView(root, ctx) {
  const pages = { conversations: overview, story, characters, locations, items, flags, signals, text: uiText };
  const title = SECTIONS.find(([id]) => id === ctx.section)?.[1] ?? "Overview";
  root.append(h("div.page-head", h("h1", ctx.section === "conversations" ? ctx.data.project.game : title), localePicker(ctx)));
  (pages[ctx.section] ?? overview)(root, ctx);
}

// ---- Usage, gathered once per project ---------------------------------------------------------

function usage(ctx) {
  if (ctx.data.usage) return ctx.data.usage;
  const u = { lines: 0, speakers: new Map(), flagsSet: new Map(), flagsRead: new Map(), signals: new Map(), translated: new Map() };
  const bump = (map, key, where) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(where);
  };
  const conditionNames = (cond) => (cond ?? "").split(/[|%]/).map((p) => p.trim().replace(/^!/, "")).filter((p) => p && p !== "else" && p !== "Otherwise");
  const texts = (text) => {
    if (!text) return;
    u.lines++;
    for (const l of ctx.data.project.locales) if (text[l.code]) u.translated.set(l.code, (u.translated.get(l.code) ?? 0) + 1);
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
        if (n.kind === "choice") texts(o.text);
        walk(o.body, name);
      }
      for (const c of n.cases ?? []) walk(c.body, name);
    }
  };
  for (const c of ctx.data.conversations) walk(c.data.body, c.data.name);
  for (const loc of ctx.data.project.locations) {
    for (const r of loc.arrivalRules ?? []) for (const q of r.when?.requirements ?? []) if (q.kind === "Flag" || q.kind === "State") bump(u.flagsRead, q.value, "arrival at " + loc.id);
  }
  return (ctx.data.usage = u);
}

const convLink = (ctx, name) => {
  const c = ctx.data.byName.get(name);
  return c ? h("a", { href: `${ctx.base}/conversations/${encodeURIComponent(c.file.name)}` }, name) : h("span.bad", { title: "No conversation with this name" }, name);
};

const used = (set) => h("span.dim", { title: set ? [...set].join(", ") : "" }, set ? `used in ${set.size}` : "unused");

// ---- Pages ----------------------------------------------------------------------------------

function overview(root, ctx) {
  const u = usage(ctx);
  const p = ctx.data.project;
  root.append(
    h("div.stats",
      stat(ctx.data.conversations.length, "conversations"),
      stat(u.lines, "lines"),
      stat(p.characters.length, "characters"),
      stat(p.locations.length, "locations"),
      stat(p.storyScenes.length, "story scenes")),
    h("h2", "Translation"),
    h("div.progress-list", p.locales.map((l) => {
      const done = u.translated.get(l.code) ?? 0;
      const pct = u.lines ? Math.round((done / u.lines) * 100) : 0;
      return h("div.progress-row",
        h("span", l.name, l.code === p.sourceLocale ? h("span.dim", " source") : null),
        h("span.bar", h("span", { style: { width: pct + "%" } })),
        h("span.dim", `${done} / ${u.lines}`));
    })),
    h("p.hint", "Pick a conversation on the left to write in it, or make one with ＋ New."),
  );
}

const stat = (n, label) => h("div.stat", h("b", n), h("span.muted", label));

function story(root, ctx) {
  const p = ctx.data.project;
  root.append(h("ol.timeline", p.storyScenes.map((s) => h("li.card",
    p.demoEndsBefore === s.id ? h("div.demo-end", "— the long demo ends here —") : null,
    h("h3", s.nameKey ? ctx.data.text(s.nameKey.key, ctx.locale) ?? s.id : s.id, h("span.dim", "  " + s.id)),
    h("dl.facts",
      fact("First location", s.firstLocation),
      fact("Preface", s.preface && convLink(ctx, s.preface)),
      fact("Opening text", s.openingTextKey && (ctx.data.text(s.openingTextKey.key, ctx.locale) ?? s.openingTextKey.key)),
      fact("Opening", s.opening && convLink(ctx, s.opening)),
      fact("Opening mini game", s.openingMiniGame),
      fact("Free move after start", s.freeMoveAfterStart ? "yes" : "no"))))));
}

const fact = (label, value) => value ? [h("dt", label), h("dd", value)] : null;

function characters(root, ctx) {
  const u = usage(ctx);
  root.append(h("div.grid", ctx.data.project.characters.map((c) => h("div.card.character",
    h("span.avatar.big", { style: { "--h": hue(c.id) } }, c.id.slice(0, 1).toUpperCase()),
    h("div",
      h("h3", ctx.data.text(c.id, ctx.locale) ?? c.id, h("span.dim", "  " + c.id)),
      h("p.muted", c.hasPortrait ? "Has a portrait" : "No portrait", " · ", used(u.speakers.get(c.id))),
      h("div.chips", c.expressions.map((e) => h("span.chip", e.id === c.defaultExpression ? { title: "Default" } : {}, "🙂 ", e.id, e.id === c.defaultExpression ? " ★" : ""))))))));
}

function rule(ctx, r) {
  const req = r.when?.requirements ?? [];
  const when = req.length
    ? req.map((q) => `${q.not ? "not " : ""}${q.kind === "ConversationRead" ? "read " : q.kind === "StoryScene" ? "in " : q.kind === "Item" ? "has " : ""}${q.kind === "State" ? describeCondition(q.value) : q.value}`).join(r.when.match === "Any" ? " or " : " and ")
    : "always";
  return h("li", h("span.condition", when), " → ", convLink(ctx, r.conversation), r.once ? h("span.dim", " · once") : null, r.presentation ? h("span.dim", ` · ${r.presentation}`) : null);
}

function locations(root, ctx) {
  root.append(h("div.grid", ctx.data.project.locations.map((l) => {
    const n = l.neighbors ?? {};
    return h("div.card",
      h("h3", l.id),
      h("p.muted", [l.background && `🖼 ${l.background}`, l.ambience && `♪ ${l.ambience}`].filter(Boolean).join(" · ") || "—"),
      h("div.chips", [["←", n.left], ["→", n.right], ["↑", n.up], ["↓", n.down]].filter(([, v]) => v).map(([a, v]) => h("span.chip", a, " ", v))),
      l.arrivalRules?.length ? [h("div.side-head", "On arrival"), h("ul.rules", l.arrivalRules.map((r) => rule(ctx, r)))] : null);
  })));
}

function items(root, ctx) {
  const p = ctx.data.project;
  root.append(
    h("h2", "Items"),
    h("div.grid", p.items.map((i) => h("div.card", h("h3", ctx.data.text(i.id, ctx.locale) ?? i.id, h("span.dim", "  " + i.id)),
      h("p.muted", ctx.data.text(i.id + "_desc", ctx.locale) ?? "")))),
    h("h2", "Mini games"),
    h("div.grid", p.miniGames.map((m) => h("div.card", h("h3", m.id),
      h("dl.facts", fact("Start signal", m.startSignal), fact("Player control", m.playerControl), fact("Played at", m.playedAt)),
      m.followUps?.length ? h("ul.rules", m.followUps.map((f) => h("li", f.storyScene ? `in ${f.storyScene}: ` : "", f.conversation ? convLink(ctx, f.conversation) : "—", f.location ? ` → ${f.location}` : ""))) : null))),
  );
}

function lifetime(name) {
  if (name.startsWith("Temp_")) return "story scene";
  if (name.startsWith("Route_")) return "route";
  if (name.startsWith("Persistent_")) return "all play-throughs";
  return "play-through";
}

function flags(root, ctx) {
  const u = usage(ctx);
  const p = ctx.data.project;
  root.append(
    h("h2", "Flags"),
    h("table.table", h("thead", h("tr", h("th", "Flag"), h("th", "Lasts"), h("th", "Set"), h("th", "Checked"), h("th", "Note"))),
      h("tbody", p.flags.map((f) => h("tr",
        h("td", h("code", f.name), f.builtInCode ? h("span.badge", "code") : null),
        h("td.muted", lifetime(f.name)),
        h("td", used(u.flagsSet.get(f.name))),
        h("td", used(u.flagsRead.get(f.name))),
        h("td.muted", f.note ?? ""))))),
    h("h2", "States"),
    h("table.table", h("thead", h("tr", h("th", "State"), h("th", "Values"), h("th", "Note"))),
      h("tbody", p.states.map((s) => h("tr",
        h("td", h("code", s.category)),
        h("td", h("div.chips", s.values.map((v) => h("span.chip", v, " ", used(u.flagsSet.get(`${s.category}.${v}`)))))),
        h("td.muted", s.note ?? ""))))),
  );
}

function signals(root, ctx) {
  const u = usage(ctx);
  root.append(h("table.table", h("thead", h("tr", h("th", "Signal"), h("th", "Arguments"), h("th", "What it does"), h("th", "Uses"))),
    h("tbody", ctx.data.project.signals.map((s) => h("tr",
      h("td", h("code", s.name), h("div.dim.small", s.source)),
      h("td", h("div.chips", (s.args ?? []).map((a) => h("span.chip", { title: a.values?.length ? a.values.join(", ") : "" }, a.name, h("span.dim", " " + a.kind))))),
      h("td.muted", s.description ?? ""),
      h("td", used(u.signals.get(s.name))))))));
}

function uiText(root, ctx) {
  const p = ctx.data.project;
  const strings = Object.entries(ctx.data.uiText.strings ?? {});
  const search = h("input.input.search", { type: "search", placeholder: `Search ${strings.length} texts…` });
  const body = h("tbody");
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    body.replaceChildren(...strings
      .filter(([key, t]) => !q || key.toLowerCase().includes(q) || Object.values(t).some((v) => v.toLowerCase().includes(q)))
      .slice(0, 300)
      .map(([key, t]) => h("tr", h("td", h("code", key)), p.locales.map((l) => h(`td${t[l.code] ? "" : ".missing"}`, t[l.code] ?? "")))));
  };
  search.addEventListener("input", draw);
  draw();
  root.append(search, h("div.table-wrap", h("table.table", h("thead", h("tr", h("th", "Key"), p.locales.map((l) => h("th", l.name)))), body)));
}
