import { useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { homeStorageKey, type HomeScope } from "./keys";
import { DEFAULT_ROOM_LAYOUT, encodeRoomLayout, parseRoomLayout, type RoomLayout } from "./roomLayout";

type LayoutState = { key: string; value?: RoomLayout; error?: "read" | "write" };

export function useRoomLayout(scope: HomeScope | undefined) {
  const key = scope && homeStorageKey(scope, "room:layout");
  const [stored, setStored] = useState<LayoutState>();
  const [attempt, setAttempt] = useState(0);
  const [savingKey, setSavingKey] = useState<string>();
  const writes = useRef(new Set<string>());
  const currentKey = useRef(key);
  currentKey.current = key;

  useEffect(() => {
    if (!key) return;
    let current = true;
    void AsyncStorage.getItem(key).then(raw => {
      const value = parseRoomLayout(raw);
      if (current) setStored({ key, value });
    }).catch(() => {
      if (current) setStored({ key, error: "read" });
    });
    return () => { current = false; };
  }, [key, attempt]);

  const current = stored?.key === key ? stored : undefined;

  async function save(value: RoomLayout): Promise<boolean> {
    if (!key || !current?.value || writes.current.has(key)) return false;
    writes.current.add(key);
    setSavingKey(key);
    try {
      await AsyncStorage.setItem(key, encodeRoomLayout(value));
      if (currentKey.current === key) setStored({ key, value });
      return true;
    } catch {
      if (currentKey.current === key) setStored({ key, value: current.value, error: "write" });
      return false;
    } finally {
      writes.current.delete(key);
      setSavingKey(old => old === key ? undefined : old);
    }
  }

  return {
    value: current?.value,
    error: current?.error,
    loading: !!key && !current,
    saving: !!key && savingKey === key,
    retry() {
      if (!key || current?.error !== "read") return;
      setStored(undefined);
      setAttempt(old => old + 1);
    },
    async resetDefault(): Promise<boolean> {
      if (!key || writes.current.has(key)) return false;
      writes.current.add(key);
      setSavingKey(key);
      try {
        await AsyncStorage.setItem(key, encodeRoomLayout(DEFAULT_ROOM_LAYOUT));
        if (currentKey.current === key) setStored({ key, value: DEFAULT_ROOM_LAYOUT });
        return true;
      } catch {
        if (currentKey.current === key) setStored({ key, value: current?.value, error: "write" });
        return false;
      } finally {
        writes.current.delete(key);
        setSavingKey(old => old === key ? undefined : old);
      }
    },
    save,
  };
}
