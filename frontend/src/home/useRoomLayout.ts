import { useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { roomAppearanceStore } from "./roomAppearanceStore";
import { homeStorageKey, type HomeScope } from "./keys";
import { DEFAULT_ROOM_LAYOUT, encodeRoomLayout, inspectRoomLayout, type RoomLayout } from "./roomLayout";

type LayoutState = {
  key: string;
  value?: RoomLayout;
  error?: "read" | "incompatible" | "corrupt" | "write";
  damagedRecord?: string;
  resetFailed?: boolean;
};

export function useRoomLayout(scope: HomeScope | undefined) {
  const key = scope && homeStorageKey(scope, "room");
  const [stored, setStored] = useState<LayoutState>();
  const [attempt, setAttempt] = useState(0);
  const [savingKey, setSavingKey] = useState<string>();
  const writes = useRef(new Set<string>());
  const currentKey = useRef(key);
  currentKey.current = key;

  useEffect(() => {
    if (!key) return;
    let current = true;
    void roomAppearanceStore.read(key).then(({ layout: raw }) => {
      if (!current) return;
      const result = inspectRoomLayout(raw);
      if (result.kind === "ready") setStored({ key, value: result.value });
      else if (result.kind === "incompatible") setStored({ key, error: "incompatible" });
      else setStored({ key, error: "corrupt", damagedRecord: result.raw });
    }).catch(() => {
      if (current) setStored({ key, error: "read" });
    });
    return () => { current = false; };
  }, [key, attempt]);

  const current = stored?.key === key ? stored : undefined;

  async function save(value: RoomLayout, commit?: (encoded: string) => Promise<boolean>): Promise<boolean> {
    if (!key || key !== currentKey.current || !current?.value || writes.current.has(key)) return false;
    writes.current.add(key);
    setSavingKey(key);
    try {
      const encoded = encodeRoomLayout(value);
      if (commit) {
        if (!await commit(encoded)) throw new Error("Room appearance write failed");
      } else {
        await roomAppearanceStore.save(key, { layout: encoded });
      }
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
    resetFailed: current?.resetFailed,
    loading: !!key && !current,
    saving: !!key && savingKey === key,
    retry() {
      if (!key || !current?.error || current.error === "write" || writes.current.has(key)) return;
      setStored(undefined);
      setAttempt(old => old + 1);
    },
    async resetDefault(): Promise<boolean> {
      if (!key || current?.error !== "corrupt" || current.damagedRecord === undefined || writes.current.has(key)) return false;
      writes.current.add(key);
      setSavingKey(key);
      try {
        // A retry or another visit may already have recovered this record.
        if ((await roomAppearanceStore.read(key)).layout !== current.damagedRecord) {
          if (currentKey.current === key) {
            setStored(undefined);
            setAttempt(old => old + 1);
          }
          return false;
        }
        await AsyncStorage.setItem(key + ":layout:recovery-backup", current.damagedRecord);
        await roomAppearanceStore.save(key, { layout: encodeRoomLayout(DEFAULT_ROOM_LAYOUT) });
        if (currentKey.current === key) setStored({ key, value: DEFAULT_ROOM_LAYOUT });
        return true;
      } catch {
        if (currentKey.current === key) setStored({ ...current, resetFailed: true });
        return false;
      } finally {
        writes.current.delete(key);
        setSavingKey(old => old === key ? undefined : old);
      }
    },
    save,
  };
}
