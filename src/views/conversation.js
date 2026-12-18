// One conversation, drawn as cards: lines, actions, and choices / conditions as side-by-side branch columns.
import { h, hue, branchHue } from "../dom.js";
import { renderText, describeCondition } from "../markup.js";
import { parseSignals } from "../project.js";
import { localePicker } from "./project.js";

export function conversationView(root, ctx, fileName) {
  const entry = ctx.data.conversations.find((c) => c.file.name === fileName);
  if (!entry) {
    root.append(h("p.bad", "No such conversation."));
    return;
  }
  const c = entry.data;
  const scene = ctx.data.sceneNames.get(c.scene) ?? c.scene;

  root.append(
    h("div.page-head",
      h("div",
        h("h1", c.name),
        h("p.muted", `${scene} · conversation ${c.id}`,
          c.phone ? h("span.badge", "📱 phone chat") : null,
          c.startsMiniGame ? h("span.badge", "🎮 starts a mini game") : null)),
      localePicker(ctx)),
    h("div.script", nodes(c.body, ctx)),
  );
}

function nodes(list, ctx) {
  return (list ?? []).map((n) => node(n, ctx));
}

function node(n, ctx) {
  switch (n.kind) {
    case "line": return line(n, ctx);
    case "action": return action(n, ctx);
    case "choice": return group(n, ctx, true);
    case "condition": return group(n, ctx, false);
    case "branchOn": return branchOn(n, ctx);
    default: return h("div.card.bad", `Unknown node "${n.kind}"`);
  }
}

function localized(text, ctx) {
  const value = text?.[ctx.locale];
  if (value) return { value, missing: false };
  return { value: text?.[ctx.data.project.sourceLocale] ?? "", missing: ctx.locale !== ctx.data.project.sourceLocale };
}

function speakerName(id, ctx) {
  return ctx.data.text(id, ctx.locale) ?? id;
}

function avatar(id) {
  return h("span.avatar", { style: { "--h": hue(id) }, title: id }, (id || "?").slice(0, 1).toUpperCase());
}

function expression(n) {
  if (!n.portrait) return null;
  const shown = n.portrait.startsWith(n.speaker + ".") ? n.portrait.slice(n.speaker.length + 1) : n.portrait;
  return h("span.expr", { title: "Portrait" }, "🙂 ", shown);
}

function line(n, ctx) {
  const narration = !n.speaker;
  const text = n.variable != null
    ? h("span.variable", "⟨", n.variable, "⟩ (filled in by the game)")
    : (() => {
        const t = localized(n.text, ctx);
        return h("span", t.missing ? { class: "missing", title: "Not translated yet: showing the source text" } : {}, renderText(t.value));
      })();

  return h(`div.card.line${narration ? ".narration" : ""}`, { dataset: { line: n.lineId } },
    narration ? h("span.avatar.none", "—") : avatar(n.speaker),
    h("div.line-body",
      h("div.line-head",
        narration ? h("span.speaker.dim", "Narration") : h("span.speaker", speakerName(n.speaker, ctx)),
        expression(n),
        n.portraitMode ? h("span.mode", n.portraitMode) : null),
      h("div.line-text", text),
      chips(n, ctx)),
  );
}

function action(n, ctx) {
  return h("div.action", { dataset: { line: n.lineId } }, chips(n, ctx, true) ?? h("span.dim", "(empty action)"));
}

function chips(n, ctx, always = false) {
  const list = [];
  for (const s of parseSignals(n.signal, ctx.data.signals)) {
    list.push(h(`span.chip.signal${s.spec ? "" : ".unknown"}`, { title: s.spec?.description ?? "Not a declared signal" },
      "⚡ ", s.name, s.args.map((a, i) => h("span.arg", { title: s.spec?.args?.[i]?.name ?? "" }, a))));
  }
  if (n.flag) list.push(h("span.chip.flag", { title: "Sets this flag or state" }, "⚑ ", n.flag));
  if (n.sfx) list.push(h("span.chip.sfx", { title: "Plays a sound" }, "♪ ", n.sfx));
  if (n.portrait && n.kind === "action") list.push(h("span.chip", "🙂 ", n.portrait));
  if (!list.length) return always ? null : null;
  return h("div.chips", list);
}

const branchColor = (value) => ({ "--h": branchHue(value) });

function group(n, ctx, isChoice) {
  const header = n.header ?? {};
  const headLine = header.text
    ? line({ kind: "line", speaker: header.speaker ?? "", text: header.text, portrait: header.portrait, lineId: n.lineId }, ctx)
    : null;

  return h(`div.group.${isChoice ? "choice" : "condition"}`,
    headLine,
    h("div.group-head",
      h("span.group-icon", isChoice ? "⑂" : "?"),
      isChoice ? "The player chooses" : "The game checks",
      chips(header, ctx)),
    h("div.branches", (n.options ?? []).map((o) => h("div.branch", { style: branchColor(o.value) },
      h("div.branch-head",
        isChoice
          ? h("span.option", renderText(localized(o.text, ctx).value))
          : h("span.condition", { title: o.when }, describeCondition(o.when)),
        chips(o, ctx)),
      h("div.branch-body", o.body?.length ? nodes(o.body, ctx) : h("p.dim.empty", "Nothing more on this branch"))))),
    h("div.join", "↓ continues"),
  );
}

function branchOn(n, ctx) {
  return h("div.group.branch-on",
    h("div.group-head", h("span.group-icon", "↳"), "Depends on the branch chosen earlier"),
    h("div.branches", (n.cases ?? []).map((c) => h("div.branch", { style: branchColor(c.value) },
      h("div.branch-head", h("span.condition", `Branch ${c.value}`)),
      h("div.branch-body", nodes(c.body, ctx))))),
    h("div.join", "↓ continues"),
  );
}
