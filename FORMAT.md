# Story project format (version 1)

The contract between GP Story Writer (this web app) and Unity (GP VN `StoryWriter` sync). Both sides read and write
exactly this. When it changes, bump `format` and teach both sides the upgrade.

## Folder

One Google Drive folder per game, created by the tool (so the tool's `drive.file` access covers every file in it) and
shared with the Unity project's service account as Editor.

The folder's Drive `appProperties`: `gpsw: "project"`, `type` (`vn`, `topdown` or `other`: the label in the list of games, kept in
step with project.json, which decides) and `archived: "1"` (listed under Archived; nothing else changes, Unity still
syncs). Removing a game moves the folder to Drive's trash.

```
<Game>/
  project.json                  content: locales, characters, flags, states, signals, story scenes, locations, items, mini games
  ui-text.json                  UI_Text strings, every locale
  unity-report.json             written by Unity (see Unity report); the tool only creates it
  unity-game.json               written by Unity (see unity-game.json); the tool only creates it
  tool/planning.json            the tool's only: to-dos and story scenes marked as done; Unity never reads this folder
  conversations/<scene>_<id>.json   one file per conversation (scene number, conversation id)
  media/                        pictures and sounds (see Media)
    portraits/<Character>/  chat-icons/  item-icons/  covers/  sounds/  cut-ins/
```

A local export from Unity (`Tools > GP Tools > Story Writer > Export Project`) has the same layout, in
`StoryWriterExport/` in the Unity project folder. The tool imports it once to create the Drive folder. A game started in
the tool ("Start a new game") begins with one conversation group, one story scene `Chapter1` starting in the room `Room1`
and opening with the conversation `Opening` (a topdown game: one stage `Stage1` with that conversation on arrival), and the signals of GP's own catalogs (`src/gp-commands.js`); Unity's `Set Up New Game` makes
what the sync needs in a fresh project. Conversation groups are added in the tool (New conversation → New group).

All files are UTF-8 JSON. Unknown keys must be kept by whoever rewrites a file (forward compatibility).

## project.json

