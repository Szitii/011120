import app from "../app.json";

/** The one place for the app's version is app.json: the store builds and the web version take it from there too. */
export const APP_VERSION: string = app.expo.version;
