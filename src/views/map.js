// Story map of a topdown game: its stages and what they say (stage-map.js), with what Unity's play-through reached. A visual
// novel has none: its story scene pages show what starts each conversation and what it leads to.
import { h } from "../dom.js";
import { testStatus } from "../unity.js";
import { stageMap } from "./stage-map.js";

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
      never.length ? h("details", h("summary", `${never.length} conversations`), h("div.map-loose", never.map(link))) : null);
  };
  return { link, coverage };
}

export const mapView = (root, ctx) => stageMap(root, ctx, linksOf(ctx));
