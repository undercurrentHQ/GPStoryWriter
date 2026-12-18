// Settings that are the same on every device. Nothing here is secret: an OAuth client id only says which app is
// asking; Google still asks you to sign in, and the app can only open files it created.
export const config = {
  // Google Cloud Console > APIs & Services > Credentials > OAuth client ID (type "Web application").
  // Authorized JavaScript origins: https://undercurrenthq.github.io and http://localhost:8000 (for testing).
  googleClientId: "1046983425428-nhhq2pec00dq6cbf6fv08daak982bl0n.apps.googleusercontent.com",

  // Files the app creates and opens. drive.file = only files this app made (not the rest of your Drive).
  scope: "https://www.googleapis.com/auth/drive.file",

  // The folder in your Drive that holds one sub-folder per game.
  rootFolderName: "GP Story Writer",
};