```jsonc
{
  "format": 1,
  "game": "In Search of the Ice Pop",
  "sourceLocale": "zh-Hans",                 // the language the story is written in
  "locales": [ { "code": "zh-Hans", "name": "简体中文" }, ... ],   // options-list order; "＋ Language" adds one (Unity's
                                             // sync then adds its Locale and text tables and copies each Locale's
                                             // name and order from here; a language taken out of the list stays in
                                             // Unity, reported by the sync, and its translations stay in the files)
  "scenes": [ { "value": 1, "name": "Home" }, ... ],             // conversation groups; Unity keeps the names in the
                                             // Dialogue Resources. Saves record read lines as "<name>_<lineId>": keep
                                             // a group's name once saves exist
  "nextLineId": { "1": 412, ... },           // per scene: the next free LineId (the tool assigns ids)
  "nextConversationId": { "1": 20, ... },    // per scene: the next free conversation id

  "characters": [ {
      "id": "Coworker",
      "hasPortrait": true,
      "defaultExpression": "Normal",
      "hasChatIcon": false,
      "expressions": [ {
          "id": "Smile", "disableBlinking": false, "disableMouthAnimation": false,
          "portrait": "media/portraits/Coworker/Coworker_Smile.png",
          "eyesOpen": null, "eyesClosed": null,  // set: this expression's own eyes instead of the character's
          "mouth": null                          // not empty: its own talking frames
      } ],
      "eyesOpen": "media/...", "eyesClosed": "media/...", "mouth": [ "media/...", ... ],   // every expression's
      "chatIcon": "media/chat-icons/...",
      "topdown": {                               // topdown games: how it looks on the map. Absent: Unity's own, or nothing
          "set": "Person",                       // one of animationSets
          "library": "Assets/....spriteLib",     // brought in from Unity: this sprite library stays in use (absent: Unity makes one)
          "frames": { "Idle": { "Down": [ "media/topdown/Mom/idle_down_1.png" ], "Left": [...], "Right": [...], "Up": [...] },
                      "Walk": { "Down": [ "...", null, "...", "..." ], ... } },   // a picture per frame, null or absent: missing
          "sheet": { "width": 36, "height": 40, "cells": { "Walk/Down/0": [ col, row ], ... } }   // the tool's: the last sheet's layout
      }
  } ],                                       // display names: ui-text key = character id

  // topdown: animations characters share, in the four directions; written with the first look. "Person" is GP's own
  // (Animations/Topdown), which Unity knows by these names; only its walking speed can be changed. Every other action is
  // the game's own, played by the signal Act_Who_Action: "loop": true repeats, "stay": true keeps the last frame (both until
  // the next walk or action), neither: they stand normally again. A character without its pictures doesn't have it, and a
  // direction without any uses the first of Down, Left, Right, Up that has some.
  "animationSets": [ { "id": "Person", "actions": [ { "id": "Idle", "frames": 1, "speed": 7, "loop": true }, { "id": "Walk", "frames": 4, "speed": 7, "loop": true } ] } ],

  "flags":  [ { "name": "Temp_SawNote", "note": "", "builtInCode": false, "code": true } ],
  // "code": true on a flag, state, character, story scene, location or mini game ("Used in code"): Unity adds a name
  // constant for it to the game's [FlagNames] / [StateNames] / [IdNames] class (never removes one).
  "states": [ { "category": "FindSister", "values": ["Yes", "No"], "note": "" } ],

  "signals": [ {                             // declared signals (action chips)
      "name": "Go", "description": "...",
      "args": [ { "name": "location", "kind": "Location", "prefix": "", "allowList": false, "values": [] } ],
      // kind: Text, Number, WholeNumber, Conversation, Location, StoryScene, Stage, Sound, Sprite (a value names one of those; only a Sound's may contain "_");
      // Choice (with "from": one of the game's own lists or choices, unity-game.json; only in the signals Unity sends there);
      // topdown: StartPoint (of the stage before it), Marker (a place's id, or Player), Walker (one that walks), Emote,
      // Action (an own action in animationSets, or Idle: ends one)
      "location": "Hall",                    // optional, for one made in the tool: the location (topdown: "stage") whose own
                                             // script handles it; Unity puts the stub there (and makes the script when it
                                             // has none). Neither: anywhere, in the game's StoryWriterSignalHandlers
      "source": "LevelManagerCommands"       // catalog that declares it (GP's: CoreDialogueCommands, ScreenSignalCommands,
                                             // LevelManagerCommands (visual novels), TopdownCommands (topdown games)) ("MiniGame" for a mini game's start signal;
                                             // "StoryWriter" for one made in the tool: Unity generates its catalog
                                             // entry and a handler stub in the game's code)
  } ],
  "inlineCommands": [ ...same shape, one arg... ],

  "type": "other",                           // only in a game of any other genre (no story scenes, locations, mini games or stages:
                                             // the tool hides those pages and keeps what is here); absent: "stages" says topdown, else
                                             // a visual novel. Unity ignores it.
  "storyScenes": [ {                         // in story order
      "id": "Home1",
      "nameKey": { "table": "UI_Text", "key": "..." },
      "firstLocation": "Bedroom",
      "transitionBridge": false,
      "openingTextKey": { "table": "...", "key": "..." } | null,
      "opening": "ConversationName" | null,
      "startOnBlack": true,                     // the opening starts over black, until its BlackIn_ (absent: false)
      "freeMoveAfterStart": true,
      "readingOrder": [ "ConversationName" ],   // optional, tool only: the order its page shows them in, set by hand (one name per
                                                // line of linked conversations; others go where they fit)
      "openingMiniGame": "MiniGameId" | null,
      "coverArt": "spriteName" | null,         // export only: the cover sprite's name
      "cover": "media/covers/..." | null,       // chapter select picture
      "branchGroup": "Route" | null,            // scenes with the same group, next to each other in this list, are
                                                // alternative branches of one chapter (entered with GoStoryScene_<Id>)
      "endings": [ {                            // endings reached in this scene: cards in chapter select
          "id": "Ending1",                      // as the game's code passes to LevelManager.ReachEnding
          "nameKey": { "table": "UI_Text", "key": "ending_Ending1" },
          "coverArt": "spriteName" | null,      // export only
          "cover": "media/covers/..." | null    // the card's picture
      } ]
      // branchGroup / endings absent (a project from before them): Unity keeps the values set in its Inspector.
  } ],
  "demoEndsBefore": "StorySceneId" | null,

  "locations": [ {
      "id": "Bedroom", "is2D": true, "prefab": "Assets/.../Bedroom.prefab",
      "script": true,                          // "Own script": Unity creates <id>Location.cs and adds it to the prefab
      "background": "spriteName" | null,        // export only
      "picture": "media/backgrounds/..." | null, "ambience": "clipName" | null,
      "pictureToolOnly": true,                 // the picture is the tool's only: Unity's location gets no background
                                               // is2D: a 2D scene (made in Unity; a new one gets an empty 2D prefab;
                                               // Unity takes the kind only when it creates the location). Its picture
                                               // is the tool's only (behind lines, ▶ Play); Unity's sync ignores it
      "neighbors": { "left": "Hall", "right": null, "up": null, "down": null },
      "hotspots": [ {                      // the room's clickable things (absent: not brought in yet; 2D rooms: none)
          "id": "Desk",                    // its path in the prefab ("Panel/Desk"); new ones: a plain name
          "x": 60, "y": 90, "w": 54, "h": 88,  // canvas units from the background's top left (512 × 288)
          "locked": false,                 // rotated or scaled in Unity: placed there only
          "picture": "media/rooms/Bedroom/Desk.png", "invisible": false,   // invisible: a click area
          "hidden": false, "visibleWhen": <condition> | null,       // start state, or a rule
          "notClickable": false, "clickableWhen": <condition> | null,
          "rules": [ <rule> ], "default": "ConversationName",       // click: first rule met, else default
          "location": "Hall", "pickUp": { "item": "Tape", "amount": 1, "inventory": true, "tempFlag": false, "persistentFlag": false },
          "sound": "clipName", "tooltip": { "table": "UI_Text", "key": "..." },
          "positions": [ { "when": <condition>, "x": 70, "y": 90 } ],   // first met moves its top-left corner there
          "unity": [ "runs code when clicked", ... ]   // export only: what only Unity changes (kept as it is)
      } ],
      "arrivalRules": [ Rule ]
  } ],

  "items": [ { "id": "Phone", "icon": "media/item-icons/..." } ],            // name / description: ui-text keys "<id>" and "<id>_desc"

  "stages": [ {                              // topdown games only (GP Topdown): the maps the player walks in. A project with
                                             // "stages" is a topdown game: storyScenes, locations and miniGames are empty.
                                             // The tool owns what things say and when, and what "map" below says of the map;
                                             // the rest of a map (tilemaps, art, effects, code) is Unity's.
                                             // The first stage is where a new game starts.
      "id": "House", "code": true,
      "prefab": "Assets/.../Stage_House.prefab",   // export only
      "ambience": "clipName" | null,
      "arrivalRules": [ Rule ], "arrivalDelay": 5,   // seconds before the arrival conversation (absent: 0)
      "objects": [ {                         // by the Id of their Stage Marker in Unity. One not listed keeps what it has in
                                             // Unity; one Unity doesn't have yet is reported by the sync until it is placed
          "id": "Fridge", "kind": "Object" | "Door" | "Area",
          "when": <condition> | null,        // Object: can be used; Door: can go through; Area: triggers. Absent: always
          "visibleWhen": <condition> | null, // Object: is there. Absent: always
          "rules": [ Rule ], "default": "ConversationName",   // Object, Area: first rule met, else default
          "pickUp": { "item": "Phone", "amount": 1, "onTouch": false },   // Object: the item it gives once, then it is gone
                                             // (onTouch: by walking over it). {}: gives none. Absent: as it is in Unity
          "positions": [ { "when": <condition>, "at": "Kitchen" } ],   // Object: where it stands: first met, else where it is
                                             // placed. at: the Id of a marker of the same stage. Absent: as it is in Unity
          "to": "Hallway", "startPoint": "HouseDoor",         // Door: the stage it leads to and where (absent: its first
                                             // start point). No "to" and no "toDoor": a way that stays closed
          "toDoor": "Id",                    // export only: a door of the same stage it leads to (set in Unity)
          "locked": "ConversationName",      // Door: said when they can't go through
          "unity": [ "runs code when used", ... ]   // export only: what only Unity changes (kept as it is)
      } ],
      "map": {                               // what the tool says about the map. Anything absent stays as it is in Unity. Units
                                             // are Unity's, y up; a box is [x, y, w, h], its lower left corner first
          "picture": { "path": "media/stages/House.png", "x": -15, "y": -9, "w": 30, "h": 18 },   // the ground, under everything
          "walls": [ [-16, -10, 32, 1], ... ],   // ALL of the stage's own upright invisible walls (unity-maps.json "walls")
          "camera": { "area": [x, y, w, h] },    // what it never leaves; {}: it follows the player anywhere
          "footstep": "soundName",               // "": the player's own
          "things": { "<marker Id>": {
              "kind": "Object" | "Door" | "Area" | "StartPoint" | "Spot",   // only when made in the tool: Unity makes it, and
                                             // removes it when this entry goes. Without it: a thing made in Unity, changed
              "x": 4, "y": 1,                // absent: where Unity has it
              "box": [-1, -1, 2, 1],         // from its place: what is solid, or where it is used or walked into
              "through": false,              // Object: the player can walk over it
              "faces": "Down",               // StartPoint, character
              "enter": "Up",                 // Door: the way one walks into it
              "picture": { "path": "media/stages/Crate.png", "w": 2, "h": 2 },   // made here: its place is its middle
              "character": "Mom",            // made here: who it is (Npc<Id>, else the game's plain NPC)
              "route": [ "SpotId", ... ], "loop": true, "speed": 3   // character: walks between these by itself; []: stands.
          } } },                             // loop: there and back again (absent: yes). speed: units a second
      "places": [ { "id": "Fridge", "kind": "Object" | "Door" | "Area" | "StartPoint" | "Spot", "name": "the object's name, if different",
                    "x": -0.31, "y": 27.63, "facing": "Down", "walks": true, "pickUp": { ... }, "positions": [ ... ] } ]   // export only: where things are (y up); newer:
                                             // stagePlaces in unity-report.json. facing: start points. walks: an NPC
  } ],

  "miniGames": [ {
      "id": "Dial", "startSignal": "StartDial", "playerControl": "FreeMove" | "UI" | "Custom",
      "instructionKey": "", "playedAt": "LocationId",   // the room it is played in: Unity makes its script (null only in old projects)
      "followUps": [ { "storyScene": "Id" | null, "conversation": "Name", "location": "Id" | null } ]
  } ],

  "sounds":  [ "clipName", ... ],            // Sound Library names (Sfx, ambience); files: media/sounds/<name>.<ext>
  "media": true,                             // pictures are in media/ (until then Unity keeps its own sprites)
  "glossary": [ { "term": "术语", "text": { "en": "term" }, "note": "" } ],   // translation page: words always translated the same way
  "translationNotes": { "ja": "..." },      // translation page: style notes per language, sent to Claude with drafts
  "sprites": [ "spriteName", ... ]           // cut-ins ([$show:name], [$showi:name], [$showf:name], Sprite arguments; show/showf may add options after commas: fade-in seconds (0 = at once), "pop" for a cut-in, "shake" for a fullscreen picture, e.g. [$show:name,0.3,pop])
  "cutIns": { "spriteName": "media/cut-ins/..." },   // each cut-in's picture (absent: Unity keeps its own; the tool
                                             // makes it from media/cut-ins/<name>.* the first time a cut-in is changed)
  "gameLists": { "customers": [ { "id": "Ann", ... } ] }   // the game's own lists (see unity-game.json), in order: list key → entries.
                                             // A list that isn't there yet is Unity's own business; an empty one is empty.
}
```

