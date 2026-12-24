// Story map: each story scene in story order with where its conversations start (preface, opening, arriving in a room,
// clicking a hotspot, after a mini game) and what each leads to (Next_ and other conversation signals, mini games,
// NextStoryScene), then the conversations no story scene reaches. Only what the data says: game code can start more.
import { h } from "../dom.js";
import { signalsIn, conversationArgs } from "../storyflow.js";
import { playStory } from "./player.js";
import { testStatus } from "../unity.js";
import { isTopdown } from "../project.js";
import { stageMap } from "./stage-map.js";

const sceneOfRule = (r) => (r.when?.requirements ?? []).find((q) => q.kind === "StoryScene" && !q.not)?.value ?? null;

// Where conversations start: [{ name, how, scene }] (scene null: any story scene).
function entryPoints(data) {
  const p = data.project;
  const out = [];
  const add = (name, how, scene) => name && data.byName.has(name) && out.push({ name, how, scene });
  for (const s of p.storyScenes) {
    add(s.preface, "preface", s.id);
    add(s.opening, "opening", s.id);
    const game = p.miniGames.find((g) => g.id === s.openingMiniGame);
    for (const f of game?.followUps ?? []) if (!f.storyScene || f.storyScene === s.id) add(f.conversation, `after the mini game ${game.id}`, s.id);
  }
  for (const l of p.locations) {
    for (const r of l.arrivalRules ?? []) add(r.conversation, `arriving at ${l.id}`, sceneOfRule(r));
    for (const hs of l.hotspots ?? []) {
      const label = hs.id.split("/").pop();
      for (const r of hs.rules ?? []) add(r.conversation, `clicking ${label} in ${l.id}`, sceneOfRule(r));
      add(hs.default, `clicking ${label} in ${l.id}`, null);
    }
  }
  return out;
}

// What a conversation leads to: { next: [{ name, signal }], games: [miniGame], nextScene: bool }.
function leadsTo(data, name) {
  const p = data.project;
  const conv = data.byName.get(name)?.data;
  const out = { next: [], games: [], nextScene: false };
  if (!conv) return out;
  for (const s of signalsIn(conv.body, data.signals)) {
    if (s.name === "NextStoryScene" || s.name === "GoStoryScene") out.nextScene = true;
    for (const n of conversationArgs(s, data)) if (!out.next.some((x) => x.name === n)) out.next.push({ name: n, signal: s.name });
    const game = p.miniGames.find((g) => g.startSignal === s.name);
    if (game && !out.games.includes(game)) out.games.push(game);
  }
  return out;
}

// Conversation links with what Unity's tests know of them, and the play-through's coverage card.
function linksOf(ctx) {
  const { data } = ctx;
  // Unity's automated play-through: where it really played each conversation
  const played = data.unity?.playthrough?.conversations ?? null;
  const tested = testStatus(data);
  const showPlayed = played && localStorage.getItem("gpsw:map-played") !== "off";
  const link = (name) => {
    const at = showPlayed ? played[name] : undefined;
    const title = !showPlayed ? undefined : at ? `The play-through played it in ${[at.storyScene, at.location].filter(Boolean).join(" at ") || "?"}${at.chained ? " (chained)" : at.freeMove ? " (free move)" : ""}` : "The play-through never played it";
    const t = tested.get(name);
    return h("span.map-conv-wrap", h(`a.map-conv${showPlayed ? (at ? ".played" : ".unplayed") : ""}`, { href: `${ctx.base}/conversations/${encodeURIComponent(data.byName.get(name).file.name)}`, title }, name),
      t ? h(`span.map-test.${t === "error" ? "bad" : "warn"}`, { title: t === "error" ? "Unity's Smoke or Resume Test failed here (see the conversation)" : "Unity's Smoke or Resume Test warned here" }, t === "error" ? " ✕ test failed" : " ⚠ test warning") : null);
  };

  const coverage = () => {
    if (!played) return data.unity?.unity ? h("p.hint.small", "When Unity has a play-through recording (StoryPlaythroughMap.json), its next sync shows here which conversations it reached.") : null;
    const names = data.conversations.map((c) => c.data.name);
    const never = names.filter((n) => !played[n]);
    const toggle = h("input", { type: "checkbox", checked: showPlayed, onchange: (e) => { localStorage.setItem("gpsw:map-played", e.target.checked ? "on" : "off"); ctx.redraw(); } });
    return h("section.card.map-coverage",
      h("div.card-head", h("b", "Unity's play-through"), h("span.dim", `recorded ${new Date(data.unity.playthrough.recordedAt).toLocaleString()}`), h("span.spacer"),
        h("label.check", toggle, " Show on the map")),
      h("p", `It played ${names.length - never.length} of ${names.length} conversations`, never.length ? "; these it never reached:" : ".",
        showPlayed ? h("span.dim.small", "  (✓ played · ○ never played)") : null),
      never.length ? h("details", h("summary", `${never.length} conversations`), h("div.map-loose", never.map(link))) : null,
      isTopdown(data.project) ? null : h("p.hint.small", "Click-only descriptions are often left out on purpose. Run the play-through again (Exhaust or Smart style) to reach more."));
  };
  return { link, coverage };
}

