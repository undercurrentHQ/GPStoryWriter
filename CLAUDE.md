# GP Story Writer

Static web app (GitHub Pages, no build step, plain ES modules) for writing GP visual novel stories. The only user is the
owner. Data lives in Google Drive (one folder per game, format in `FORMAT.md`); Unity's GP VN `StoryWriter` sync reads it
(`Assets/Scripts/GP VN/Integrations/StoryWriter/` in the game project, e.g. `D:\Unity Projects\In Search of the Ice Pop`).

## Rules
- `FORMAT.md` is the contract with Unity. A change to the data shape changes both sides in the same piece of work:
  the C# model (`StoryProjectModel.cs`), converter and applier (topdown: `GP Topdown/Integrations/StoryWriter/`), and this app. Bump `format` for breaking changes.
- Keep unknown JSON keys when rewriting a file (the C# side does the same with `[JsonExtensionData]`).
- The tool is the only writer of the story. It assigns LineIds (`project.nextLineId`, per scene) and conversation ids;
  a LineId is never reused or changed (it is the translation key).
- Drive scope is `drive.file`: the app only sees files it created. Never ask for broader scopes.
- Saves check the file's Drive `version` first (`drive.updateFile(…, expectedVersion)`); never overwrite blindly.
- No secrets in this repo (it is public). The OAuth client id is not a secret.
- UI: dark stone theme, mirrors the cguanpeng.com admin hub (`h()` helper, toasts, modal). Every view must work on a
  phone (single column under 760 px) and with a keyboard.
- No frameworks or bundlers unless a phase really needs one; if so, load ES modules from a CDN with pinned versions.

## Editing
- `session.js` owns saving: a changed conversation is kept as a draft in IndexedDB at once and written to Drive ~1.5 s
  later with a version check (a conflict asks which version to keep; project.json conflicts merge the id counters).
- New LineIds and conversation ids come only from `session.newLineId` / `newConversationId` (never reused).
- `views/conversation.js` edits the tree in place; every structural change goes through `edit()` (undo + save + redraw).
  Text is a `richtext.js` field (atoms model; markup in, markup out). `lint.js` mirrors the Content Check's checks.
- Chips (signals, flag, sound) are dragged between lines, options and sections by `views/chip-drag.js`; a chip's menu moves it one
  row. A copied line (Ctrl+C with nothing selected, or its ⋯ menu) is on the clipboard as `application/x-gpsw-row` and as text.
- Groups nest: rows carry dotted branch paths (FORMAT.md, Rows); option values stay local and dot-free.

- The story in order (`src/outline.js`): `storyOutline(data)` puts every conversation into its story scenes (`storyScenesOf`: the
  data first, then Unity's play-through, then `conversation.storyScene` set by hand) and orders them: the opening, what each leads
  to, what a rule needs, then id; `storyScenes[].readingOrder` (by hand, the tool's only) goes first. Conversations that follow
  each other in one line (a run) stay together. Click-only descriptions are apart; ones in no story scene are `loose`.
  A conversation shared by story scenes leads on only by the branches that can play in each: what the choice before `GoStoryScene_`
  set is known there (`entryFacts` in storyflow.js).
- Pages (`views/scene.js`): `#/…/conversations/in-<StorySceneId>` or a conversation's file opens its whole story scene, a titled,
  folding section per conversation (a `conversationView` with `part`), saying between them what starts the next (`whyStarts`) and
  ending with the way on. "One section" / "☰ Whole scene" switches (localStorage `gpsw.page`). Games without story scenes show a
  line of conversations instead (`chainOf`). `views/story-bar.js` is the sticky bar of the whole story, filled to the spot being
  read; it sets `--head` / `--bar`, which everything sticky under it uses. `views/navigator.js` is the list on the left (Story / Groups).
- Changing sections (`chains.js`, `sections.js`): inside a line the order is never stored: `chainOf` reads it from the `Next_`
  signals and `applyOrder` rewrites them (moving, adding, splitting, deleting; what ends the line moves to its new last section).
  Moving a whole line only changes `readingOrder`, not the game. `views/list-drag.js` does these by dragging in the story list. Conversations stay separate because each start can be a save
  point. The last change can be undone while nothing it touched was edited since. `conversation.title` is for the writer only.
- The to-do list (Overview, `views/todo.js`) and the story scenes marked as done (Story scenes) are in `data.planning`
  (`planning.js`; `session.planningChanged()`), saved to `tool/planning.json`, which Unity never reads. Two devices' changes are merged.

## Topdown games
A project with `stages` (`isTopdown` in project.js) is a topdown game (GP Topdown): its story hangs on stages (views/stages.js)
instead of story scenes, locations and mini games, whose pages are hidden (`sectionsOf`). Things are known by their marker Ids.
Maps are changed here too (`stages[].map`, FORMAT.md): `views/map-editor.js` ("Edit the map" on the Stages page; an SVG in stage
units; every change goes through its `edit()` for undo) has walls, shapes, places, new things, characters' rounds, the ground's
picture (a new stage can start from one), camera and footsteps. `mapOf` (maps.js) and `placesOf` (markers.js) give the map as it is
*now*, Unity's report with the tool's changes since, so the page, the player and Try walking follow at once; `unityMapOf` /
`unityPlacesOf` are Unity's own. `src/stage-checks.js` fills the map from the start points and reports ways out of it, things out
of reach and start points in walls. Tilemaps, scattered nature, effects and code stay in Unity. A project with `type: "other"` (`isOther`) is any
other genre: no story scenes, places or map pages (`hasPage`). `#/p/sample-topdown` is a made-up one.
A game's own content (`src/game-lists.js`, `views/game-lists.js`; any genre): Unity describes its lists, choices and signals in unity-game.json
(FORMAT.md), the page is built from that, the entries are in `project.gameLists`. Never put a game's name or content in this repo: what a game
needs is described by its own Unity code. Rules and conditions in entries are found by their shape (`listRules`, `listConditions`), so renames,
uses and chains follow them; a conversation shows whose it is (`entryOfConversation`) and that picture beside their lines.
unity-game.json is read in `loadProject`, since it decides which pages there are.
Stage directions are signals (`Emote_`, `Walk_`, `Act_`, `CamTo_`, `CamBack_`, `Follow_`, `StopFollow_`, `WaitDone`, `GoStage_`) that name markers, NPCs and emotes
(`src/markers.js`: from Unity's report, else the export); the picker and lint put the stages a conversation plays in first.
Unity's pictures of the maps (`src/maps.js`, unity-maps.json) are shown on the Stages page and in the player. A thing's item and
places by story: `pickUpOf` / `positionsOf` in markers.js (absent in project.json: Unity's own, from the report).
Characters' looks on the map (`src/looks.js`, `views/look-ui.js`): pictures for a shared animation set ("Person": Idle, Walk), from a
sheet, named files or single pictures, with a moving preview; hand-made ones come in from unity-looks.json (loaded by maps.js).
"Try walking…" there (`views/try-walking.js`) puts the character on a stage of the game with the player's own stage view.
A game's own actions (Wave, Sit: every action of a set but Idle and Walk; `ownActions` in looks.js) are made in the look editor,
shared by the set's characters and played by `Act_Who_Action` (`act` in stage-view.js; Unity: GP's `CharacterActionPlayer`).
Not there yet: sets of its own for bodies that don't walk like a person (they need animations made in Unity).
On a stage people walk as in the game: `src/ground.js` has the walls and the way around them (GP's StagePathfinder rules), Unity
sends the walls, trigger zones, footprint, reach and speed (FORMAT.md), and stage-view.js draws everyone every frame with their
look (`personOf`, `playerLook`). Names of usable things are in their own layer over all pictures; new things on the map go under it.
Playing (`playStage` in views/player.js, the map in views/stage-view.js): things, doors, areas, pick-ups, arrival rules and stage
directions; areas trigger when clicked, not when walked through. Story map for stages: views/stage-map.js.

## Phases (plan)
1. Import from Unity, browse read-only, Unity auto-sync (done).
2. Conversation editor (cards, pickers, action chips, save with history) (done).
3. Nested choices (Unity runtime + map view, condition builder) (done).
4. Content editors (characters with portrait layers, flags/states, items, sounds, signals with stub generation, story scenes).
   Part 1 done: characters, flags/states (rename updates every use), items, story scenes, signals, UI text.
   Part 2 done: pictures and sounds in media/ (portrait layers with blink/talk preview, item icons, covers, sounds page).
5. World editors (location map, room editor with hotspots and rules, mini games; Unity generates prefabs).
   Part 1 done: location map, rooms (background, ambience, move arrows, arrival rules), mini games (world.js).
   Part 2 done: room editor (room.js): hotspots drawn over the background, drag/resize, inspector; Unity applies them to the prefab.
6. Localization workspace (grid, outdated tracking, glossary, zh-Hans → zh-Hant, optional AI drafts, UI text).
   Part 1 done (translate.js): grid of lines and UI text per language (missing / source changed, "Still right"), markup check,
   glossary (project.json), zh-Hant filled from zh-Hans with a character map learned from the game's own pairs (no CDN code).
   UI text keeps `translatedFrom` per key in ui-text.json.
   Part 2 done (ai.js): drafts from Claude (claude-opus-5-5, fetch with the user's own key kept in localStorage, never in
   Drive or the repo), 25 rows a request with speaker, two lines before, glossary and per-language style notes; saved with
   a `draft:<hash>` stamp until accepted or edited.
   Also without a key, through Claude Code: the request (150 rows, any languages together) is copied, pasted into a chat and
   its JSON answer pasted back (`draftRequest` / `readAnswer`). Both are on the Translation and UI text pages (`draftJobs`).
7. Preview player, then a playable story in the browser.
   Part 1 done (views/player.js): ▶ Play on a conversation and "Play from here" on a line. Its fades copy the game's ScreenFader
   (they run beside the text, a new one stops the last, only Wait_ holds the text); it starts covered where the story is (places.js `black` / `white`). Typewriter with markup,
   portraits (blink/talk), choices, conditions, branchOn, flags/states, Sfx, Go_/GoBlack_/BlackOut_/BlackIn_/Next_ signals, cut-ins and fullscreen pictures, phone chats in a phone (GP's PhoneChatPanel: others type, the player's messages wait for a press, HidePhoneChat puts it away), fast-forward (F, as DialogueUI: ends at a choice and with the conversation)
   (goes on by itself to the Next_ conversation or the next story scene's opening while Link sections is on, else offers to), pretend state panel (kept while the page is open), language and room pickers.
   Part 2 done (same file, playStory): "▶ Play the story" on Story scenes (or a scene's ⋯ menu). Scene start as
   LevelManager (Temp_ flags cleared, first room (under black with startOnBlack), opening text, opening, opening mini game, free move),
   rooms with hotspots (visible/clickable/position rules, pick-ups, click rules/default, moves), arrows, arrival rules,
   Next_ chains, mini games finished with a button then their follow-up, NextStoryScene; "no control" offers a way on.
   Each conversation starts on no branch. Game-code signals and code on click are only logged.
11. Done 2026-12-19: translation CSV export/import (csv.js, translate.js), Unity's Smoke/Resume Test findings in the
   report (Overview, Story map, conversation), offline: games opened before open from IndexedDB without signing in
   (pictures too: media.js keeps the media list and every picture there, sounds once played)
   (views/project.js recentGames; `navigator` is shadowed there by the sidebar function: use window.navigator),
   "Install app" button (beforeinstallprompt), conversation groups renamed or deleted (empty only) from the sidebar ⋯.
12. Done 2026-12-19: spell check in each text's language (richField `lang`), Ctrl+Enter (same speaker) and Alt+S (speaker
   picker) while writing, writing progress on Overview (progress.js: daily source-word totals in localStorage per game,
   optional daily goal).
13. Done 2026-12-19: one character's lines (views/voice.js, #/p/<id>/characters/<characterId>): every line they say in
   story order, filter, optional line before, links to each line; linked from the character cards and Who speaks.
   Search's replace can be undone in one click (this session; texts edited again since are left).
10. Done 2026-12-19: Ctrl+K jump (jump.js), "Save a copy" zip (backup.js), style notes per language and glossary
   (lint.js styleProblems, level "style"), history shows what changed since a version (diff.js), text fit from Unity's
   measured boxes (fit.js), play-through coverage on the Story map (topdown).
9. Done 2026-12-19: languages reordered/removed on Overview, Search (and replace in the text, markup kept), Marks
   (bookmark Alt+M and notes, one page), Story map (map.js; topdown games only since 2026-12-26), character
   stats (Characters page), script export (export.js: printable page or Markdown), Unity's report (unity.js:
   unity-report.json, sync status on Overview and Unity-only Content Check issues on the lines).
8. Done 2026-12-19: ContentToolbox, DialogueSheetSync, the Google Sheets and NotionToGoogleSheets are retired; the tool is the
   only writer. Its "Used in code" / "Own script" ticks make Unity add name constants and location scripts; the Content
   Check's Open button links to `#/p/<folderId>/conversations/<file>/<lineId>`.

## Testing
Serve the folder (`npx http-server -p 8000 -c-1`) and open http://localhost:8000 (an allowed OAuth origin).
Never test writes against the real game folder: import a copy (a second import makes a second folder).