### Media

A picture is named by its path in the folder. A Unity asset's path is `media/<kind>/<file name>` (kinds: `portraits/<Character>`,
`chat-icons`, `item-icons`, `covers`, `backgrounds`, `rooms/<Location>`, `sounds`), or, for a file the sync imported, its place under `Assets/Story Writer Media/`
(sounds: `Assets/Sounds/Story Writer/`). Export Project copies Unity's files to those paths; the tool uploads them
("Bring in the pictures and sounds") and fills in the paths project.json doesn't have yet. A path that names an asset
Unity has is assigned as it is; any other is imported from the downloaded file. A sound whose name Unity doesn't have
is imported. Layers (eyes, talking frames) are drawn over the expression picture at the same canvas size.
Cut-in pictures live in `media/cut-ins/`. Export Project copies Unity's as `media/cut-ins/<name>.<ext>` (named by the
cut-in's name, which Unity recognises as its own); ones added or replaced in the tool (the Cut-ins page) are imported under
`Assets/Story Writer Media/cut-ins/` and set in the Dialogue Sprite Resources. A name taken out of `sprites` is removed
there (not more than 5 at once).

Topdown looks live in `media/topdown/<Character>/`, a file per frame (the tool cuts sheets up and mirrors). Where a frame is
missing, both sides show the nearest one: the frames before it, any of its row, another action in that direction, then any
(`shownAt` in looks.js, `CharacterLooks.Shown` in Unity). Unity puts them into a sprite library in `Assets/Story Writer Media/topdown/`
with the feet (lowest pixel of the standing pictures) where the game's NPC has them, and makes an `Npc<Character>` prefab once.
A frame whose picture the library already has keeps that sprite, so a character brought in stays as it was.