export function mapView(root, ctx) {
  const { data } = ctx;
  const p = data.project;
  const { link, coverage } = linksOf(ctx);
  if (isTopdown(p)) return stageMap(root, ctx, { link, coverage });
  const entries = entryPoints(data);
  const reached = new Set();

  // A conversation and everything it leads to in this story scene, once each.
  function chain(name, scene, seen) {
    reached.add(name);
    if (seen.has(name)) return h("li", link(name), h("span.dim", " (again, above)"));
    seen.add(name);
    const to = leadsTo(data, name);
    const kids = [];
    for (const n of to.next) kids.push(chain(n.name, scene, seen));
    for (const g of to.games) {
      const follow = (g.followUps ?? []).filter((f) => !f.storyScene || f.storyScene === scene).map((f) => f.conversation).filter((n) => data.byName.has(n));
      kids.push(h("li.map-game", h("span.map-tag", `🎮 ${g.id}`), follow.length ? h("ul", follow.map((n) => chain(n, scene, seen))) : h("span.dim", " (no follow-up conversation)")));
    }
    return h("li", link(name), to.nextScene ? h("span.map-tag.next", "⏭ next story scene") : null, kids.length ? h("ul", kids) : null);
  }

  root.append(h("p.hint", "Where each story scene's conversations start and what they lead to, as the story data says it. Game code can start others; the Content Check and Unity's play-through see those."));
  root.append(coverage() ?? "");

  p.storyScenes.forEach((s, i) => {
    const seen = new Set();
    const groups = new Map();
    for (const e of entries.filter((x) => x.scene === s.id)) {
      if (!groups.has(e.how)) groups.set(e.how, []);
      groups.get(e.how).push(e.name);
    }
    const items = [...groups].map(([how, names]) => h("div.map-start", h("div.map-how", how), h("ul.map-tree", names.map((n) => chain(n, s.id, seen)))));
    const leaves = [...seen].some((n) => leadsTo(data, n).nextScene);
    const last = i === p.storyScenes.length - 1;
    const name = s.nameKey?.key ? data.text(s.nameKey.key, ctx.locale) : null;
    root.append(h("section.card.map-scene",
      h("div.card-head", h("b", `${i + 1}. ${s.id}`), name ? h("span.dim", name) : null, h("span.spacer"),
        h("button.btn.small-btn", { type: "button", title: "Play the story from this scene", onclick: () => playStory(ctx, { scene: s.id }) }, "▶ Play")),
      items.length ? items : h("p.warn", "Nothing starts here: give it a preface or an opening."),
      !last && items.length && !leaves ? h("p.warn.small", "No conversation here says NextStoryScene (fine if game code moves the story on).") : null,
      s.id === p.demoEndsBefore ? h("p.dim.small", "The demo ends before this story scene.") : null));
  });

  // conversations started in any story scene (rules without a story scene requirement)
  const anyScene = entries.filter((e) => e.scene === null);
  if (anyScene.length) {
    const seen = new Set();
    const groups = new Map();
    for (const e of anyScene) (groups.get(e.how) ?? groups.set(e.how, []).get(e.how)).push(e.name);
    root.append(h("section.card.map-scene", h("div.card-head", h("b", "In any story scene")),
      h("p.hint.small", "Rooms' rules and clicks that don't depend on the story scene."),
      [...groups].map(([how, names]) => h("div.map-start", h("div.map-how", how), h("ul.map-tree", names.map((n) => chain(n, null, seen)))))));
  }

  // conversations the data never reaches
  const named = new Set();
  for (const entry of data.conversations) for (const s of signalsIn(entry.data.body, data.signals)) for (const n of conversationArgs(s, data)) named.add(n);
  const loose = data.conversations.filter((c) => !reached.has(c.data.name));
  if (loose.length) {
    const started = loose.filter((c) => named.has(c.data.name));
    const nothing = loose.filter((c) => !named.has(c.data.name));
    root.append(h("section.card.map-scene",
      h("div.card-head", h("b", "Not reached from a story scene"), h("span.dim", `${loose.length}`)),
      started.length ? [h("div.map-how", "Started by another conversation that isn't reached either"), h("div.map-loose", started.map((c) => link(c.data.name)))] : null,
      nothing.length ? [h("div.map-how", "Nothing in the story starts these (game code may)"), h("div.map-loose", nothing.map((c) => link(c.data.name)))] : null));
  }
}
