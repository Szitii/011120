import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { poll } from "./polling";
import { answerReminder, countUsage, readStretch, reminderDue, usageText, type UsageStretch } from "./usage-time";
import { useAppIsActive } from "./useAppIsActive";
import { useUnaskedSheet } from "./useUnaskedSheet";

const STORAGE_KEY = "companion:usage-stretch:v1";
const COUNT_EVERY_MS = 20_000;

/** After every two hours of continuous use: how long it has been, that the other side is an AI, and a break. */
export function UsageReminder({ onRest }: { onRest: () => void }) {
  const active = useAppIsActive();
  const stretch = useRef<UsageStretch>(undefined);
  const { visible, open, close, onShow } = useUnaskedSheet();
  const [usedMs, setUsedMs] = useState(0);

  const keep = useCallback((next: UsageStretch) => {
    stretch.current = next;
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!active) return;
    let current = true;
    let stop: (() => void) | undefined;
    void AsyncStorage.getItem(STORAGE_KEY).catch(() => null).then(saved => {
      if (!current) return;
      const now = countUsage(stretch.current ?? readStretch(saved), Date.now(), false);
      keep(now);
      if (!reminderDue(now)) close();
      stop = poll(async () => {
        const next = countUsage(stretch.current, Date.now(), true);
        keep(next);
        if (reminderDue(next) && open()) setUsedMs(next.usedMs);
      }, COUNT_EVERY_MS, false);
    });
    return () => {
      current = false;
      stop?.();
      if (stop) keep(countUsage(stretch.current, Date.now(), true));
    };
  }, [active, keep, open, close]);

  function answer() {
    if (stretch.current) keep(answerReminder(stretch.current));
    close();
  }

  return <GlassConfirmSheet visible={visible} onShow={onShow} title="歇一会儿吧"
    message={`你已经连续用了 ${usageText(usedMs)}。陪你聊天的家机是 AI，不是真人，聊天都会留着，随时可以回来。起来走走，喝口水，看看远处吧。`}
    cancelLabel="继续" confirmLabel="休息一下"
    onClose={answer}
    onConfirm={() => {
      answer();
      // Only Android lets an app send itself to the background.
      if (Platform.OS === "android") BackHandler.exitApp();
      else onRest();
    }} />;
}