### Rule (ConversationRule)

```jsonc
{
  "when": { "match": "All" | "Any", "requirements": [ Requirement ] },   // empty requirements = always
  "conversation": "Name",
  "once": true, "addToLog": true, "presentation": ""
}
```

Requirement: `{ "kind": "Flag" | "State" | "ConversationRead" | "Item" | "StoryScene", "not": false, "value": "..." }`
(value: flag name, `Category.Value`, conversation name, item id, or story scene id; in a topdown game a stage id).

## ui-text.json

```jsonc
{ "format": 1, "strings": { "<key>": { "en": "...", "zh-Hans": "...", ... } },
  "translatedFrom": { "<key>": { "en": "<hash>" } },   // tool only: hash of the source text each translation was made from ("draft:<hash>": drafted by Claude, not checked yet)
  "order": ["<key>", ...] }                 // optional, tool only: the writer's order on the UI text page; keys not in it go after the one before them by name
```

## conversations/<scene>_<id>.json

```jsonc
{
  "format": 1,
  "scene": 1, "id": 13, "name": "DescBook",
  "title": "...",                            // optional, tool only: what happens in it, for the writer
  "storyScene": "Home1",                     // optional, tool only: the story scene the writer put it in, when nothing in the data says
  "phone": null | { "chatHeaderKey": { "table": "...", "key": "..." }, "position": "Left" },
  "startsMiniGame": false,
  "body": [ Node, ... ]
}
```

