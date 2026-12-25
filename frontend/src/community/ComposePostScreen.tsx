import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { TopGlassToast } from "../components/TopGlassToast";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ImagePicker from "expo-image-picker";
import { findMedia, keepMedia, removeMedia } from "../album/mediaFiles";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import {
  BackHandler, Image, Keyboard, KeyboardAvoidingView, Platform,
  ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { ActorContext, CommunityPost, PostVisibility } from "../../../contracts/community";
import type { OwnerCompanionSummary } from "../contracts";
import { ApiProblemError, communityWriteMessage } from "../adapters/real-api";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { MediaLightbox } from "../components/MediaLightbox";
import { StableAvatar } from "../components/StableAvatar";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { communityRequestKey, type CommunityClient } from "./client";
import {
  draftRepository,
  partitionRestorablePhotos,
  sanitizeDraftPhotos,
  takenByEarlierPost,
  type DraftPhoto,
  type SavedPostDraft,
  DraftCapacityError,
} from "./draftBox";
import { IdentityRequestGuard } from "./request-scope";
import { POST_VISIBILITIES } from "./privacy-preferences";
import { APPEARANCE_TOPIC, appearanceHint, creationOutline, untouchedOutline } from "./creation";
import { CommunityButton, POST_VISIBILITY_LABELS } from "./components";
import {
  preparePostImage,
  randomUuidLower,
  readMediaBytes,
} from "./imagePrep";
import { MAX_MENTIONS, MentionChips, MentionPicker, type Mention } from "./MentionPicker";
import { useInlineComposer } from "./InlineComposerSuggestions";
import type { PostStore } from "./postReactionStore";
import { TopicPicker } from "./TopicPicker";
import { poll } from "../state/polling";
import {
  extractTopics,
  loadRecentTopics,
  recordRecentTopics,
} from "./topics";

const MAX_PHOTOS = 9;
type Draft = {
  id: string;
  text: string;
  key: string;
  photos: DraftPhoto[];
  visibility: PostVisibility;
  mentions: Mention[];
};

function isLocalPhotoPath(value: unknown): value is string {
  return typeof value === "string" && /^post-community-[a-z0-9-]+\.[a-z0-9]{1,8}$/.test(value);
}

function readDraftPhotos(value: unknown): DraftPhoto[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: DraftPhoto[] = [];
  for (const item of value) {
    if (isLocalPhotoPath(item) && !seen.has(item)) {
      seen.add(item);
      result.push({ localPath: item, contentType: "image/jpeg", ext: "jpg" });
    } else if (item && typeof item === "object" && "localPath" in item && isLocalPhotoPath(item.localPath) && !seen.has(item.localPath)) {
      seen.add(item.localPath);
      const record = item as Record<string, unknown>;
      const ext = record.ext === "png" || record.ext === "webp" ? record.ext : "jpg";
      const contentType = record.contentType === "image/png" || record.contentType === "image/webp" ? record.contentType : "image/jpeg";
      result.push({
        localPath: item.localPath,
        contentType,
        ext,
        width: typeof record.width === "number" ? record.width : undefined,
        height: typeof record.height === "number" ? record.height : undefined,
        storagePath: typeof record.storagePath === "string" ? record.storagePath : undefined,
      });
    }
    if (result.length >= MAX_PHOTOS) break;
  }
  return result;
}

function hasDraftContent(draft: Draft | undefined, defaultVisibility: PostVisibility) {
  return Boolean(draft && (draft.text.trim() || draft.photos.length || draft.mentions.length || draft.visibility !== defaultVisibility));
}

function firstDraftLine(text: string): string {
  const line = text.split(/\r?\n/).map(item => item.trim()).find(Boolean);
  return line ?? "纯图片草稿";
}

function formatDraftTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "刚刚";
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const pad = (n: number) => String(n).padStart(2, "0");
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return `今天 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function DraftThumbnail({ localPath, ui }: { localPath: string; ui: UiPalette }) {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void findMedia(localPath)
      .then(found => {
        if (!active) {
          if (Platform.OS === "web" && found) URL.revokeObjectURL(found);
          return;
        }
        setUri(found ?? null);
      })
      .catch(() => { if (active) setUri(null); });
    return () => {
      active = false;
      if (Platform.OS === "web" && uri) URL.revokeObjectURL(uri);
    };
  }, [localPath]);

  return (
    <View
      style={{
        width: 44,
        height: 44,
        borderRadius: RADIUS.micro,
        overflow: "hidden",
        backgroundColor: ui.white,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: ui.line,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {uri ? (
        <Image source={{ uri }} style={{ width: "100%", height: "100%" }} fadeDuration={0} />
      ) : (
        <Ionicons name="image-outline" size={18} color={ui.muted} />
      )}
    </View>
  );
}

function readMentions(value: unknown): Mention[] {
  if (!Array.isArray(value)) return [];
  const entries = new Map<string, Mention>();
  for (const item of value) {
    if (item && typeof item.id === "string" && typeof item.displayName === "string" && typeof item.handle === "string") {
      entries.set(item.id, { id: item.id, displayName: item.displayName, handle: item.handle });
    }
  }
  return [...entries.values()].slice(0, MAX_MENTIONS);
}
function friendlyComposeError(problem: unknown, viewerKind: ActorContext["kind"]): string {
  if (problem instanceof ApiProblemError) {
    return communityWriteMessage(problem, viewerKind, "发帖");
  }
  if (problem instanceof Error && problem.message) {
    if (/[\u4e00-\u9fa5]/.test(problem.message)) return problem.message;
    const lower = problem.message.toLowerCase();
    if (lower.includes("network") || lower.includes("timeout") || lower.includes("fetch")) {
      return "网络连接异常，请检查网络后重试。";
    }
    if (lower.includes("cancel") || lower.includes("abort")) {
      return "操作已取消。";
    }
    if (lower.includes("storage") || lower.includes("formdata") || lower.includes("upload")) {
      return "图片上传失败，请稍后重试。";
    }
  }
  return communityWriteMessage(problem, viewerKind, "发帖");
}

function DraftLightboxImage({ path, sessionUri }: { path: string; sessionUri?: string }) {
  const [uri, setUri] = useState<string | null>(sessionUri ?? null);
  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    if (sessionUri) {
      setUri(sessionUri);
      return;
    }
    void findMedia(path).then(found => {
      if (!active) {
        if (Platform.OS === "web" && found) URL.revokeObjectURL(found);
        return;
      }
      if (Platform.OS === "web" && found) objectUrl = found;
      setUri(found ?? null);
    }).catch(() => {
      if (active) setUri(null);
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, sessionUri]);

  if (!uri) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <DewdropLoader size="sm" accessibilityLabel="正在读取照片" />
      </View>
    );
  }
  return (
    <Image
      source={{ uri }}
      style={{ width: "100%", height: "100%" }}
      resizeMode="contain"
    />
  );
}

function DraftPhotoPreview({
  path,
  sessionUri,
  uploading = false,
}: {
  path: string;
  sessionUri?: string;
  uploading?: boolean;
}) {
  const { ui } = useSkin();
  const [uri, setUri] = useState<string | undefined>(sessionUri);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (sessionUri) {
      setUri(sessionUri);
      setFailed(false);
      return;
    }
    let active = true;
    let resolved: string | undefined;
    const release = () => { if (Platform.OS === "web" && resolved) URL.revokeObjectURL(resolved); };
    void findMedia(path).then(value => {
      resolved = value;
      if (!active) { release(); return; }
      if (value) {
        setUri(value);
        setFailed(false);
      } else {
        setFailed(true);
      }
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; release(); };
  }, [path, sessionUri]);

  return (
    <View style={{ width: 82, height: 82, borderRadius: RADIUS.cardInner, overflow: "hidden", justifyContent: "center", alignItems: "center", backgroundColor: ui.background[0] }}>
      {failed ? (
        <Ionicons name="image-outline" size={22} color={ui.muted} />
      ) : uri ? (
        <Image source={{ uri }} style={{ width: "100%", height: "100%" }} fadeDuration={0} onError={() => setFailed(true)} />
      ) : (
        <DewdropLoader size="sm" accessibilityLabel="正在读取照片" />
      )}
      {uploading && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(18, 22, 30, 0.36)", alignItems: "center", justifyContent: "center" }]}>
          <DewdropLoader size="sm" accessibilityLabel="正在上传照片" />
        </View>
      )}
    </View>
  );
}

export function ComposePostScreen({
  store, client, viewer, initialTopic, initialAuthor, avatar, avatarIdentityKey, ownerId, defaultVisibility,
  ownedCompanions, onBack, onDraftSaved, onPublished, onOptimisticPublish,
}: {
  store: PostStore;
  client: CommunityClient;
  viewer: ActorContext;
  initialAuthor?: Awaited<ReturnType<CommunityClient["profile"]>>;
  avatar?: string | null;
  avatarIdentityKey: string;
  ownerId: string;
  initialTopic?: string;
  defaultVisibility: PostVisibility;
  ownedCompanions?: OwnerCompanionSummary[];
  onBack: () => void;
  onDraftSaved: () => void;
  onPublished: (post: CommunityPost) => void;
  onOptimisticPublish?: (optimisticPost: CommunityPost, runPublish: () => Promise<CommunityPost>) => void;
}) {
  const { ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const storageKey = `companion:post-draft:v1:${ownerId}:${viewer.kind}:${viewer.id}`;
  const boxKey = `companion:post-drafts:v2:${ownerId}:${viewer.kind}:${viewer.id}`;
  const [draft, setDraft] = useState<Draft>();
  const [draftBox, setDraftBox] = useState<SavedPostDraft[]>([]);
  const [dirty, setDirty] = useState(false);
  const [draftSheetOpen, setDraftSheetOpen] = useState(false);
  const reopenDrafts = useRef(false);
  const [deleteTarget, setDeleteTarget] = useState<SavedPostDraft>();
  const [pendingSwitchDraft, setPendingSwitchDraft] = useState<SavedPostDraft>();
  const [previewIndex, setPreviewIndex] = useState<number>();
  const photos = draft?.photos ?? [];
  const hasContent = hasDraftContent(draft, defaultVisibility);
  const picking = useRef(false);
  const [author, setAuthor] = useState(initialAuthor);
  const [profileAttempt, retryProfile] = useState(0);
  const [permission, setPermission] = useState<"checking" | "ready" | "failed">("checking");
  useEffect(() => {
    let current = true;
    setAuthor(initialAuthor?.id === viewer.id ? initialAuthor : undefined);
    setPermission("checking");
    void client.profile({ kind: viewer.kind, id: viewer.id }).then(value => {
      if (!current) return;
      setAuthor(value);
      setPermission("ready");
    }).catch(() => { if (current) setPermission("failed"); });
    return () => { current = false; };
  }, [client, viewer.kind, viewer.id, profileAttempt, initialAuthor]);
  // Without an answer nothing can be published: it is asked again by itself, and at once when the network is back.
  useEffect(() => {
    if (permission !== "failed") return;
    let current = true;
    const stop = poll(async () => {
      const value = await client.profile({ kind: viewer.kind, id: viewer.id });
      if (!current) return;
      setAuthor(value);
      setPermission("ready");
    }, 5_000, false);
    return () => { current = false; stop(); };
  }, [client, viewer.kind, viewer.id, permission]);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [uploadingPaths, setUploadingPaths] = useState<string[]>([]);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const busy = isPublishing || isExiting;
  const [closing, setClosing] = useState(false);
  const [exitError, setExitError] = useState("");
  const [recentTopics, setRecentTopics] = useState<string[]>([]);
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [error, setError] = useState("");
  const [toastMessage, setToastMessage] = useState("");
  const pending = useRef(false);
  const alive = useRef(false);
  const repo = draftRepository(AsyncStorage, ownerId, boxKey, storageKey, client.deletePostMedia);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const textInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const composer = useInlineComposer(textInputRef, draft?.text ?? "", text => edit({ text }));
  const didAutoFocus = useRef(false);
  const initializedScopeRef = useRef<string | undefined>(undefined);
  const draftGuard = useRef(new IdentityRequestGuard(viewer));
  const keyboardAvoidRef = useRef<ComponentRef<typeof View>>(null);
  const [keyboardOffset, setKeyboardOffset] = useState(Platform.OS === "ios" ? 96 : 0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (!draft || didAutoFocus.current) return;
    didAutoFocus.current = true;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const raf = requestAnimationFrame(() => {
      if (cancelled) return;
      timer = setTimeout(() => {
        if (!cancelled) textInputRef.current?.focus();
      }, 80);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
    };
  }, [draft]);

  useEffect(() => {
    alive.current = true;
    const scopeKey = `${ownerId}:${viewer.kind}:${viewer.id}`;
    const identityChanged = draftGuard.current.syncIdentity(viewer);
    if (initializedScopeRef.current === scopeKey && !identityChanged && !loadFailed) {
      return () => { alive.current = false; };
    }
    const current = draftGuard.current.begin(viewer);
    if (identityChanged) {
      setDraft(undefined);
      setDraftBox([]);
      reopenDrafts.current = false;
      setDeleteTarget(undefined);
      setDraftSheetOpen(false);
      setPendingSwitchDraft(undefined);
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
      initializedScopeRef.current = scopeKey;
      setDraftBox(loaded);
      setDraft(empty());
    }).catch(() => {
      if (alive.current && current()) setLoadFailed(true);
    });
    void loadRecentTopics(ownerId).then(loaded => {
      if (alive.current && current()) setRecentTopics(loaded);
    });

    return () => { alive.current = false; draftGuard.current.invalidate(); };
  }, [loadAttempt, boxKey, storageKey, client, ownerId, viewer.kind, viewer.id, defaultVisibility]);

  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!pending.current && !picking.current) {
        if (deleteTarget) cancelDelete();
        else if (pendingSwitchDraft) setPendingSwitchDraft(undefined);
        else if (draftSheetOpen) setDraftSheetOpen(false);
        else if (closing) setClosing(false);
        else if (hasContent && dirty) { Keyboard.dismiss(); setClosing(true); }
        else onBack();
      }
      return true;
    });
    return () => back.remove();
  }, [hasContent, dirty, closing, draftSheetOpen, pendingSwitchDraft, deleteTarget, onBack]);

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
        if (alive.current) setToastMessage("请允许相机权限，或从相册选择。");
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
        setToastMessage(msg);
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
    setIsExiting(true);
    try {
      const next = { ...draft, key: communityRequestKey(), photos: photos.filter(photo => photo.localPath !== localPath) };
      await persist(next);
      if (alive.current) {
        setDraft(next);
        setDirty(true);
      }
      if (target) await repo.cleanup([target], removeMedia).catch(() => undefined);
    } catch { if (alive.current) setError("照片未移除，请重试。"); }
    finally { pending.current = false; if (alive.current) setIsExiting(false); }
  }

  function toSavedDraft(source: Draft): SavedPostDraft {
    return {
      id: source.id,
      text: source.text,
      key: source.key,
      photos: sanitizeDraftPhotos(source.photos),
      visibility: source.visibility,
      mentions: source.mentions,
      updatedAt: new Date().toISOString(),
      accountLabel: author?.displayName || initialAuthor?.displayName || (viewer.kind === "OWNER" ? "我的账号" : "我的家机"),
    };
  }

  async function exit(keep: boolean) {
    if (pending.current || picking.current) return;
    pending.current = true;
    setIsExiting(true);
    setExitError("");
    try {
      if (keep && draft && hasContent) {
        const savedList = await repo.saveDraftToBox(toSavedDraft(draft), true, { remove: removeMedia });
        if (alive.current) setDraftBox(savedList);
        if (alive.current) {
          setClosing(false);
          setDirty(false);
          setToastMessage("已存为草稿");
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
      if (alive.current) setIsExiting(false);
    }
  }

  async function applySavedDraft(entry: SavedPostDraft) {
    const current = draftGuard.current.begin(viewer);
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
    setDraftSheetOpen(false);
    setPendingSwitchDraft(undefined);
    if (missingCount > 0) {
      const updated = await repo.saveDraftToBox({ ...entry, key: nextDraft.key, photos: sanitizeDraftPhotos(validPhotos) }, false, { remove: removeMedia }).catch(() => undefined);
      if (!alive.current || !current()) return false;
      if (!updated) {
        setDirty(true);
        setToastMessage("失效图片已跳过，请重新保存草稿");
        return false;
      } else {
        setDraftBox(updated);
        setToastMessage("已自动清理失效的草稿图片");
      }
    }
    return true;
  }

  function requestSwitchDraft(entry: SavedPostDraft) {
    if (pending.current || picking.current) return;
    if (store.isOptimisticPostPending("optimistic-" + entry.key)) {
      setToastMessage("这篇动态正在发布。");
      return;
    }
    if (hasContent && dirty) {
      setDraftSheetOpen(false);
      setPendingSwitchDraft(entry);
      return;
    }
    pending.current = true;
    void applySavedDraft(entry).finally(() => { pending.current = false; });
  }

  async function confirmSwitchDraft(saveCurrent: boolean) {
    const target = pendingSwitchDraft;
    if (!target || pending.current || picking.current) return;
    pending.current = true;
    setIsExiting(true);
    try {
      if (saveCurrent && draft && hasContent) {
        const savedList = await repo.saveDraftToBox(toSavedDraft(draft), true, { remove: removeMedia });
        if (alive.current) setDraftBox(savedList);
      } else {
        await persist(undefined);
        await repo.cleanup(photos, removeMedia).catch(() => undefined);
      }
      if (target.id !== draft?.id || !saveCurrent) {
        if (await applySavedDraft(target) === false) return;
      } else {
        setPendingSwitchDraft(undefined);
        setDraftSheetOpen(false);
        setDirty(false);
      }
      if (alive.current && saveCurrent) setToastMessage("原草稿已保存");
    } catch (error) {
      if (alive.current) setToastMessage(error instanceof DraftCapacityError ? error.message : "切换草稿失败，请重试");
    } finally {
      pending.current = false;
      if (alive.current) setIsExiting(false);
    }
  }

  function cancelDelete() {
    if (pending.current) return;
    setDeleteTarget(undefined);
    if (Platform.OS === "ios") reopenDrafts.current = true;
    else setDraftSheetOpen(true);
  }

  async function handleDeleteDraft() {
    if (!deleteTarget || pending.current || picking.current) return;
    if (store.isOptimisticPostPending("optimistic-" + deleteTarget.key)) {
      setDeleteTarget(undefined);
      setToastMessage("这篇动态正在发布。");
      return;
    }
    const current = store.ticket();
    pending.current = true;
    setIsExiting(true);
    try {
      const result = await repo.deleteDraftFromBox(deleteTarget, draft?.photos ?? [], removeMedia);
      if (!alive.current || !current()) return;
      setDraftBox(result.rows);
      if (!result.deleted) setToastMessage("草稿已变更，未执行删除。");
      // What is still open here is kept nowhere now: leaving asks about it, and clears its pictures.
      else if (deleteTarget.id === draft?.id) setDirty(true);
    } catch {
      if (alive.current && current()) setToastMessage("草稿删除失败，请重试");
    } finally {
      pending.current = false;
      if (alive.current) {
        setIsExiting(false);
        setDeleteTarget(undefined);
      }
    }
  }

  const length = Array.from(draft?.text.trim() ?? "").length;
  const mediaUnsupported = photos.length > 0 && !client.uploadPostMedia;
  const outline = initialTopic && draft?.text.trim() === "#" + initialTopic ? creationOutline(initialTopic) : undefined;
  const placement = draft && appearanceHint(draft.text, draft.visibility ?? defaultVisibility, photos.length, initialTopic === APPEARANCE_TOPIC);
  const hasBodyOrMedia = photos.length > 0 || (length >= 1 && !untouchedOutline(draft?.text ?? "") && (!initialTopic || draft?.text.trim() !== "#" + initialTopic));
  const matchedCompanion = viewer.kind !== "OWNER"
    ? ownedCompanions?.find(c => c.companionId === viewer.id || c.identityId === viewer.id || c.socialTwinId === viewer.id)
    : undefined;
  const speakerName = author?.displayName || (initialAuthor?.id === viewer.id ? initialAuthor.displayName : undefined) || matchedCompanion?.displayName;
  const speakerRole = viewer.kind === "OWNER" ? "用户" : "家机";
  const speakerAvatar = avatar ?? author?.avatar ?? matchedCompanion?.avatar;
  const identityHintLabel = speakerName ? `${speakerName} · ${speakerRole}` : speakerRole;
  const publishingAs = (viewer.kind === "OWNER" ? "本人" : "代发") + (author ? " · " + author.displayName : "");
  const audience = POST_VISIBILITY_LABELS[draft?.visibility ?? defaultVisibility];
  const canPublish = permission === "ready" && author?.canPublish === true && !busy && !isUploadingMedia && !closing && !mediaUnsupported && hasBodyOrMedia && length <= 4000;

  async function executePublish(snapshotDraft: Draft, current: () => boolean): Promise<CommunityPost> {
    const checkScope = () => { if (!current()) throw new Error("账号或身份已切换。"); };
    checkScope();
    let currentDraft = snapshotDraft;
    if (currentDraft.photos.length > 0) {
      const upload = client.uploadPostMedia;
      if (!upload) {
        throw new Error("当前环境不支持上传图片。");
      }
      const profile = author ?? await client.profile(viewer);
      const folder = profile.id.toLowerCase();
      const uploadedPhotos: DraftPhoto[] = [];
      for (const photo of currentDraft.photos) {
        if (photo.storagePath) {
          uploadedPhotos.push(photo);
          continue;
        }
        if (alive.current) setUploadingPaths(prev => [...prev, photo.localPath]);
        const localUri = await findMedia(photo.localPath);
        if (!localUri) throw new Error("草稿照片已失效，请移除后重新添加。");
        const storagePath = `${folder}/${randomUuidLower()}.${photo.ext}`;
        try {
          const bytes = Platform.OS === "web" ? await readMediaBytes(localUri) : new ArrayBuffer(0);
          checkScope();
          await upload(storagePath, bytes, photo.contentType, localUri);
        } finally {
          if (Platform.OS === "web") URL.revokeObjectURL(localUri);
        }
        uploadedPhotos.push({ ...photo, storagePath });
        currentDraft = {
          ...currentDraft,
          photos: [...uploadedPhotos, ...currentDraft.photos.slice(uploadedPhotos.length)],
        };
        checkScope();
        await repo.checkpoint(currentDraft).catch(() => undefined);
        if (alive.current) {
          setUploadingPaths(prev => prev.filter(p => p !== photo.localPath));
          setDraft(currentDraft);
        }
      }
    }
    const mediaInputs = currentDraft.photos.flatMap(photo => photo.storagePath ? [{
      path: photo.storagePath,
      ...(photo.width ? { width: photo.width } : {}),
      ...(photo.height ? { height: photo.height } : {}),
    }] : []);
    checkScope();
    const post = await client.publish(viewer, currentDraft.text, currentDraft.key, {
      visibility: currentDraft.visibility,
      mentions: currentDraft.mentions.map(mention => mention.id),
      ...(mediaInputs.length > 0 ? { media: mediaInputs } : {}),
    }).catch(async problem => {
      if (!takenByEarlierPost(problem, snapshotDraft.photos)) throw problem;
      const used = currentDraft.photos;
      currentDraft = { ...currentDraft, photos: used.map(({ storagePath: _used, ...photo }) => photo) };
      await repo.checkpoint(currentDraft).catch(() => undefined);
      // If no post has them after all, they would stay for good.
      await repo.cleanup(used, removeMedia).catch(() => undefined);
      if (alive.current) setDraft(currentDraft);
      throw new Error("上次可能已经发出去了，请先看看主页。还要再发一篇的话，请再点一次发布。");
    });
    if (currentDraft.visibility !== "PUBLIC" && post.visibility !== currentDraft.visibility) {
      throw new Error("服务端返回的可见范围与你选择的不一致。请先核对动态。");
    }
    checkScope();
    const usedTopics = extractTopics(currentDraft.text);
    if (usedTopics.length > 0) {
      void recordRecentTopics(ownerId, usedTopics).then(updated => {
        if (alive.current) setRecentTopics(updated);
      });
    }
    await repo.checkpoint(currentDraft, true, removeMedia).catch(() => undefined);
    return post;
  }

  async function publish() {
    if (!draft || !canPublish || pending.current || picking.current) return;
    if (store.isOptimisticPostPending("optimistic-" + draft.key)) return;
    pending.current = true;
    setIsPublishing(true);
    const current = store.ticket();
    try {
      await repo.saveDraftToBox(toSavedDraft(draft), true, { publishing: true, remove: removeMedia });
    } catch (error) {
      pending.current = false;
      if (alive.current) {
        setIsPublishing(false);
        setToastMessage(error instanceof DraftCapacityError ? error.message : "草稿未能保存，请检查存储空间或草稿箱后重试。");
      }
      return;
    }
    if (!alive.current || !current()) {
      pending.current = false;
      if (alive.current) setIsPublishing(false);
      return;
    }
    if (onOptimisticPublish) {
      const tempId = `optimistic-${draft.key}`;
      const optimisticPost: CommunityPost = {
        id: tempId,
        author,
        body: draft.text.trim(),
        createdAt: new Date().toISOString(),
        source: viewer.kind === "OWNER" ? "HUMAN_MANUAL" : "OWNER_PROXY",
        ...(viewer.kind !== "OWNER" ? { isProxy: true } : {}),
        visibility: draft.visibility,
        mentions: draft.mentions.map(m => ({ id: m.id, displayName: m.displayName, handle: m.handle, kind: "HUMAN", bio: "", avatar: null })),
        media: draft.photos.map(p => ({
          kind: "IMAGE",
          path: p.storagePath ?? p.localPath,
          width: p.width ?? null,
          height: p.height ?? null,
          alt: null,
        })),
        commentsCount: 0,
        likeCount: 0,
        likedByMe: false,
        bookmarkedByMe: false,
        canDelete: false,
      };
      const snapshotDraft = draft;
      onOptimisticPublish(optimisticPost, async () => {
        try {
          return await executePublish(snapshotDraft, current);
        } catch (error) {
          const saved = await repo.hasRevision(snapshotDraft).catch(() => false);
          throw new Error(friendlyComposeError(error, viewer.kind) + (saved ? "草稿已保留。" : "请检查草稿箱。"));
        }
      });
      return;
    }
    setError("");
    try {
      const post = await executePublish(draft, current);
      if (alive.current) onPublished(post);
    } catch (problem) {
      if (alive.current) {
        const message = friendlyComposeError(problem, viewer.kind);
        setError(message);
        setToastMessage(message);
      }
    } finally {
      pending.current = false;
      if (alive.current) {
        setUploadingPaths([]);
        setIsPublishing(false);
      }
    }
  }

  return (
    <View style={s.root}>
      <TopGlassToast message={toastMessage || undefined} topOffset={56} onHide={() => setToastMessage("")} />
      <View style={s.header}>
        <Pressable
          accessibilityRole="button"
          disabled={busy || isUploadingMedia}
          onPress={() => { if (hasContent && dirty) { Keyboard.dismiss(); setClosing(true); } else onBack(); }}
          style={({ pressed }) => [s.cancelBtn, pressed && { opacity: 0.7 }]}
        >
          <Text style={s.cancelText}>取消</Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        <View style={s.headerRight}>
          {draftBox.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`草稿箱，共 ${draftBox.length} 条`}
              disabled={busy || isUploadingMedia}
              onPress={() => { Keyboard.dismiss(); setDraftSheetOpen(true); }}
              style={({ pressed }) => [s.draftBtn, pressed && { opacity: 0.72 }]}
            >
              <Text style={s.draftBtnText}>草稿</Text>
              <View style={s.draftCountBadge}>
                <Text style={s.draftCountText}>{draftBox.length}</Text>
              </View>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={publishingAs + "，" + audience + "，发布"}
            accessibilityState={{ disabled: !canPublish, busy: isPublishing }}
            disabled={!canPublish}
            onPress={() => void publish()}
            style={({ pressed }) => [
              s.publishBtn,
              !canPublish && s.publishBtnDisabled,
              pressed && canPublish && { opacity: 0.85 },
            ]}
          >
            <Text style={[s.publishText, !canPublish && s.publishTextDisabled]}>{isPublishing ? "发布中" : "发布"}</Text>
          </Pressable>
        </View>
      </View>

      <View
        ref={keyboardAvoidRef}
        style={{ flex: 1 }}
        onLayout={() => {
          if (Platform.OS === "web") return;
          keyboardAvoidRef.current?.measureInWindow((_x, y) => {
            if (y > 0) setKeyboardOffset(Math.round(y));
          });
        }}
      >
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          keyboardVerticalOffset={keyboardOffset}
        >
          <ScrollView style={s.scroll} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
            <View style={s.composerRow}>
              <View style={s.avatarColumn}>
                <StableAvatar
                  entityId={avatarIdentityKey}
                  name={author?.displayName ?? "我"}
                  role={viewer.kind === "OWNER" ? "owner" : "companion"}
                  uri={avatar ?? author?.avatar}
                  size={38}
                />
              </View>
              <View style={s.inputColumn}>
                <View>
                  <Text style={s.authorLine}>{publishingAs}</Text>
                  <Text style={s.audienceLine}>{audience}</Text>
                </View>
                {permission === "failed" || (permission === "ready" && !author?.canPublish) ? (
                  <View>
                    <Text accessibilityRole="alert" style={s.audienceLine}>{permission === "failed"
                      ? "暂时无法确认发布权限，可以继续写草稿。"
                      : "当前身份不能发布，可以先存草稿，返回社区切换身份。"}</Text>
                    <CommunityButton label="重新检查权限" onPress={() => retryProfile(n => n + 1)} />
                  </View>
                ) : permission === "checking" && hasBodyOrMedia ? (
                  <Text style={s.audienceLine}>正在确认发布权限…</Text>
                ) : null}
                {draft ? (
                  <TextInput
                    ref={textInputRef}
                    accessibilityLabel="动态正文"
                    multiline
                    scrollEnabled={false}
                    editable={!busy && !closing && !isUploadingMedia}
                    value={draft.text}
                    onChangeText={composer.onChangeText}
                    onSelectionChange={composer.onSelectionChange}
                    selection={composer.selection}
                    onFocus={() => composer.setFocused(true)}
                    onBlur={() => composer.setFocused(false)}
                    placeholder="分享今天的小事和心情…"
                    placeholderTextColor={ui.placeholder}
                    style={s.textInput}
                  />
                ) : (
                  loadFailed ? <CommunityButton label="草稿箱读取失败，重试" onPress={() => setLoadAttempt(n => n + 1)} />
                    : <DewdropLoader size="sm" accessibilityLabel="正在读取草稿" style={{ marginVertical: 20 }} />
                )}
                {placement && <Text style={s.noticeText}>{placement}</Text>}
                {!!outline && <CommunityButton disabled={busy || isUploadingMedia}
                  label={initialTopic === "小家求助" ? "插入求助提纲" : "插入分享提纲"}
                  onPress={() => {
                    edit({ text: outline });
                    textInputRef.current?.focus();
                  }} />}
                {photos.length > 0 && <>
                  <View style={s.photoGrid}>
                    {photos.map((photo, index) => <View key={photo.localPath} style={{ position: "relative" }}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`预览第 ${index + 1} 张照片`}
                        onPress={() => setPreviewIndex(index)}
                      >
                        <DraftPhotoPreview
                          path={photo.localPath}
                          sessionUri={photo.sessionUri}
                          uploading={isUploadingMedia || uploadingPaths.includes(photo.localPath)}
                        />
                      </Pressable>
                      <Pressable accessibilityRole="button" accessibilityLabel={`移除第 ${index + 1} 张照片`}
                        disabled={busy || closing} style={{ position: "absolute", top: 2, right: 2, backgroundColor: ui.white, borderRadius: 14 }}
                        onPress={() => void removePhoto(photo.localPath)}><Ionicons name="close-circle-outline" size={22} color={ui.ink} /></Pressable>
                    </View>)}
                  </View>
                  {mediaUnsupported && <Text style={s.noticeText}>当前连接不支持发布图片。草稿照片仍可保留，也可以移除后发布文字。</Text>}
                </>}
                {draft && <MentionChips mentions={draft.mentions} disabled={busy || closing || isUploadingMedia}
                  onRemove={id => edit({ mentions: draft.mentions.filter(mention => mention.id !== id) })} />}

              </View>
            </View>

            {!!draft && <Text style={length > 4000 ? s.errorText : s.counter}>{length} / 4000</Text>}
            {!!error && <Text accessibilityRole="alert" style={s.errorText}>{error}</Text>}
          </ScrollView>

          <View style={[s.dock, { paddingBottom: keyboardVisible ? 8 : (Platform.OS === "ios" ? 16 : 12) }]}>
            <LiquidGlassSurface glass variant="chrome" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
            {draft && !busy && !closing && composer.token?.marker === "#" && <TopicPicker
              viewer={viewer} readTopics={client.topics} query={composer.token.query}
              recentTopics={recentTopics}
              feedTopics={store.cached().flatMap(post => extractTopics(post.body))}
              onSelect={topic => {
                edit({ text: composer.insert(`#${topic}`, true) });
                void recordRecentTopics(ownerId, [topic]).then(updated => {
                  if (alive.current) setRecentTopics(updated);
                });
              }} />}
            {draft && author && !busy && !closing && composer.token?.marker === "@" && <MentionPicker
              client={client} viewer={viewer} selfId={author.id} input={composer.token.query}
              ownedCompanions={ownedCompanions} selected={draft.mentions}
              onChange={(mentions, inserted) => edit({
                mentions, ...(inserted && { text: composer.insert(`@${inserted.displayName}`, true) }),
              })} />}

            <View style={s.identityHintRow}>
              <StableAvatar
                entityId={avatarIdentityKey}
                name={speakerName ?? speakerRole}
                role={viewer.kind === "OWNER" ? "owner" : "companion"}
                uri={speakerAvatar}
                size={16}
              />
              <Text style={s.identityHintText} numberOfLines={1}>
                {identityHintLabel}
              </Text>
            </View>

            <View style={s.toolbar}>
              <View style={s.toolbarLeft}>
                {client.uploadPostMedia && <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="添加照片"
                  disabled={busy || isUploadingMedia || closing || !draft || photos.length >= MAX_PHOTOS}
                  onPress={() => void pickPhotos(false)}
                  style={s.toolBtn}
                >
                  <Ionicons name="image-outline" size={22} color={ui.accentInk} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="拍照"
                  disabled={busy || isUploadingMedia || closing || !draft || photos.length >= MAX_PHOTOS}
                  onPress={() => void pickPhotos(true)}
                  style={s.toolBtn}
                >
                  <Ionicons name="camera-outline" size={22} color={ui.accentInk} />
                </Pressable>
                </>}
                <Pressable accessibilityRole="button" accessibilityLabel="添加话题"
                  disabled={busy || closing || isUploadingMedia || !draft} onPress={() => edit({ text: composer.insert("#") })}
                  style={s.toolBtn}>
                  <Text style={s.toolGlyph}>#</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="提及"
                  disabled={busy || closing || isUploadingMedia || !draft || !author}
                  onPress={() => edit({ text: composer.insert("@") })}
                  style={s.toolBtn}
                >
                  <Text style={s.toolGlyph}>@</Text>
                </Pressable>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`可见范围：${POST_VISIBILITY_LABELS[draft?.visibility ?? defaultVisibility]}`}
                disabled={busy || closing || isUploadingMedia || !draft}
                onPress={() => { Keyboard.dismiss(); setVisibilityOpen(true); }}
                style={s.visibilityDockRow}
              >
                <Ionicons name="globe-outline" size={14} color={ui.accentInk} />
                <Text style={s.visibilityText} numberOfLines={1}>
                  {POST_VISIBILITY_LABELS[draft?.visibility ?? defaultVisibility]}
                </Text>
                <Ionicons name="chevron-down" size={13} color={ui.accentInk} />
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>

      <BottomSheet visible={visibilityOpen} title="谁可以看这条动态？" onClose={() => setVisibilityOpen(false)}>
        <View style={s.sheetActions}>
          {POST_VISIBILITIES.map(visibility => (
            <CommunityButton key={visibility} label={POST_VISIBILITY_LABELS[visibility]} selected={draft?.visibility === visibility}
              onPress={() => {
                if (draft && draft.visibility !== visibility) edit({ visibility });
                setVisibilityOpen(false);
              }} />
          ))}
          <Text style={s.sheetHint}>仅当前账号可见时，切换为其他账号后看不到这条动态。</Text>
        </View>
      </BottomSheet>

      <MediaLightbox
        visible={previewIndex !== undefined && photos.length > 0}
        initialIndex={previewIndex ?? 0}
        onClose={() => setPreviewIndex(undefined)}
        items={photos.map(photo => ({
          key: photo.localPath,
          render: () => <DraftLightboxImage path={photo.localPath} sessionUri={photo.sessionUri} />,
        }))}
      />

      <GlassConfirmSheet
        visible={closing}
        title="要保存这条草稿吗？"
        message={exitError || "保存后可在右上角「草稿」中随时继续编辑。"}
        confirmLabel="保存草稿"
        discardLabel="不保存"
        cancelLabel="继续编辑"
        busy={busy}
        onConfirm={() => void exit(true)}
        onDiscard={() => void exit(false)}
        onClose={() => {
          if (!busy) { setClosing(false); setExitError(""); }
        }}
      />

      <GlassConfirmSheet
        visible={Boolean(pendingSwitchDraft)}
        title="替换当前编辑内容？"
        message="当前编辑区有未保存改动，加载草稿前可先保存为草稿。"
        confirmLabel="保存并切换"
        discardLabel="直接替换"
        cancelLabel="继续编辑"
        busy={busy}
        onConfirm={() => void confirmSwitchDraft(true)}
        onDiscard={() => void confirmSwitchDraft(false)}
        onClose={() => {
          if (!busy) setPendingSwitchDraft(undefined);
        }}
      />

      <GlassConfirmSheet
        visible={!!deleteTarget}
        title="删除这篇草稿？"
        message={deleteTarget ? "「" + Array.from(firstDraftLine(deleteTarget.text)).slice(0, 24).join("") + "」删除后无法恢复。" : ""}
        confirmLabel="删除草稿"
        danger
        busy={busy}
        onConfirm={() => void handleDeleteDraft()}
        onClose={cancelDelete}
        onDismiss={() => {
          if (reopenDrafts.current) setDraftSheetOpen(true);
          reopenDrafts.current = false;
        }}
      />

      <BottomSheet
        visible={draftSheetOpen}
        title="草稿箱"
        badge={draftBox.length > 0 ? `${draftBox.length}` : undefined}
        onClose={() => setDraftSheetOpen(false)}
      >
        {dismiss => draftBox.length === 0 ? (
          <GlassEmptyState
            icon="document-text-outline"
            title="还没有草稿"
            subtitle="未发布的动态保存后会出现在这里。"
          />
        ) : (
          <ScrollView style={s.draftListScroll} contentContainerStyle={s.draftListContent}>
            {draftBox.map(item => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                onPress={() => requestSwitchDraft(item)}
                style={({ pressed }) => [s.draftRow, pressed && { opacity: 0.78 }]}
              >
                {item.photos[0] ? (
                  <DraftThumbnail localPath={item.photos[0].localPath} ui={ui} />
                ) : (
                  <View style={s.draftTextTile}>
                    <Ionicons name="document-text-outline" size={18} color={ui.muted} />
                  </View>
                )}
                <View style={s.draftRowBody}>
                  <Text style={s.draftRowTitle} numberOfLines={1}>
                    {firstDraftLine(item.text)}
                  </Text>
                  <Text style={s.draftRowMeta} numberOfLines={1}>
                    {formatDraftTime(item.updatedAt)} · {item.accountLabel}
                    {item.photos.length > 0 ? ` · ${item.photos.length} 图` : ""}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="删除草稿"
                  hitSlop={8}
                  onPress={event => {
                    event.stopPropagation?.();
                    if (pending.current || picking.current) return;
                    const current = store.ticket();
                    dismiss(() => { if (alive.current && current()) setDeleteTarget(item); });
                  }}
                  style={({ pressed }) => [s.draftDeleteBtn, pressed && { opacity: 0.6 }]}
                >
                  <Ionicons name="trash-outline" size={17} color={ui.muted} />
                </Pressable>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </BottomSheet>
    </View>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 6,
    paddingBottom: 10,
  },
  cancelBtn: { paddingVertical: 6, paddingHorizontal: 4 },
  cancelText: { fontSize: 15, color: ui.muted, fontWeight: "500" },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 10 },
  draftBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    backgroundColor: ui.white,
  },
  draftBtnText: { fontSize: 13.5, fontWeight: "600", color: ui.ink },
  draftCountBadge: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.accentWash,
    alignItems: "center",
    justifyContent: "center",
  },
  draftCountText: { fontSize: 11, fontWeight: "700", color: ui.accentInk },
  publishBtn: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.accent,
  },
  publishBtnDisabled: { backgroundColor: ui.accentWash, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
  publishText: { fontSize: 14, fontWeight: "700", color: ui.onAccent },
  publishTextDisabled: { color: ui.muted },
  scroll: { flex: 1 },
  content: {
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 10,
    paddingBottom: 24,
    gap: 12,
  },
  composerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  avatarColumn: {
    paddingTop: 2,
  },
  authorLine: { fontSize: 15, fontWeight: "600", color: ui.ink },
  audienceLine: { fontSize: 13, lineHeight: 19, color: ui.muted },
  inputColumn: {
    flex: 1,
    minWidth: 0,
    gap: 14,
  },
  photoGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  textInput: {
    minHeight: 140,
    paddingHorizontal: 0,
    paddingVertical: 2,
    fontSize: 16,
    lineHeight: 24,
    color: ui.ink,
    backgroundColor: "transparent",
    textAlignVertical: "top",
  },
  noticeText: { fontSize: 12.5, color: ui.accentInk, paddingHorizontal: 4 },
  errorText: { fontSize: 12.5, color: ui.danger, paddingHorizontal: 4 },
  dock: {
    marginHorizontal: CHROME.screenInset,
    marginBottom: 4,
    borderRadius: RADIUS.cardOuter,
    overflow: "hidden",
    backgroundColor: "transparent",
  },
  visibilityDockRow: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    gap: 5,
    paddingHorizontal: CHROME.gridGap + 2,
    paddingVertical: 9,
  },
  visibilityText: { flexShrink: 1, fontSize: 12.5, fontWeight: "600", color: ui.accentInk },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: CHROME.gridGap,
    paddingTop: 4,
  },
  identityHintRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: CHROME.gridGap + 2,
    paddingTop: 7,
    paddingBottom: 2,
  },
  identityHintText: {
    flexShrink: 1,
    fontSize: 11.5,
    color: ui.muted,
  },
  toolbarLeft: { flexDirection: "row", alignItems: "center", gap: 8 },
  toolBtn: { padding: 4 },
  toolGlyph: { fontSize: 19, fontWeight: "600", color: ui.accentInk },
  counter: { alignSelf: "flex-end", fontSize: 12.5, color: ui.muted },
  sheetActions: { gap: 10 },
  sheetHint: { fontSize: 13, color: ui.muted, marginBottom: 4 },
  draftListScroll: { maxHeight: 360 },
  draftListContent: { gap: 8, paddingBottom: 6 },
  draftRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: RADIUS.cardInner,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    backgroundColor: ui.white,
  },
  draftTextTile: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.micro,
    backgroundColor: ui.accentWash,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    alignItems: "center",
    justifyContent: "center",
  },
  draftRowBody: { flex: 1, minWidth: 0, gap: 3 },
  draftRowTitle: { fontSize: 14.5, fontWeight: "600", color: ui.ink },
  draftRowMeta: { fontSize: 12, color: ui.muted },
  draftDeleteBtn: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.pill,
    alignItems: "center",
    justifyContent: "center",
  },
});
