import { useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { PushPreferences } from "../../../contracts/chat";
import { decodePreferences, legacyKey, preferenceKey } from "./preferences";

type Snapshot = { key: string; value?: PushPreferences; saving?: boolean; error?: string };
let writes = Promise.resolve();

export function usePreferences(ownerId?: string) {
  const key = ownerId && preferenceKey(ownerId);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [revision, reload] = useState(0);
  const pending = useRef(false);
  useEffect(() => {
    if (!key) return;
    let active = true;
    void writes.then(async () => {
      const raw = await AsyncStorage.getItem(key) ?? await AsyncStorage.getItem(legacyKey);
      const value = decodePreferences(raw);
      if (active) setSnapshot({ key, value });
    }).catch(() => {
      if (active) setSnapshot({ key, error: "读取提醒偏好失败，点此重试" });
    });
    return () => { active = false; };
  }, [key, revision]);

  const current = snapshot?.key === key ? snapshot : undefined;
  const value = current?.value;
  function update(messages: boolean) {
    if (!key || !value || pending.current) return;
    pending.current = true;
    const next = { ...value, messages };
    setSnapshot({ key, value, saving: true });
    writes = writes.then(() => AsyncStorage.setItem(key, JSON.stringify(next))).then(() => {
      setSnapshot(old => old?.key === key ? { key, value: next } : old);
    }).catch(() => {
      setSnapshot(old => old?.key === key ? { key, value, error: "保存失败，点此重试" } : old);
    }).finally(() => { pending.current = false; });
  }
  return { value, saving: !!current?.saving, error: current?.error, update,
    retry: () => value ? update(!value.messages) : reload(n => n + 1) };
}