A conversation is a tree of nodes. Every node that becomes a row in Unity has a permanent `lineId` (unique within the
scene; translation key `{scene}_{id}_{lineId}`). The tool assigns new ids from `nextLineId` and never reuses one.

### Line

```jsonc
{
  "kind": "line", "lineId": 251,
  "speaker": "Coworker" | "" ,               // "" = narration
  "portrait": "Coworker.Smile" | "",         // PortraitCue syntax
  "portraitMode": "None" | "SlideFromLeft" | ...,   // DialogueManager.DialoguePortraitMode name
  "text": { "zh-Hans": "...", "en": "...", ... },   // markup: [c1]..[c], [$wait:0.5], ...
  "variable": "BookTitle",                   // instead of text: shows a dialogue variable (VarText)
  "flag": "", "signal": "", "sfx": "",
  "translatedFrom": { "en": "<hash>" },      // per locale: hash of the source text it was translated from ("draft:<hash>": Claude draft)
  "end": true                                // the conversation ends after this row; only written when it isn't
                                             // the last row (e.g. the end of a branch). Its signals wait for the end.
}
```

Any node may carry `"note": "..."`: a note for the writer (the Notion draft's `#` comments), shown above it in the
editor and never in the game; a conversation may carry `"noteAfter"` for notes after its last row. Any node may also
carry `"bookmark": { "at": "2026-12-19", "note": "..." }` (note optional): marked to check later (Alt+M), listed on the
Marks page. Unity ignores all three.

### Action (a row with no text box: speaker `Logic`)

```jsonc
{ "kind": "action", "lineId": 300, "portrait": "", "portraitMode": "None", "flag": "", "signal": "Go_Hall", "sfx": "", "end": true }
```

### Choice (the player picks)

```jsonc
{
  "kind": "choice",
  "lineId": 310,                             // the header row
  "header": { "portrait": "", "portraitMode": "None", "signal": "", "sfx": "" },
  "options": [ {
      "lineId": 311, "value": "1",
      "speaker": "You",                      // who says the option, if anyone (shown in the log)
      "text": { "zh-Hans": "...", ... },     // the button label
      "flag": "", "signal": "", "sfx": "", "translatedFrom": {},
      "body": [ Node, ... ]                  // plays only when this option was picked
  } ]
}
```

### Condition (the game picks the first option whose condition is met)

```jsonc
{
  "kind": "condition",
  "lineId": 320,
  "header": { ...as for choice, plus optional "speaker"/"text" when the header row also shows a line... },
  "options": [ { "lineId": 321, "value": "1", "when": "FindSister.Yes|Phone_Got", "body": [ Node ] } ]
}
```

`when` uses the dialogue condition syntax for now (flag, `Category.Value`, `!`, `%` all, `|` any, `else`). The editor shows
it as a visual builder.

### Branch on (lines that depend on a branch chosen earlier)

```jsonc
{ "kind": "branchOn", "cases": [ { "value": "1", "body": [ Node ] }, { "value": "2", "body": [ ... ] } ] }
```

Plays the case whose value is the conversation's current branch (set by an earlier choice or condition, or by the code
that started the conversation).

