import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Directory, File, Paths } from "expo-file-system";
import { createCommandKey } from "../adapters/real-api";
import { homeStorageKey, type HomeScope } from "./keys";
import { checkRoomLocalPng, parseLocalArtworkIndex, ROOM_LOCAL_SLOTS, type LocalArtworkIndex, type LocalArtworkUris } from "./roomLocalArtwork";
import { MAX_SLOT_SKIN_BYTES, type RoomManifestSlot } from "./roomManifest";

type ArtworkState = { key: string; index: LocalArtworkIndex; uris: LocalArtworkUris; readError?: boolean };

function folderFor(key: string) {
  return new Directory(Paths.document, "room-local-art", encodeURIComponent(key));
}

function removeFile(file: File | undefined) {
  try { if (file?.exists) file.delete(); } catch { /* A failed cache cleanup must not roll back a saved choice. */ }
}

export function useRoomLocalArtwork(scope: HomeScope | undefined, open: boolean) {
  const key = Platform.OS !== "web" && scope ? homeStorageKey(scope, "room:local-art") : undefined;
  const [loaded, setLoaded] = useState<ArtworkState>();
  const [busyKey, setBusyKey] = useState<string>();
  const latest = useRef(key);
  const saving = useRef(new Set<string>());
  const writes = useRef(new Map<string, Promise<void>>());
  latest.current = key;

  useEffect(() => {
    if (!key || !open) return;
    let live = true;
    void (writes.current.get(key) ?? Promise.resolve()).catch(() => undefined)
      .then(() => AsyncStorage.getItem(key)).then(async raw => {
      const index = parseLocalArtworkIndex(raw);
      const uris: LocalArtworkUris = {};
      for (const slot of ROOM_LOCAL_SLOTS) {
        const filename = index[slot];
        if (!filename) continue;
        try {
          const file = new File(folderFor(key), filename);
          if (!file.exists || !file.size || file.size > MAX_SLOT_SKIN_BYTES) continue;
          checkRoomLocalPng(slot, await file.bytes());
          uris[slot] = file.uri;
        } catch { /* A missing or invalid slot falls back independently. */ }
      }
      if (live) setLoaded({ key, index, uris });
    }).catch(() => {
      if (live) setLoaded({ key, index: {}, uris: {}, readError: true });
    });
    return () => { live = false; };
  }, [key, open]);

  const current = loaded?.key === key ? loaded : undefined;

  async function save(slot: RoomManifestSlot, bytes?: Uint8Array): Promise<boolean> {
    if (!key || key !== latest.current || !current || current.readError || saving.current.has(key)) return false;
    saving.current.add(key);
    setBusyKey(key);
    let nextFile: File | undefined;
    try {
      const directory = folderFor(key);
      const index = { ...current.index };
      const uris = { ...current.uris };
      const previous = index[slot] ? new File(directory, index[slot]) : undefined;
      if (bytes) {
        checkRoomLocalPng(slot, bytes);
        directory.create({ idempotent: true, intermediates: true });
        const filename = createCommandKey("roomskin") + ".png";
        nextFile = new File(directory, filename);
        nextFile.create();
        nextFile.write(bytes);
        if (nextFile.size !== bytes.length) throw new Error("图片保存不完整。");
        index[slot] = filename;
        uris[slot] = nextFile.uri;
      } else {
        delete index[slot];
        delete uris[slot];
      }
      const write = AsyncStorage.setItem(key, JSON.stringify({ v: 1, slots: index }));
      writes.current.set(key, write);
      await write;
      if (latest.current === key) setLoaded({ key, index, uris });
      removeFile(previous);
      return true;
    } catch {
      removeFile(nextFile);
      return false;
    } finally {
      saving.current.delete(key);
      writes.current.delete(key);
      setBusyKey(value => value === key ? undefined : value);
    }
  }

  return { supported: !!key, loading: !!key && !current, busy: !!key && busyKey === key,
    readError: current?.readError, index: current?.index, uris: current?.uris, save };
}
