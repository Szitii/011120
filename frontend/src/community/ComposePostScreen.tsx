import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { TopGlassToast } from "../components/TopGlassToast";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ImagePicker from "expo-image-picker";
import { findMedia, keepMedia, removeMedia } from "../album/mediaFiles";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import {
  BackHandler, Image, Keyboard, KeyboardAvoidingView, Platform, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import type { ActorContext, CommunityPost, PostVisibility } from "../../../contracts/community";
import type { Chat } from "../../../contracts/chat";
import type { OwnerCompanionSummary } from "../contracts";
import { ApiProblemError, communityWriteMessage } from "../adapters/real-api";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { StableAvatar } from "../components/StableAvatar";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { communityRequestKey, type CommunityClient } from "./client";
import { POST_VISIBILITIES } from "./privacy-preferences";
import { CommunityButton, POST_VISIBILITY_LABELS } from "./components";
import {
  preparePostImage,
  randomUuidLower,
  readMediaBytes,
  type AllowedImageExt,
  type AllowedImageMime,
} from "./imagePrep";
import { MAX_MENTIONS, MentionChips, MentionPicker, type Mention } from "./MentionPicker";
import { insertMention, typedMentionOffset } from "./mention-text";

// Topic creation has no community endpoint yet.
const COMMUNITY_TOPICS_AVAILABLE = false;
const MAX_PHOTOS = 9;
type DraftPhoto = {
  localPath: string;
  contentType: AllowedImageMime;
  ext: AllowedImageExt;
  width?: number;
  height?: number;
  storagePath?: string;
  sessionUri?: string;
};
type Draft = { text: string; key: string; photos: DraftPhoto[]; visibility: PostVisibility; mentions: Mention[] };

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
  client, viewer, initialAuthor, avatar, avatarIdentityKey, ownerId, defaultVisibility,
  ownedCompanions, listChats, onBack, onDraftSaved, onPublished, onOptimisticPublish,
}: {
  client: CommunityClient;
  viewer: ActorContext;
  initialAuthor?: Awaited<ReturnType<CommunityClient["profile"]>>;
  avatar?: string | null;
  avatarIdentityKey: string;
  ownerId: string;
  defaultVisibility: PostVisibility;
  ownedCompanions?: OwnerCompanionSummary[];
  listChats?: () => Promise<{ items: Chat[] }>;
  onBack: () => void;
  onDraftSaved: () => void;
  onPublished: (post: CommunityPost) => void;
  onOptimisticPublish?: (optimisticPost: CommunityPost, runPublish: () => Promise<CommunityPost>) => void;
}) {
  const { skin, ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const storageKey = `companion:post-draft:v1:${ownerId}:${viewer.kind}:${viewer.id}`;
  const [draft, setDraft] = useState<Draft>();
  const photos = draft?.photos ?? [];
  const hasContent = hasDraftContent(draft, defaultVisibility);
  const picking = useRef(false);
  const [author, setAuthor] = useState(initialAuthor);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [uploadingPaths, setUploadingPaths] = useState<string[]>([]);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const busy = isPublishing || isExiting;
  const [closing, setClosing] = useState(false);
  const [exitError, setExitError] = useState("");
  const [mentionPicker, setMentionPicker] = useState<{ trigger?: number }>();
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [error, setError] = useState("");
  const [toastMessage, setToastMessage] = useState("");
  const pending = useRef(false);
  const alive = useRef(false);
  const writes = useRef(Promise.resolve());
  const textInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const didAutoFocus = useRef(false);
  const didRestoreDraft = useRef(false);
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
    let current = true;
    if (didRestoreDraft.current) return () => { alive.current = false; current = false; };
    didRestoreDraft.current = true;
    const empty = (): Draft => ({ text: "", key: communityRequestKey(), photos: [], visibility: defaultVisibility, mentions: [] });
    void AsyncStorage.getItem(storageKey).then(async raw => {
      if (!current) return;
      const saved: unknown = raw ? JSON.parse(raw) : null;
      if (saved && typeof saved === "object" && "text" in saved && "key" in saved &&
          typeof saved.text === "string" && typeof saved.key === "string") {
        const rawPhotos = "photos" in saved ? readDraftPhotos(saved.photos) : [];
        const validPhotos: DraftPhoto[] = [];
        let cleanedCount = 0;
        for (const photo of rawPhotos) {
          try {
            const found = await findMedia(photo.localPath);
            if (Platform.OS === "web" && found) URL.revokeObjectURL(found);
            if (found) validPhotos.push(photo);
            else cleanedCount++;
          } catch {
            cleanedCount++;
          }
        }
        if (!current) return;
        const rawVisibility = "visibility" in saved ? saved.visibility : undefined;
        const visibility = rawVisibility === undefined ? "PUBLIC"
          : POST_VISIBILITIES.find(value => value === rawVisibility) ?? "PRIVATE";
        const restored: Draft = {
          text: saved.text,
          key: saved.key,
          photos: validPhotos,
          visibility,
          mentions: readMentions("mentions" in saved ? saved.mentions : undefined),
        };
        setDraft(restored);
        if (cleanedCount > 0) {
          void persist(restored).catch(() => undefined);
          setToastMessage("已自动清理失效的草稿图片");
        }
      } else setDraft(empty());
    }).catch(() => {
      if (current) { setDraft(empty()); setError("本机草稿暂时无法读取。"); }
    });
    void client.profile(viewer).then(value => { if (current) setAuthor(value); }).catch(() => undefined);
    return () => { alive.current = false; current = false; };
  }, [storageKey, client, viewer.kind, viewer.id, defaultVisibility]);

  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!pending.current && !picking.current) {
        if (closing) setClosing(false);
        else if (hasContent) { Keyboard.dismiss(); setClosing(true); }
        else onBack();
      }
      return true;
    });
    return () => back.remove();
  }, [hasContent, closing, onBack]);

  function persist(next?: Draft) {
    const sanitized = next
      ? { ...next, photos: next.photos.map(({ sessionUri: _sessionUri, ...rest }) => rest) }
      : undefined;
    const operation = writes.current.then(() => sanitized && hasDraftContent(sanitized, defaultVisibility)
      ? AsyncStorage.setItem(storageKey, JSON.stringify(sanitized))
      : AsyncStorage.removeItem(storageKey));
    writes.current = operation.catch(() => undefined);
    return operation;
  }

  function edit(options: Partial<Pick<Draft, "text" | "visibility" | "mentions">>) {
    if (!draft || pending.current || picking.current) return;
    const next = { ...draft, ...options, key: communityRequestKey() };
    setDraft(next);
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
      if (!camera && Platform.OS !== "web" && !(await ImagePicker.requestMediaLibraryPermissionsAsync()).granted) {
        if (alive.current) setToastMessage("请在系统设置中允许访问相册权限。");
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
      const next = { ...draft, photos: [...photos, ...added] };
      await persist(next);
      if (alive.current) setDraft(next);
    } catch (err) {
      await Promise.allSettled(added.map(item => removeMedia(item.localPath)));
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
      const next = { ...draft, photos: photos.filter(photo => photo.localPath !== localPath) };
      await persist(next);
      if (alive.current) setDraft(next);
      await removeMedia(localPath).catch(() => undefined);
      if (target?.storagePath) {
        await client.deletePostMedia?.(target.storagePath).catch(() => undefined);
      }
    } catch { if (alive.current) setError("照片未移除，请重试。"); }
    finally { pending.current = false; if (alive.current) setIsExiting(false); }
  }

  async function exit(keep: boolean) {
    if (pending.current || picking.current) return;
    pending.current = true;
    setIsExiting(true);
    setExitError("");
    try {
      await persist(keep ? draft : undefined);
      if (!keep) {
        await Promise.allSettled([
          ...photos.map(photo => removeMedia(photo.localPath)),
          ...photos.filter(photo => photo.storagePath).map(photo => client.deletePostMedia?.(photo.storagePath!)),
        ]);
      }
      if (alive.current) {
        if (keep) onDraftSaved();
        else onBack();
      }
    } catch {
      if (alive.current) setExitError(keep ? "草稿未保存，请重试。" : "本机草稿未能清除，请重试。");
    } finally {
      pending.current = false;
      if (alive.current) setIsExiting(false);
    }
  }

  const length = Array.from(draft?.text.trim() ?? "").length;
  const mediaUnsupported = photos.length > 0 && !client.uploadPostMedia;
  const hasBodyOrMedia = length >= 1 || photos.length > 0;
  const canPublish = !busy && !isUploadingMedia && !closing && !mediaUnsupported && hasBodyOrMedia && length <= 4000;

  async function executePublish(snapshotDraft: Draft): Promise<CommunityPost> {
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
          await upload(storagePath, bytes, photo.contentType, localUri);
        } finally {
          if (Platform.OS === "web") URL.revokeObjectURL(localUri);
        }
        uploadedPhotos.push({ ...photo, storagePath });
        currentDraft = {
          ...currentDraft,
          photos: [...uploadedPhotos, ...currentDraft.photos.slice(uploadedPhotos.length)],
        };
        await persist(currentDraft).catch(() => undefined);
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
    const post = await client.publish(viewer, currentDraft.text, currentDraft.key, {
      visibility: currentDraft.visibility,
      mentions: currentDraft.mentions.map(mention => mention.id),
      ...(mediaInputs.length > 0 ? { media: mediaInputs } : {}),
    });
    if (currentDraft.visibility !== "PUBLIC" && post.visibility !== currentDraft.visibility) {
      throw new Error("服务端返回的可见范围与你选择的不一致。请先核对动态，草稿已保留。");
    }
    await Promise.allSettled(currentDraft.photos.map(photo => removeMedia(photo.localPath)));
    await persist().catch(() => undefined);
    return post;
  }

  async function publish() {
    if (!draft || pending.current || picking.current || mediaUnsupported || !hasBodyOrMedia || length > 4000) return;
    if (onOptimisticPublish) {
      const tempId = `optimistic-${draft.key}`;
      const optimisticAuthor = author ?? initialAuthor ?? {
        id: viewer.id,
        displayName: "我",
        handle: "",
        kind: viewer.kind === "OWNER" ? "HUMAN" : "AI",
        bio: "",
        avatar: avatar ?? null,
      };
      const optimisticPost: CommunityPost = {
        id: tempId,
        author: optimisticAuthor,
        body: draft.text.trim(),
        createdAt: new Date().toISOString(),
        source: viewer.kind === "OWNER" ? "HUMAN_MANUAL" : "OWNER_PROXY",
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
      onOptimisticPublish(optimisticPost, () => executePublish(snapshotDraft));
      return;
    }
    pending.current = true;
    setIsPublishing(true);
    setError("");
    try {
      const post = await executePublish(draft);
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
          disabled={busy || isUploadingMedia || !draft}
          onPress={() => { if (hasContent) { Keyboard.dismiss(); setClosing(true); } else onBack(); }}
          style={({ pressed }) => [s.cancelBtn, pressed && { opacity: 0.7 }]}
        >
          <Text style={s.cancelText}>取消</Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        <Pressable
          accessibilityRole="button"
          disabled={!canPublish}
          onPress={() => void publish()}
          style={({ pressed }) => [
            s.publishBtn,
            !canPublish && s.publishBtnDisabled,
            pressed && canPublish && { opacity: 0.85 },
          ]}
        >
          <Text style={s.publishText}>{isPublishing ? "发布中" : "发布"}</Text>
        </Pressable>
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
                {draft ? (
                  <TextInput
                    ref={textInputRef}
                    accessibilityLabel="动态正文"
                    multiline
                    scrollEnabled={false}
                    editable={!busy && !closing}
                    value={draft.text}
                    onChangeText={text => {
                      const trigger = typedMentionOffset(draft.text, text);
                      edit({ text });
                      if (trigger !== undefined && author) setMentionPicker({ trigger });
                    }}
                    placeholder="分享今天的小事和心情…"
                    placeholderTextColor={ui.placeholder}
                    style={s.textInput}
                  />
                ) : (
                  <DewdropLoader size="sm" accessibilityLabel="正在读取草稿" style={{ marginVertical: 20 }} />
                )}
                {photos.length > 0 && <>
                  <View style={s.photoGrid}>
                    {photos.map((photo, index) => <View key={photo.localPath} style={{ position: "relative" }}>
                      <DraftPhotoPreview
                        path={photo.localPath}
                        sessionUri={photo.sessionUri}
                        uploading={isUploadingMedia || uploadingPaths.includes(photo.localPath)}
                      />
                      <Pressable accessibilityRole="button" accessibilityLabel={`移除第 ${index + 1} 张照片`}
                        disabled={busy || closing} style={{ position: "absolute", top: 2, right: 2, backgroundColor: ui.white, borderRadius: 14 }}
                        onPress={() => void removePhoto(photo.localPath)}><Ionicons name="close-circle-outline" size={22} color={ui.ink} /></Pressable>
                    </View>)}
                  </View>
                  {mediaUnsupported && <Text style={s.noticeText}>当前连接不支持发布图片。草稿照片仍可保留，也可以移除后发布文字。</Text>}
                </>}
                {draft && <MentionChips mentions={draft.mentions} disabled={busy || closing}
                  onRemove={id => edit({ mentions: draft.mentions.filter(mention => mention.id !== id) })} />}
              </View>
            </View>

            {!!error && <Text accessibilityRole="alert" style={s.errorText}>{error}</Text>}
          </ScrollView>

          <View style={[s.dock, { paddingBottom: keyboardVisible ? 8 : (Platform.OS === "ios" ? 16 : 12) }]}>
            <LiquidGlassSurface glass variant="chrome" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`可见范围：${POST_VISIBILITY_LABELS[draft?.visibility ?? defaultVisibility]}`}
              disabled={busy || closing || !draft}
              onPress={() => { Keyboard.dismiss(); setVisibilityOpen(true); }}
              style={s.visibilityDockRow}
            >
              <Ionicons name="globe-outline" size={14} color={ui.accentInk} />
              <Text style={s.visibilityText} numberOfLines={1}>
                {POST_VISIBILITY_LABELS[draft?.visibility ?? defaultVisibility]}
              </Text>
              <Ionicons name="chevron-down" size={13} color={ui.accentInk} />
            </Pressable>
            <View style={s.dockDivider} />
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
                {COMMUNITY_TOPICS_AVAILABLE && <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="添加话题"
                  disabled={busy || closing || !draft}
                  onPress={() => { if (draft) edit({ text: `${draft.text}#` }); }}
                  style={s.toolBtn}
                >
                  <Text style={s.toolGlyph}>#</Text>
                </Pressable>}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="提及"
                  disabled={busy || closing || !draft || !author}
                  onPress={() => setMentionPicker({})}
                  style={s.toolBtn}
                >
                  <Text style={s.toolGlyph}>@</Text>
                </Pressable>
              </View>
              <Text style={length > 4000 ? s.errorText : s.counter}>{length} / 4000</Text>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>

      {mentionPicker && author && draft && <MentionPicker client={client} viewer={viewer} selfId={author.id}
        ownedCompanions={ownedCompanions}
        listChats={listChats}
        selected={draft.mentions}
        onChange={(mentions, inserted) => edit({
          mentions,
          ...(inserted && { text: insertMention(draft.text, inserted.displayName, mentionPicker.trigger) }),
        })}
        onClose={() => setMentionPicker(undefined)} />}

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

      <BottomSheet visible={closing} title="这条动态还没发布" onClose={() => {
        if (!busy) { setClosing(false); setExitError(""); }
      }}>
        <View style={s.sheetActions}>
          <Text style={s.sheetHint}>保存后下次进入发动态页可继续编辑。</Text>
          {exitError !== "" && <Text accessibilityRole="alert" style={s.sheetHint}>{exitError}</Text>}
          <CommunityButton primary label="存为草稿" disabled={busy} onPress={() => void exit(true)} />
          <CommunityButton label="不保存，直接离开" disabled={busy} onPress={() => void exit(false)} />
          <CommunityButton label="继续编辑" disabled={busy} onPress={() => { setClosing(false); setExitError(""); }} />
        </View>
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
  publishBtn: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.accent,
  },
  publishBtnDisabled: { backgroundColor: ui.accentWash },
  publishText: { fontSize: 14, fontWeight: "700", color: ui.onAccent },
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
    alignSelf: "flex-start",
    gap: 5,
    paddingHorizontal: CHROME.gridGap + 2,
    paddingVertical: 9,
  },
  visibilityText: { fontSize: 12.5, fontWeight: "600", color: ui.accentInk },
  dockDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: ui.line,
    marginHorizontal: CHROME.gridGap,
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: CHROME.gridGap,
    paddingTop: 8,
  },
  toolbarLeft: { flexDirection: "row", alignItems: "center", gap: 18 },
  toolBtn: { padding: 4 },
  toolGlyph: { fontSize: 19, fontWeight: "600", color: ui.accentInk },
  counter: { fontSize: 12.5, color: ui.muted },
  sheetActions: { gap: 10 },
  sheetHint: { fontSize: 13, color: ui.muted, marginBottom: 4 },
});
