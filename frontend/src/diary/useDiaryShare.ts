import { useRef, useState, type RefObject } from "react";
import { Platform, Share } from "react-native";
import { setStringAsync } from "expo-clipboard";
import type { DiaryEntry } from "../../../contracts/chat.ts";
import { sharedDiary } from "../chat/ai-identity";
import { diaryDate } from "./DiaryPaper";

/** Copying an entry or giving it to another app, both with the same words. What became of it is said with that entry, while its book is open (`session`). */
export function useDiaryShare(companionName: string, session: RefObject<number>) {
  const [sharedNotice, setSharedNotice] = useState<{ id: string; message: string }>();
  const sharing = useRef(false);
  const canShare = Platform.OS !== "web" || (typeof navigator !== "undefined" && typeof navigator.share === "function");
  async function shareEntry(entry: DiaryEntry, copy: boolean) {
    if (sharing.current) return;
    sharing.current = true;
    const scope = session.current;
    setSharedNotice(undefined);
    const text = sharedDiary(companionName, diaryDate(entry), entry.body);
    try {
      if (copy) {
        if (!await setStringAsync(text)) throw new Error("Clipboard unavailable.");
        if (scope === session.current) setSharedNotice({ id: entry.id, message: "日记已复制。" });
      } else if (Platform.OS === "web") {
        await navigator.share({ title: `${companionName}的日记`, text });
      } else {
        await Share.share({ message: text });
      }
    } catch (error) {
      if (scope === session.current && !(error instanceof Error && error.name === "AbortError")) {
        setSharedNotice({ id: entry.id, message: copy ? "复制失败，请重试。" : "分享未完成，请重试。" });
      }
    } finally { sharing.current = false; }
  }

  return { available: canShare, send: shareEntry, notice: sharedNotice };
}

export type DiaryShare = ReturnType<typeof useDiaryShare>;
