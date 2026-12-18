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
3. **Import the game**: in Unity, `Tools › GP Tools › Story Writer › Export Project`. In the Story Writer, sign in,
   enter Unity's service account email (`client_email` in its key file) and choose the `StoryWriterExport` folder.
4. **Connect Unity**: `Tools › GP Tools › Story Writer › Settings`, paste the Drive Folder Id the import showed.

## Run locally

```powershell
npx http-server -p 8000 -c-1
```

Then open http://localhost:8000. Any static server works; there is no build step.

## Files

- `FORMAT.md`: the project format shared with Unity. Read it before changing data.
- `src/`: ES modules. `app.js` routing, `google.js` sign-in, `drive.js` Drive REST, `project.js` load/import,
  `store.js` offline cache, `markup.js` dialogue markup, `views/` pages.
