import { useEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";
import { roomAppearanceStore } from "./roomAppearanceStore";
import { readRoomArtwork } from "./roomArtworkInput";
import { Directory, File, Paths } from "expo-file-system";
import { createCommandKey } from "../adapters/real-api";
import { homeStorageKey, type HomeScope } from "./keys";
import {
  applyOfficialArtworkDraft, installedRoomArtwork, checkRoomLocalPng, parseRoomArtworkRecord, ROOM_LOCAL_SLOTS, unusedRoomArtworkFiles,
  type LocalArtworkIndex, type LocalArtworkUris, type RoomArtworkRecord,
} from "./roomLocalArtwork";
import type { RoomArtworkDraft } from "./roomLocalArtwork";
import { MAX_SLOT_SKIN_BYTES, type RoomManifestSlot } from "./roomManifest";

type ArtworkState = { key: string; record: RoomArtworkRecord; uris: LocalArtworkUris; installedUris: LocalArtworkUris; readError?: boolean };
type ArtworkChange = { kind: "save" | "install" | "install-only"; bytes: Uint8Array } | { kind: "apply-saved" | "remove-draft" | "restore" };

function folderFor(key: string) {
  return new Directory(Paths.document, "room-local-art", encodeURIComponent(key));
}

function removeFile(file: File | undefined) {
  try { if (file?.exists) file.delete(); } catch { /* Cleanup can wait if the file is in use. */ }
}

async function readArtwork(key: string, index: LocalArtworkIndex): Promise<LocalArtworkUris> {
  const uris: LocalArtworkUris = {};
  for (const slot of ROOM_LOCAL_SLOTS) {
    const filename = index[slot];
    if (!filename) continue;
    try {
      const file = new File(folderFor(key), filename);
      if (!file.exists || !file.size || file.size > MAX_SLOT_SKIN_BYTES) continue;
      checkRoomLocalPng(slot, await file.bytes());
      uris[slot] = file.uri;
    } catch { /* A missing or invalid file falls back independently. */ }
  }
  return uris;
}

export function useRoomLocalArtwork(scope: HomeScope | undefined) {
  const key = Platform.OS !== "web" && scope ? homeStorageKey(scope, "room:local-art") : undefined;
  const prefix = scope && homeStorageKey(scope, "room");
  const [loaded, setLoaded] = useState<ArtworkState>();
  const [busyKey, setBusyKey] = useState<string>();
  const latest = useRef(key);
  const pending = useRef(new Map<string, Promise<void>>());
  latest.current = key;

  useEffect(() => {
    if (!key || !prefix) return;
    let live = true;
    void (pending.current.get(key) ?? Promise.resolve()).catch(() => undefined)
      .then(() => roomAppearanceStore.read(prefix)).then(async ({ artwork: raw }) => {
        const record = parseRoomArtworkRecord(raw);
        const [uris, installedUris] = await Promise.all([readArtwork(key, record.slots), readArtwork(key, record.installed)]);
        if (live) setLoaded({ key, record, uris, installedUris });
      }).catch(() => {
        if (live) setLoaded({ key, record: parseRoomArtworkRecord(null), uris: {}, installedUris: {}, readError: true });
      });
    return () => { live = false; };
  }, [key, prefix]);

  const current = loaded?.key === key ? loaded : undefined;

  async function changeMany(changes: { slot: RoomManifestSlot; action: ArtworkChange }[], layout?: string, draft?: RoomArtworkDraft): Promise<boolean> {
    if (!key || !prefix || key !== latest.current || !current || current.readError || pending.current.has(key)) return false;
    const { record, uris, installedUris } = current;
    const official = applyOfficialArtworkDraft(record.official, draft ?? {});
    if (!official) return false;
    setBusyKey(key);
    const next = { ...record, slots: { ...record.slots }, installed: { ...record.installed } };
    const nextUris = { ...uris };
    const nextInstalledUris = { ...installedUris };
    const created: File[] = [];
    try {
      const directory = folderFor(key);
      for (const { slot, action } of changes) {
        if (action.kind !== "save" && action.kind !== "remove-draft") delete official[slot];
        switch (action.kind) {
          case "save":
          case "install":
          case "install-only": {
            checkRoomLocalPng(slot, action.bytes);
            directory.create({ idempotent: true, intermediates: true });
            const filename = createCommandKey("roomskin") + ".png";
            const nextFile = new File(directory, filename);
            nextFile.create();
            created.push(nextFile);
            nextFile.write(action.bytes);
            if (nextFile.size !== action.bytes.length) throw new Error("图片保存不完整。");
            if (action.kind !== "install-only") {
              next.slots[slot] = filename;
              nextUris[slot] = nextFile.uri;
            }
            if (action.kind !== "save") {
              next.installed[slot] = filename;
              nextInstalledUris[slot] = nextFile.uri;
            }
            break;
          }
          case "apply-saved": {
            const filename = record.slots[slot];
            const uri = uris[slot];
            if (!filename || !uri || !new File(uri).exists) throw new Error("Room artwork is unavailable");
            next.installed[slot] = filename;
            nextInstalledUris[slot] = uri;
            break;
          }
          case "remove-draft":
            delete next.slots[slot];
            delete nextUris[slot];
            break;
          case "restore":
            delete next.installed[slot];
            delete nextInstalledUris[slot];
            break;
        }
      }
      next.official = Object.keys(official).length ? official : undefined;
      const obsolete = unusedRoomArtworkFiles(record, next).map(filename => new File(directory, filename));
      const write = roomAppearanceStore.save(prefix, { artwork: JSON.stringify(next),
        ...(layout !== undefined ? { layout } : {}) });
      pending.current.set(key, write);
      await write;
      if (latest.current === key) setLoaded({ key, record: next, uris: nextUris, installedUris: nextInstalledUris });
      obsolete.forEach(removeFile);
      return true;
    } catch {
      created.forEach(removeFile);
      return false;
    } finally {
      pending.current.delete(key);
      setBusyKey(value => value === key ? undefined : value);
    }
  }

  async function apply(draft: RoomArtworkDraft, layout: string): Promise<boolean> {
    const changes: { slot: RoomManifestSlot; action: ArtworkChange }[] = [];
    for (const slot of ROOM_LOCAL_SLOTS) {
      const value = draft[slot];
      if (value === undefined || (value !== null && typeof value === "object")) continue;
      if (value === current?.installedUris[slot]) continue;
      if (value === null) changes.push({ slot, action: { kind: "restore" } });
      else if (value === current?.uris[slot]) changes.push({ slot, action: { kind: "apply-saved" } });
      else changes.push({ slot, action: { kind: typeof value === "number" ? "install-only" : "install",
        bytes: await readRoomArtwork(slot, value) } });
    }
    return changeMany(changes, layout, draft);
  }

  const installedArtwork = useMemo(() => current && installedRoomArtwork(current.record, current.installedUris), [current]);

  return { apply, installedArtwork, supported: !!key, loading: !!key && !current, busy: !!key && busyKey === key,
    readError: current?.readError, index: current?.record.slots, uris: current?.uris, installed: current?.record.installed,
    installedUris: current?.installedUris,
    change: (slot: RoomManifestSlot, action: ArtworkChange) => changeMany([{ slot, action }]),
    installPack: (files: { slot: RoomManifestSlot; bytes: Uint8Array }[]) =>
      changeMany(files.map(({ slot, bytes }) => ({ slot, action: { kind: "install-only", bytes } }))) };
}
