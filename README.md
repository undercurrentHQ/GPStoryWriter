# GP Story Writer

A web app for writing the stories of games built on the GP frameworks (Unity visual novels): conversations with
branching choices, characters, locations, story scenes and their translations. It runs in the browser on any device
(installable as an app) and keeps each game in a folder of your Google Drive. Unity reads that folder by itself.

Status: phase 4 done (conversations, characters with portrait pictures, flags, items, story scenes, signals, sounds, UI text).

## One-time setup

1. **Google Cloud project** (the one that holds Unity's service account is fine):
   - APIs & Services → Library → enable **Google Drive API**.
   - APIs & Services → OAuth consent screen: External, app name "GP Story Writer", add yourself as a **test user**.
   - APIs & Services → Credentials → Create credentials → **OAuth client ID** → Web application.
     Authorized JavaScript origins: `https://<your GitHub user>.github.io` and `http://localhost:8000`.
   - Put the client id in `src/config.js` (`googleClientId`) and push.
2. **GitHub Pages**: repo Settings → Pages → Deploy from branch `main`, folder `/ (root)`.
3. **Start or import the game**: a new game: sign in and use **Start a new game** (name, languages, Unity's service
   account email, the `client_email` in its key file). A game that is already in Unity: `Tools › GP Tools › Story Writer
   › Export Project` there, then in the Story Writer enter the service account email and choose the `StoryWriterExport` folder.
4. **Connect Unity**: `Tools › GP Tools › Story Writer › Settings`, paste the Drive Folder Id the tool showed. For a new
   game, then `Tools › GP Tools › Story Writer › Set Up New Game`: it makes the content lists, Flag Definitions, Sound
   Library, languages and text tables the sync writes into, and syncs.

## Run locally

```powershell
npx http-server -p 8000 -c-1
```

Then open http://localhost:8000. Any static server works; there is no build step.

## Files

- `FORMAT.md`: the project format shared with Unity. Read it before changing data.
- `src/`: ES modules. `app.js` routing, `google.js` sign-in, `drive.js` Drive REST, `project.js` load/import,
  `store.js` offline cache, `markup.js` dialogue markup, `views/` pages.