Choices and conditions can sit inside an option's body (nested); a `branchOn` case refers to an option of a group at
the same depth. Option and case values are local ("1", "2"; no dots).

### Rows (how Unity flattens a conversation)

Depth-first, in order. A node inside an option or case gets that option's **branch path** as its Branch: the values
from the top down joined by dots (`1`, then `1.2` for option 2 of a group inside option 1). An option row sets its
path (`set=1.2`). At runtime a row plays when its Branch is empty, `all`, the current path, or a leading part of it
(`1` plays on `1.2`), so the rest of branch 1 goes on after a nested group. Choice/condition: the header row
(`Choice` = option count, `Flag` = `StartChoice` / `SetBranch`), then the option rows (`Type` Choice / Branch,
`Branch` = `set=<value>`), then each option's body. The first row is `Start`, the last `End` unless it is an option row.

## tool/planning.json

The writer's own planning, made with the first to-do or done mark. Unity's sync reads no folder but `conversations/` and
`media/`, so a change here doesn't start one.

```jsonc
{ "format": 1,
  "todos": [ { "id": "1a2b3c4d", "text": "…", "done": false } ],   // in the order shown
  "scenesDone": [ "Home1" ] }                                       // story scene Ids
```

## unity-report.json

Created empty (`{}`) by the tool when it opens a game; Unity's sync updates its content (never downloads it) after
every sync and Content Check:

```jsonc
{
  "format": 1,
  "unity": { "project": "In Search of the Ice Pop", "syncedAt": "2026-12-19T10:00:00Z", "status": "...",
             "applied": { "project.json": "<md5>", "ui-text.json": "<md5>", "conversations/1_3.json": "<md5>" } },
  "check": { "ranAt": "...", "errors": 0, "warnings": 2,
             "issues": [ { "severity": "Error|Warning", "category": "Text overflow", "message": "...",
                           "conversation": "Intro1", "lineId": 15, "where": null } ] },   // at most 2000
  "layout": [ { "box": "dialogue box" | "choice button", "locale": "en", "font": "...", "width": 1180, "height": 150,
                "lineHeight": 48, "fontSize": 36, "space": 9.5, "defaultAdvance": 20,
                "advances": { "a": 18.2, "胶": 36 } } ],   // per language: every character the story uses there
  "tests": { "Smoke Test": { "ranAt": "2026-12-19 10:00", "outcome": "1 failed", "failed": 1, "warnings": 0,
                             "findings": [ { "severity": "Error", "conversation": "SealWindow2", "storyScene": "...",
                                             "location": "...", "label": "SealWindow2 [option 2/2]", "message": "..." } ] },
             "Resume Test": { ... }, "Play-through": { ... } },  // last runs (Logs/*Findings.json); at most 1000 findings each
  "stagePlaces": { "House": [ { "id": "Fridge", "kind": "Object", "x": -0.31, "y": 27.63 } ] },   // topdown: as "places" above
  "emotes": [ "Surprise", "Question", "Dots" ],             // topdown: what an Emote signal can show (project.json's "emotes": the
                                                            // export's list). A report or export without it doesn't say who walks
  "playthrough": { "recordedAt": "...",                     // from StoryPlaythroughMap.json, when the game has one
                   "conversations": { "Intro1": { "storyScene": "BedroomIntro", "location": "Bedroom",
                                                  "freeMove": false, "chained": false } } }
}
```

