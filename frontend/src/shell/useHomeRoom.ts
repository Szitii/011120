import { useEffect, useState } from "react";
import type { RoomAppearanceDraft } from "../home/roomAppearanceDraft";
import { useSkin } from "../theme/SkinProvider";

/** What the shell knows of the room on the home tab: alone on the screen, being decorated, by night. `key`: whose home it is. */
export function useHomeRoom(visible: boolean, key: string | undefined) {
  const { skin } = useSkin();
  const [focusedKey, setFocusedKey] = useState<string>();
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    setFocusedKey(focused => visible && focused === key ? focused : undefined);
  }, [visible, key]);
  /** A look chosen in the plaza, on its way to the editor of this home. */
  const [chosen, setChosen] = useState<{ key: string; draft: RoomAppearanceDraft }>();
  useEffect(() => {
    setChosen(current => current?.key === key ? current : undefined);
  }, [key]);
  const [night, setNight] = useState(skin.isDark);
  return {
    focused: visible && !!key && focusedKey === key,
    focus: key ? () => setFocusedKey(key) : undefined,
    leave() { setFocusedKey(undefined); },
    editing, setEditing, night, setNight,
    chosenLook: chosen?.key === key ? chosen?.draft : undefined,
    chooseLook: key ? (draft: RoomAppearanceDraft) => setChosen({ key, draft }) : undefined,
    lookOpened() { setChosen(undefined); },
  };
}
