import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import type { ActorContext, CommunityProfile, PostVisibility } from "../../../../contracts/community";
import { findMedia, keepMedia, removeMedia } from "../../album/mediaFiles";
import { communityRequestKey } from "../../utils/keys";
import type { CommunityClient } from "../client";
import { draftRepository, sanitizeDraftPhotos, type DraftPhoto, type SavedPostDraft } from "../draftBox";
import { preparePostImage } from "../imagePrep";
import type { PostStore } from "../postReactionStore";
import { POST_VISIBILITIES } from "../privacy-preferences";
import { IdentityRequestGuard } from "../request-scope";
import { hasDraftContent, MAX_PHOTOS, readDraftPhotos, readMentions, type Draft } from "./draft-content";

/**
 * The post that is being written, and the drafts that are kept: every change goes to the phone at once. One thing at a time:
 * while `pending` or `picking` is set nothing else touches the draft. `alive`: the page is still there to hear of it.
 */
export function usePostDraft({ store, client, viewer, ownerId, defaultVisibility, initialTopic, initialAuthor, author, setError, setToast }: {
  store: PostStore;
  client: CommunityClient;
  viewer: ActorContext;
  ownerId: string;
  defaultVisibility: PostVisibility;
  initialTopic?: string;
  initialAuthor?: CommunityProfile;
  author?: CommunityProfile;
  setError: (message: string) => void;
  setToast: (message: string) => void;
}) {
  const storageKey = `companion:post-draft:v1:${ownerId}:${viewer.kind}:${viewer.id}`;
  const boxKey = `companion:post-drafts:v2:${ownerId}:${viewer.kind}:${viewer.id}`;
  const repo = draftRepository(AsyncStorage, ownerId, boxKey, storageKey, client.deletePostMedia);
  const [draft, setDraft] = useState<Draft>();
  const [draftBox, setDraftBox] = useState<SavedPostDraft[]>([]);
  const [dirty, setDirty] = useState(false);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const picking = useRef(false);
  const pending = useRef(false);
  const alive = useRef(false);
  const initializedScope = useRef<string | undefined>(undefined);
  const guard = useRef(new IdentityRequestGuard(viewer));
  const photos = draft?.photos ?? [];

  useEffect(() => {
    alive.current = true;
    const scopeKey = `${ownerId}:${viewer.kind}:${viewer.id}`;
    const identityChanged = guard.current.syncIdentity(viewer);
    if (initializedScope.current === scopeKey && !identityChanged && !loadFailed) {
      return () => { alive.current = false; };
    }
    const current = guard.current.begin(viewer);
    if (identityChanged) {
      setDraft(undefined);
      setDraftBox([]);
    }
    setLoadFailed(false);
    const empty = (): Draft => ({
      id: `draft-${communityRequestKey()}`,
      text: initialTopic ? "#" + initialTopic + " " : "",
      key: communityRequestKey(),
      photos: [],
      visibility: defaultVisibility,
      mentions: [],
    });
    const fallbackLabel = (initialAuthor?.id === viewer.id ? initialAuthor.displayName : undefined)
      || (viewer.kind === "OWNER" ? "用户" : "家机");

    setDirty(false);
    void repo.loadDraftBox({
      readPhotos: readDraftPhotos,
      readMentions,
      allowedVisibilities: POST_VISIBILITIES,
      defaultAccountLabel: fallbackLabel,
    }).then(loaded => {
      if (!alive.current || !current()) return;
      initializedScope.current = scopeKey;
      setDraftBox(loaded);
      setDraft(empty());
    }).catch(() => {
      if (alive.current && current()) setLoadFailed(true);
    });

    return () => { alive.current = false; guard.current.invalidate(); };
  }, [loadAttempt, boxKey, storageKey, client, ownerId, viewer.kind, viewer.id, defaultVisibility]);

  useEffect(() => store.subscribePrependedPosts((_, event) => {
    if (event.type === "replace") {
      setDraftBox(rows => rows.filter(row => "optimistic-" + row.key !== event.tempId));
    }
  }), [store]);

  function persist(next?: Draft) {
    return repo.persist(next && hasDraftContent(next, defaultVisibility) ? next : undefined);
  }

  function edit(options: Partial<Pick<Draft, "text" | "visibility" | "mentions">>) {
    if (!draft || pending.current || picking.current) return;
    const next = { ...draft, ...options, key: communityRequestKey() };
    setDraft(next);
    setDirty(true);
    void persist(next).catch(() => { if (alive.current) setError("草稿未保存，请保留页面再试。"); });
  }

  async function pickPhotos(camera: boolean) {
    if (!draft || !client.uploadPostMedia || pending.current || picking.current || photos.length >= MAX_PHOTOS) return;
    picking.current = true;
    setIsUploadingMedia(true);
    setError("");
    const added: DraftPhoto[] = [];
    try {
      if (camera && Platform.OS !== "web" && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        if (alive.current) setToast("请允许相机权限，或从相册选择。");
        return;
      }
      const available = MAX_PHOTOS - photos.length;
      const result = camera
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ["images"],
            quality: 0.72,
            preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ["images"],
            allowsMultipleSelection: true,
            selectionLimit: available,
            quality: 0.72,
            preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
          });
      if (!alive.current || result.canceled) return;
      for (const asset of result.assets.slice(0, available)) {
        const prepared = await preparePostImage(asset);
        const localPath = `post-${communityRequestKey()}.${prepared.ext}`;
        try {
          await keepMedia(localPath, prepared.previewUri);
        } finally {
          prepared.revokePreview?.();
        }
        const persistedUri = Platform.OS === "web" ? undefined : await findMedia(localPath);
        added.push({
          localPath,
          contentType: prepared.contentType,
          ext: prepared.ext,
          width: prepared.width,
          height: prepared.height,
          ...(persistedUri ? { sessionUri: persistedUri } : {}),
        });
      }
      if (!alive.current) { await Promise.allSettled(added.map(item => removeMedia(item.localPath))); return; }
      const next = { ...draft, key: communityRequestKey(), photos: [...photos, ...added] };
      await persist(next);
      if (alive.current) {
        setDraft(next);
        if (added.length > 0) setDirty(true);
      }
    } catch (err) {
      await repo.cleanup(added, removeMedia).catch(() => undefined);
      if (alive.current) {
        const msg = err instanceof Error && /[\u4e00-\u9fa5]/.test(err.message)
          ? err.message
          : "照片没能存到本机草稿，请再试一次。";
        setToast(msg);
      }
    } finally {
      picking.current = false;
      if (alive.current) setIsUploadingMedia(false);
    }
  }

  async function removePhoto(localPath: string) {
    if (!draft || pending.current || picking.current) return;
    const target = photos.find(photo => photo.localPath === localPath);
    pending.current = true;
    setSaving(true);
    try {
      const next = { ...draft, key: communityRequestKey(), photos: photos.filter(photo => photo.localPath !== localPath) };
      await persist(next);
      if (alive.current) {
        setDraft(next);
        setDirty(true);
      }
      if (target) await repo.cleanup([target], removeMedia).catch(() => undefined);
    } catch { if (alive.current) setError("照片未移除，请重试。"); }
    finally { pending.current = false; if (alive.current) setSaving(false); }
  }

  return {
    draft, setDraft, photos, hasContent: hasDraftContent(draft, defaultVisibility), dirty, setDirty,
    draftBox, setDraftBox, repo, persist, edit, pickPhotos, removePhoto,
    loadFailed, loadAgain: () => setLoadAttempt(value => value + 1),
    /** Photos are being chosen and made smaller. */
    isUploadingMedia,
    /** The draft is being kept, changed or thrown away. */
    saving, setSaving,
    picking, pending, alive, guard,
    /** The draft as it goes into the box. */
    toSaved: (source: Draft): SavedPostDraft => ({
      id: source.id,
      text: source.text,
      key: source.key,
      photos: sanitizeDraftPhotos(source.photos),
      visibility: source.visibility,
      mentions: source.mentions,
      updatedAt: new Date().toISOString(),
      accountLabel: author?.displayName || initialAuthor?.displayName || (viewer.kind === "OWNER" ? "我的账号" : "我的家机"),
    }),
  };
}

export type PostDraft = ReturnType<typeof usePostDraft>;
