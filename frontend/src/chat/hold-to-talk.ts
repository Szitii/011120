import type { PanResponderCallbacks } from "react-native";

const CANCEL_DISTANCE = 42;

/** What the button does; read when the finger does something, so it is always the latest render's. */
export type HoldActions = {
  blocked: boolean;
  begin(): void;
  finish(discard: boolean): void;
  /** The finger is far enough up that letting go throws the recording away, or is back again. */
  cancelling(next: boolean): void;
};

/**
 * Press, record, slide up, let go: one gesture from the first touch to the last, and nobody else may take
 * it over. A second view that takes over a moving finger ends the press, and with it the recording.
 */
export function holdToTalk(actions: () => HoldActions): PanResponderCallbacks {
  let cancel = false;
  const slide = (next: boolean) => {
    if (next === cancel) return;
    cancel = next;
    actions().cancelling(next);
  };
  const end = (discard: boolean) => {
    actions().finish(discard);
    slide(false);
  };
  return {
    onStartShouldSetPanResponder: () => !actions().blocked,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => actions().begin(),
    onPanResponderMove: (_event, { dy }) => slide(dy < -CANCEL_DISTANCE),
    onPanResponderRelease: () => end(cancel),
    onPanResponderTerminate: () => end(true),
  };
}
