import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import type { ActorContext } from "../../../../contracts/community";
import { findMedia, removeMedia } from "../../album/mediaFiles";
import { communityRequestKey } from "../../utils/keys";
import { DraftCapacityError, partitionRestorablePhotos, sanitizeDraftPhotos, type SavedPostDraft } from "../draftBox";
import type { PostStore } from "../postReactionStore";
import type { Draft } from "./draft-content";
import type { PostDraft } from "./usePostDraft";

/** Leaving the page, opening a draft from the box and deleting one: what is open is kept or thrown away first, as the user says. */
export function useDraftSwitch({ draft, setDraft, photos, hasContent, dirty, setDirty, setDraftBox, repo, persist, toSaved, setSaving, pending, picking, alive, guard }: PostDraft,
  { store, viewer, setToast, onBack, onDraftSaved }: {
    store: PostStore;
    viewer: ActorContext;
    setToast: (message: string) => void;
    onBack: () => void;
    onDraftSaved: () => void;
  }) {
  const [boxOpen, setBoxOpen] = useState(false);
  const reopenBox = useRef(false);
  const [deleteTarget, setDeleteTarget] = useState<SavedPostDraft>();
  const [switchTarget, setSwitchTarget] = useState<SavedPostDraft>();
  const [closing, setClosing] = useState(false);
  const [exitError, setExitError] = useState("");

  // Somebody else is writing now: these questions were about the drafts of the one before.
  useEffect(() => () => {
    reopenBox.current = false;
    setDeleteTarget(undefined);
    setBoxOpen(false);
    setSwitchTarget(undefined);
  }, [viewer.kind, viewer.id]);

  async function exit(keep: boolean) {
    if (pending.current || picking.current) return;
    pending.current = true;
    setSaving(true);
    setExitError("");
    try {
      if (keep && draft && hasContent) {
        const savedList = await repo.saveDraftToBox(toSaved(draft), true, { remove: removeMedia });
        if (alive.current) setDraftBox(savedList);
        if (alive.current) {
          setClosing(false);
          setDirty(false);
          setToast("已存为草稿");
          onDraftSaved();
        }
      } else {
        await persist(undefined);
        await repo.cleanup(photos, removeMedia).catch(() => undefined);
        if (alive.current) {
          setClosing(false);
          onBack();
        }
      }
    } catch (error) {
      if (alive.current) setExitError(error instanceof DraftCapacityError ? error.message : keep ? "草稿未保存，请重试。" : "本机草稿未能清除，请重试。");
    } finally {
      pending.current = false;
      if (alive.current) setSaving(false);
    }
  }

  async function applySavedDraft(entry: SavedPostDraft) {
    const current = guard.current.begin(viewer);
    const existsByPath = new Map<string, boolean>();
    const sessionUris = new Map<string, string>();
    for (const photo of entry.photos) {
      try {
        const found = await findMedia(photo.localPath);
        if (Platform.OS === "web" && found) URL.revokeObjectURL(found);
        existsByPath.set(photo.localPath, Boolean(found));
        if (Platform.OS !== "web" && found) sessionUris.set(photo.localPath, found);
      } catch {
        existsByPath.set(photo.localPath, true);
      }
    }
    if (!alive.current || !current()) return false;
    const { valid, missingCount } = partitionRestorablePhotos(entry.photos, existsByPath);
    const validPhotos = valid.map(photo => {
      const uri = sessionUris.get(photo.localPath);
      return uri ? { ...photo, sessionUri: uri } : photo;
    });
    const nextDraft: Draft = {
      id: entry.id,
      text: entry.text,
      key: missingCount ? communityRequestKey() : entry.key,
      photos: validPhotos,
      visibility: entry.visibility,
      mentions: entry.mentions,
    };
    setDraft(nextDraft);
    setDirty(false);
    setBoxOpen(false);
    setSwitchTarget(undefined);
    if (missingCount > 0) {
      const updated = await repo.saveDraftToBox({ ...entry, key: nextDraft.key, photos: sanitizeDraftPhotos(validPhotos) }, false, { remove: removeMedia }).catch(() => undefined);
      if (!alive.current || !current()) return false;
      if (!updated) {
        setDirty(true);
        setToast("失效图片已跳过，请重新保存草稿");
        return false;
      } else {
        setDraftBox(updated);
        setToast("已自动清理失效的草稿图片");
      }
    }
    return true;
  }

  function openSaved(entry: SavedPostDraft) {
    if (pending.current || picking.current) return;
    if (store.isOptimisticPostPending("optimistic-" + entry.key)) {
      setToast("这篇动态正在发布。");
      return;
    }
    if (hasContent && dirty) {
      setBoxOpen(false);
      setSwitchTarget(entry);
      return;
    }
    pending.current = true;
    void applySavedDraft(entry).finally(() => { pending.current = false; });
  }

  async function confirmSwitch(saveCurrent: boolean) {
    const target = switchTarget;
    if (!target || pending.current || picking.current) return;
    pending.current = true;
    setSaving(true);
    try {
      if (saveCurrent && draft && hasContent) {
        const savedList = await repo.saveDraftToBox(toSaved(draft), true, { remove: removeMedia });
        if (alive.current) setDraftBox(savedList);
      } else {
        await persist(undefined);
        await repo.cleanup(photos, removeMedia).catch(() => undefined);
      }
      if (target.id !== draft?.id || !saveCurrent) {
        if (await applySavedDraft(target) === false) return;
      } else {
        setSwitchTarget(undefined);
        setBoxOpen(false);
        setDirty(false);
      }
      if (alive.current && saveCurrent) setToast("原草稿已保存");
    } catch (error) {
      if (alive.current) setToast(error instanceof DraftCapacityError ? error.message : "切换草稿失败，请重试");
    } finally {
      pending.current = false;
      if (alive.current) setSaving(false);
    }
  }

  /** `dismiss` closes the box, and the question is asked when it is gone. */
  function askDelete(entry: SavedPostDraft, dismiss: (after: () => void) => void) {
    if (pending.current || picking.current) return;
    const current = store.ticket();
    dismiss(() => { if (alive.current && current()) setDeleteTarget(entry); });
  }

  function cancelDelete() {
    if (pending.current) return;
    setDeleteTarget(undefined);
    if (Platform.OS === "ios") reopenBox.current = true;
    else setBoxOpen(true);
  }

  async function confirmDelete() {
    if (!deleteTarget || pending.current || picking.current) return;
    if (store.isOptimisticPostPending("optimistic-" + deleteTarget.key)) {
      setDeleteTarget(undefined);
      setToast("这篇动态正在发布。");
      return;
    }
    const current = store.ticket();
    pending.current = true;
    setSaving(true);
    try {
      const result = await repo.deleteDraftFromBox(deleteTarget, draft?.photos ?? [], removeMedia);
      if (!alive.current || !current()) return;
      setDraftBox(result.rows);
      if (!result.deleted) setToast("草稿已变更，未执行删除。");
      // What is still open here is kept nowhere now: leaving asks about it, and clears its pictures.
      else if (deleteTarget.id === draft?.id) setDirty(true);
    } catch {
      if (alive.current && current()) setToast("草稿删除失败，请重试");
    } finally {
      pending.current = false;
      if (alive.current) {
        setSaving(false);
        setDeleteTarget(undefined);
      }
    }
  }

  return {
    boxOpen, setBoxOpen, openSaved,
    switchTarget, confirmSwitch, cancelSwitch: () => setSwitchTarget(undefined),
    deleteTarget, askDelete, cancelDelete, confirmDelete,
    /** The question about deleting is gone: on iOS the box could not be opened under it. */
    deleteClosed() {
      if (reopenBox.current) setBoxOpen(true);
      reopenBox.current = false;
    },
    closing, setClosing, exit, exitError, setExitError,
  };
}