In a topdown game, `playthrough` names the stage as `location` (no `storyScene`), and so do the tests' findings.

With `layout`, the tool wraps every line itself as you type (`src/fit.js`) and drops Unity's own "Text overflow"
results; with `playthrough`, a topdown game's Story map marks what the play-through played; `tests` show on Overview, the Story map
and the conversation they're about.

## unity-game.json

What the tool should know about a game's own content, so that it can be written here without the tool knowing the game: lists
(people who come by, shops, quests…), what can be chosen in them, and the signals of the game's own code. Made by the game's own
part of the sync (an `IStoryWriterExtension` in the game: `AddReportFiles`, and `ApplyContent` for the entries, which are in
`StoryProject.Extra["gameLists"]`). Created empty (`{}`) by the tool like the report; Unity sends it when it changed and never downloads it.

```jsonc
{ "format": 1,
  "lists": [ {                               // each is a page; its entries are project.json's gameLists[key]
    "key": "customers", "name": "Customers", "one": "customer", "hint": "Above the list.",
    "fields": [ {
      "key": "look",                         // the entry's key. "id" is taken: letters and digits, unique in the list
      "label": "Looks like", "hint": "", "group": "Who",      // group: a heading before this field
      "kind": "Choice",
      "default": null,                       // what a missing key means: the tool writes no key for a value that is the default
      "empty": "Made up",                    // Choice, Character, Number, Text: nothing may be chosen, and what that is called
      "required": true, "summary": true,     // summary: in the entry's one line; or a text with {} for the value, "to floor {}"
      "showIf": { "key": "other", "is": false },
      "differsFrom": { "key": "other", "message": "Said when both have the same value." }
    } ] } ],
  "choices": { "looks": [ { "id": "Red", "name": "Red", "hint": "", "group": "", "picture": "data:image/png;base64,..." } ] },   // id: a string or a number
  "signals": [ { "name": "CustomerComes", "description": "", "source": "MyGame", "args": [ { "name": "customer", "kind": "Choice", "from": "customers" } ] } ]
}
```

Field kinds: `Text`, `Number` (`min`, `max`; whole), `Toggle`, `Select` (`options`: `[{ id, name }]`), `Choice` (`from`: a key of `choices` or
of a list; `what`: the word for one in messages), `Character`, `When` (a condition, as a rule's `when`; absent = always), `Rules` (Rule[], first match;
`extra`: more fields per rule, written into the rule).
An entry's picture is that of the first Choice that has one; `emptyFrom` names choices with the entries' own ids, for while nothing is chosen.
`choices[<a list's key>]` are entries that exist only in Unity: signals may name them, the tool doesn't change them.
Signals here win over ones with the same name in project.json, except the tool's own.

## Translation CSV

`⇩ CSV` on the Translation page writes the rows shown: `id, where, speaker, status, source (<src>), translation (<loc>),
notes` (UTF-8 with BOM, CRLF). `id` is `<conversation file>#<lineId>` or `ui:<key>`. `⇧ CSV` reads such a file back
(comma, semicolon or tab), takes the language from the `translation (<code>)` header, and previews every change; empty
cells never remove a translation, rows whose markup differs from the source are left out, and a row whose source text
changed since the export stays "Source changed".

The tool shows it on Overview (files saved since Unity applied them, by md5) and puts the issues the tool can't
check itself (text overflow, fonts) on their lines.

## Import file

