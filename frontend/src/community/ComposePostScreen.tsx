import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { TopGlassToast } from "../components/TopGlassToast";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { BackHandler, Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { ActorContext, CommunityPost, PostVisibility } from "../../../contracts/community";
import type { OwnerCompanionSummary } from "../contracts";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { StableAvatar } from "../components/StableAvatar";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { CommunityClient } from "./client";
import { POST_VISIBILITIES } from "./privacy-preferences";
import { APPEARANCE_TOPIC, appearanceHint, creationOutline, untouchedOutline } from "./creation";
import { CommunityButton } from "../components/kit";
import { actingCompanion } from "./social-display";
import { POST_VISIBILITY_LABELS } from "./visibility-labels";
import { MentionChips, MentionPicker } from "./MentionPicker";
import { useInlineComposer } from "./InlineComposerSuggestions";
import type { PostStore } from "./postReactionStore";
import { TopicPicker } from "./TopicPicker";
import { extractTopics } from "./topics";
import { createStyles } from "./compose/styles";
import { MAX_PHOTOS } from "./compose/draft-content";
import { DraftPhotos } from "./compose/DraftPictures";
import { DraftQuestions } from "./compose/DraftQuestions";
import { DraftSheet } from "./compose/DraftSheet";
import { useDraftSwitch } from "./compose/useDraftSwitch";
import { usePostDraft } from "./compose/usePostDraft";
import { usePublish } from "./compose/usePublish";
import { usePublishPermission } from "./compose/usePublishPermission";
import { useRecentTopics } from "./compose/useRecentTopics";
import { useKeyboardRoom } from "./useKeyboardRoom";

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
  const { author, permission, checkAgain } = usePublishPermission(client, viewer, initialAuthor);
  const [error, setError] = useState("");
  const [toastMessage, setToastMessage] = useState("");
  const writing = usePostDraft({ store, client, viewer, ownerId, defaultVisibility, initialTopic, initialAuthor, author, setError, setToast: setToastMessage });
  const { draft, photos, hasContent, dirty, draftBox, edit, isUploadingMedia, saving, pending, picking } = writing;
  const box = useDraftSwitch(writing, { store, viewer, setToast: setToastMessage, onBack, onDraftSaved });
  const { closing, setClosing } = box;
  const { recentTopics, recordTopics } = useRecentTopics(ownerId);
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const textInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const composer = useInlineComposer(textInputRef, draft?.text ?? "", text => edit({ text }));
  const didAutoFocus = useRef(false);
  const keyboard = useKeyboardRoom();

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
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!pending.current && !picking.current) {
        if (box.deleteTarget) box.cancelDelete();
        else if (box.switchTarget) box.cancelSwitch();
        else if (box.boxOpen) box.setBoxOpen(false);
        else if (closing) setClosing(false);
        else if (hasContent && dirty) { Keyboard.dismiss(); setClosing(true); }
        else onBack();
      }
      return true;
    });
    return () => back.remove();
  }, [hasContent, dirty, closing, box.boxOpen, box.switchTarget, box.deleteTarget, onBack]);

  const length = Array.from(draft?.text.trim() ?? "").length;
  const mediaUnsupported = photos.length > 0 && !client.uploadPostMedia;
  const outline = initialTopic && draft?.text.trim() === "#" + initialTopic ? creationOutline(initialTopic) : undefined;
  const placement = draft && appearanceHint(draft.text, draft.visibility ?? defaultVisibility, photos.length, initialTopic === APPEARANCE_TOPIC);
  const hasBodyOrMedia = photos.length > 0 || (length >= 1 && !untouchedOutline(draft?.text ?? "") && (!initialTopic || draft?.text.trim() !== "#" + initialTopic));
  const matchedCompanion = actingCompanion(ownedCompanions, viewer);
  const speakerName = author?.displayName || (initialAuthor?.id === viewer.id ? initialAuthor.displayName : undefined) || matchedCompanion?.displayName;
  const speakerRole = viewer.kind === "OWNER" ? "用户" : "家机";
  const speakerAvatar = avatar ?? author?.avatar ?? matchedCompanion?.avatar;
  const identityHintLabel = speakerName ? `${speakerName} · ${speakerRole}` : speakerRole;
  const publishingAs = (viewer.kind === "OWNER" ? "本人" : "代发") + (author ? " · " + author.displayName : "");
  const audience = POST_VISIBILITY_LABELS[draft?.visibility ?? defaultVisibility];
  const ready = permission === "ready" && author?.canPublish === true && !saving && !isUploadingMedia && !closing && !mediaUnsupported && hasBodyOrMedia && length <= 4000;
  const { isPublishing, uploadingPaths, canPublish, publish } = usePublish(writing, {
    store, client, viewer, author, ready, recordTopics, setError, setToast: setToastMessage, onPublished, onOptimisticPublish,
  });
  const busy = isPublishing || saving;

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
              onPress={() => { Keyboard.dismiss(); box.setBoxOpen(true); }}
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
        ref={keyboard.ref}
        style={{ flex: 1 }}
        onLayout={keyboard.onLayout}
      >
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          keyboardVerticalOffset={keyboard.offset}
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
                    <CommunityButton label="重新检查权限" onPress={checkAgain} />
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
                  writing.loadFailed ? <CommunityButton label="草稿箱读取失败，重试" onPress={writing.loadAgain} />
                    : <DewdropLoader size="sm" accessibilityLabel="正在读取草稿" style={{ marginVertical: 20 }} />
                )}
                {placement && <Text style={s.noticeText}>{placement}</Text>}
                {!!outline && <CommunityButton disabled={busy || isUploadingMedia}
                  label={initialTopic === "小家求助" ? "插入求助提纲" : "插入分享提纲"}
                  onPress={() => {
                    edit({ text: outline });
                    textInputRef.current?.focus();
                  }} />}
                {photos.length > 0 && <DraftPhotos photos={photos} disabled={busy || closing} onRemove={writing.removePhoto}
                  uploading={path => isUploadingMedia || uploadingPaths.includes(path)} />}
                {mediaUnsupported && <Text style={s.noticeText}>当前连接不支持发布图片。草稿照片仍可保留，也可以移除后发布文字。</Text>}
                {draft && <MentionChips mentions={draft.mentions} disabled={busy || closing || isUploadingMedia}
                  onRemove={id => edit({ mentions: draft.mentions.filter(mention => mention.id !== id) })} />}

              </View>
            </View>

            {!!draft && <Text style={length > 4000 ? s.errorText : s.counter}>{length} / 4000</Text>}
            {!!error && <Text accessibilityRole="alert" style={s.errorText}>{error}</Text>}
          </ScrollView>

          <View style={[s.dock, { paddingBottom: keyboard.up ? 8 : (Platform.OS === "ios" ? 16 : 12) }]}>
            <LiquidGlassSurface glass variant="chrome" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
            {draft && !busy && !closing && composer.token?.marker === "#" && <TopicPicker
              viewer={viewer} readTopics={client.topics} query={composer.token.query}
              recentTopics={recentTopics}
              feedTopics={store.cached().flatMap(post => extractTopics(post.body))}
              onSelect={topic => {
                edit({ text: composer.insert(`#${topic}`, true) });
                recordTopics([topic]);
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
                  onPress={() => void writing.pickPhotos(false)}
                  style={s.toolBtn}
                >
                  <Ionicons name="image-outline" size={22} color={ui.accentInk} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="拍照"
                  disabled={busy || isUploadingMedia || closing || !draft || photos.length >= MAX_PHOTOS}
                  onPress={() => void writing.pickPhotos(true)}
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

      <DraftQuestions box={box} busy={busy} />
      <DraftSheet visible={box.boxOpen} drafts={draftBox} onClose={() => box.setBoxOpen(false)} onOpen={box.openSaved} onDelete={box.askDelete} />
    </View>
  );
}
