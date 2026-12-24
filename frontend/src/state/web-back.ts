import { BackHandler, Platform } from "react-native";

/**
 * On the web the browser's Back (on Android the swipe from the edge) does what Android's back key does in
 * the app: it closes the sheet in front, or goes to the page before. By itself it would leave the app,
 * which is one address to the browser. So the browser's history holds one entry above the app's own: Back
 * lands on the app, and the entry is put there again when there was something to go back from. When there
 * was nothing, the browser goes on to where the person came from.
 */
function handleBrowserBack() {
  const handlers: (() => unknown)[] = [];
  let entry = false;
  const keepEntry = () => {
    if (entry) return;
    entry = true;
    window.history.pushState(null, "");
  };
  // React Native for the web has a BackHandler that does nothing. As on Android, the last one is asked first.
  BackHandler.addEventListener = (_event, handler) => {
    const own = handler as () => unknown;
    handlers.push(own);
    keepEntry();
    return { remove: () => { if (handlers.includes(own)) handlers.splice(handlers.lastIndexOf(own), 1); } };
  };
  /** A sheet (drawn next to the app, not in it) closes as it does for the Escape key; one still opening stays. */
  const closeSheet = () => document.querySelector('body > :not(#root) [aria-modal="true"]') !== null
    && document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape" }));
  window.addEventListener("popstate", () => {
    entry = false;
    if (closeSheet() || [...handlers].reverse().some(handler => handler())) keepEntry();
    else window.history.back();
  });
  keepEntry();
}

if (Platform.OS === "web" && typeof window !== "undefined") handleBrowserBack();