`⇩ Import` (beside `＋ New` in the conversation list) reads a file written elsewhere, e.g. the NotionToGoogleSheets
tool's `--story-writer-export out.json --pages <pageId>,... [--text-page <pageId>=<keyPrefix>]`:

```jsonc
{
  "format": 1, "kind": "gpsw-import", "source": "notion", "locale": "zh-Hans",
  "pages": [ { "id": "...", "title": "Scene 14 - The Date (Bookstore)", "conversations": ["SisDateIntro", ...], "problems": [] } ],
  "conversations": [ { "scene": 6, "name": "SisDateIntro", "page": "...", "body": [ Node, ... ], "noteAfter": "..." } ],   // nodes without lineIds
  "uiText": { "afterword_title": { "zh-Hans": "..." }, "afterword_body": { ... } }
}
```

The tool assigns conversation ids and LineIds, skips names the project already has, adds a story scene per page at the
end of the story (id from the page title, opening = the page's first conversation) and adds UI text keys it doesn't have.

## Titles file

`⇩ Import` also reads titles for conversations (drafted elsewhere); ones that have a title keep it:

```jsonc
{ "format": 1, "kind": "gpsw-titles", "titles": { "<conversation name>": "what happens in it" } }
```

## unity-maps.json (topdown games)

Pictures of the stages, for the Stages page and the player. Created empty (`{}`) by the tool like the report; Unity's sync
sends it after the report when a stage changed, and never downloads it.

```jsonc
{ "format": 1,
  "stages": { "House": {
      "hash": "...",                                        // Unity's: made again when the stage's prefab changes
      "x": -13.9, "y": 12.4, "w": 29.1, "h": 30.3,          // what the picture shows, in the stage's units (y up)
      "image": "data:image/jpeg;base64,...",                // without the things below
      "things": { "Mom": { "x": -1.1, "y": 0, "w": 2.2, "h": 2.5, "image": "data:image/png;base64,..." } },  // x, y: from its marker
      // what is solid, as boxes [x, y, w, h]; older files have none of these
      "walls": [ [-13.9, 12.4, 0.8, 9.5], ... ],            // the stage's own invisible walls: the ones "map.walls" replaces
      "fixed": [ ... ],                                     // everything else solid (tilemaps, turned shapes): Unity's
      "boxes": { "Table": [-2.05, 0.3, 4.11, 1.74] },       // things whose one box the tool can change
      "camera": [x, y, w, h], "footstep": "soundName",      // when the stage has them
      "ground": "media/stages/House.png", "groundAt": [x, y, w, h],   // the tool's ground picture this image was made with
      "made": [ "Crate", ... ],                             // the things on it made in the tool
      "solids": { "Table": [ [-2.05, 0.3, 4.11, 1.74] ] },  // a thing's own, from its marker: it can move or be gone
      "zones": { "ExitStageDoor": [ [-0.8, -0.38, 1.57, 1.33] ] },   // its trigger: where it is used or walked into
      "doors": { "ExitStageDoor": "Up" }                    // the way one walks into it
  } } }
```

## unity-looks.json (topdown games)

The characters made by hand in Unity (every sprite library in the game with GP's walking and standing names), for "Bring in"
on the Characters page. Made and sent like unity-maps.json.

```jsonc
{ "format": 1,
  "looks": [ { "name": "NpcGirlWalking", "library": "Assets/.../NpcGirlWalkingSpriteLibrary.spriteLib", "set": "Person", "player": true,   // the player's
      "pictures": [ "data:image/png;base64,...", ... ],
      "frames": { "Idle": { "Down": [ 0 ], ... }, "Walk": { "Down": [ 4, 5, 6, 7 ], ... } } } ]   // places in "pictures"
  // who stands on the stages with these animations: their library, the place of the standing picture from their marker, and
  // the way they face; and the player, with footprint, reach ([how far in front, radius]) and speed (units a second)
  "people": { "House": { "Mom": { "library": "Assets/...", "x": -1.125, "y": -1.25, "w": 2.25, "h": 2.5, "facing": "Left" } } },
  "player": { "library": "Assets/...", "x": -1.125, "y": -1.125, "w": 2.25, "h": 2.25, "foot": [-0.15, -1.063, 0.3, 0.692], "reach": [1.138, 0.2], "speed": 5.6 }
}
```
