import { Dimensions, Platform, useWindowDimensions, type ScaledSize } from "react-native";
import { WEB_FRAME } from "../theme/layoutTokens";

/**
 * In a browser window much wider than a phone the app is one column in the middle (public/index.html), its sheets
 * too. Whatever asks for the size of the window gets the size of that column, so a page needs no code for it.
 */
function measureTheColumn() {
  // The first question measures the window. Asked here, so that it is not measured again over the change below.
  Dimensions.get("window");
  // React Native for the web hands everyone the one object it keeps the sizes in, and this listener is the first.
  Dimensions.addEventListener("change", (sizes: { window: ScaledSize }) => {
    if (sizes.window.width >= WEB_FRAME.from) sizes.window = { ...sizes.window, width: WEB_FRAME.width };
  });
  (window.visualViewport ?? window).dispatchEvent(new Event("resize"));
}

const web = Platform.OS === "web" && typeof window !== "undefined";
if (web) measureTheColumn();

/** Where the app begins, from the left of the window: a touch says where it was in the window, the app counts from its own edge. */
export const frameLeft = () => web ? document.body.getBoundingClientRect().left : 0;

/** A browser's own bars and a computer's low window leave less height than a phone has. Undefined in the installed app. */
export function useWebHeight() {
  const { height } = useWindowDimensions();
  return web ? height : undefined;
}

/** What is seen on both sides of the app. */
export function paintAroundFrame(color: string) {
  if (web) document.documentElement.style.backgroundColor = color;
}
