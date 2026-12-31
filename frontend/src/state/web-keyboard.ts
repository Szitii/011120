import { Platform } from "react-native";

/**
 * An iPhone's Safari pushes the whole page up to show the field being typed in, before it makes room for its
 * keyboard, and leaves it there: the top of the page is gone, and nothing stands between the field and the keyboard.
 * While somebody types, the page goes back to where it was, and the app gets the height that can be seen.
 * A sheet is drawn next to #root and takes that height by itself (BottomSheet).
 */
function stayAboveKeyboard(view: VisualViewport) {
  const fit = () => {
    const root = document.getElementById("root"), field = document.activeElement;
    if (!root) return;
    const typing = !!field?.matches("input, textarea, [contenteditable=true]");
    // Zoomed in by hand, less is seen too: nothing to do with a keyboard.
    const covered = typing && view.scale === 1 && (view.height < document.documentElement.clientHeight - 1 || view.pageTop > 0);
    root.style.height = covered && root.contains(field) ? `${view.height}px` : "";
    if (!field || !covered) return;
    field.scrollIntoView({ block: "nearest" });
    window.scrollTo(0, 0);
  };
  view.addEventListener("resize", fit);
  // Back in its place, the page has nothing more to be put right.
  view.addEventListener("scroll", () => { if (view.pageTop > 0) fit(); });
  document.addEventListener("focusin", fit);
  // The next field, if there is one, has the focus only then.
  document.addEventListener("focusout", () => requestAnimationFrame(fit));
}

if (Platform.OS === "web" && typeof window !== "undefined" && window.visualViewport) stayAboveKeyboard(window.visualViewport);
