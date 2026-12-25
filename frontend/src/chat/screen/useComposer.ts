import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ComponentRef, type RefObject } from "react";
import { BackHandler, Keyboard, Platform, type TextInput } from "react-native";
import type { Chat, ChatVoiceInput } from "../../../../contracts/chat";
import type { QuoteInput } from "../../album/store";
import { ApiProblemError } from "../../api/errors";
import { preparePostImage, readMediaBytes } from "../../community/imagePrep";
import { hasConnectionIssue, isConnectionError } from "../../state/connection-status";
import { withRequestDeadline } from "../../state/request-deadline";
import { makeIdempotencyKey, randomUuidLower } from "../../utils/keys";
import { encodeChatReply, FAVORITE_STICKER_BODY, MAX_CHAT_BODY as MAX_MESSAGE_LENGTH, unavailableShareReply, type ChatReply } from "../chat-content";
import { chatImageMime, discardChatImages, MAX_CHAT_IMAGES, type ChatImageDraft } from "../chat-images";
import { recalledReply } from "../chat-recall";
import type { ChatClient } from "../client";
import { createDraftText } from "../draft-text";
import { chatDraftKey, type ChatDraftStore } from "../draftStore";
import { insertChatEmoji, type ComposerSelection } from "../emoji";
import type { FavoriteEmoji } from "../favorite-emoji-index";
import { voiceAvailability } from "../localMessages";
import { prepareBatch } from "../photoBatch";
import { browserRecording } from "../recording";
import type { TextEnvelope, TextOutboxRow } from "../textOutbox";
import { sendFailure } from "./send-failure";

type FavoriteSend = { image: ChatImageDraft; key: string; sentAt: string };
/** The conversation behind the page, as whatever is still under way finds it. */
export type OpenThread = {
  /** Unknown until the page has found the chat of a Companion. */
  chatId: RefObject<string | undefined>;
  /** Goes up when the page goes: an answer that comes later is nobody's any more. */
  session: RefObject<number>;
  /** The last request found no network. */
  offline: RefObject<boolean>;
};
export type ComposerState = ReturnType<typeof useComposer>;

/** What is being written, and sending it: the words and their draft, the message being answered, mentions, pictures, emoji and voice. */
export function useComposer({ client, draftStore, ownerId, initialChatId, companionId, chat, thread, textRows, readOnly, visible, appActive, voiceFeature,
  isRecalled, isUnavailableShare, onSending, toast }: {
  client: ChatClient;
  draftStore: ChatDraftStore;
  ownerId: string;
  initialChatId?: string;
  companionId?: string;
  chat: Chat | null;
  thread: OpenThread;
  textRows: readonly TextOutboxRow[];
  /** A group in which nothing can be said now. */
  readOnly: boolean;
  visible: boolean;
  appActive: boolean;
  voiceFeature?: boolean;
  isRecalled: (id: string) => boolean;
  isUnavailableShare: (id: string) => boolean;
  /** Something goes out: the page shows the newest messages. */
  onSending: () => void;
  toast: (text: string) => void;
}) {
  const textQueue = draftStore.outbox;
  const mediaQueue = draftStore.mediaOutbox;
  const isGroup = chat?.direct === false;
  const [voiceCapability, setVoiceStatus] = useState<boolean>();
  const checkingVoice = useRef(false);
  const voiceInput = (Platform.OS !== "web" || browserRecording() !== undefined) && !!client.sendVoice;
  const voiceEnabled = voiceAvailability(voiceCapability, voiceFeature);
  const [voiceMode, setVoiceMode] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [tray, setTray] = useState<"none" | "emoji" | "attachments">("none");

  useEffect(() => {
    if (!voiceInput || !appActive) return;
    let current = true;
    void client.listVoices?.().then(result => {
      if (current) { thread.offline.current = false; setVoiceStatus(result.input); }
    }).catch(error => {
      if (current && isConnectionError(error)) thread.offline.current = true;
    });
    return () => { current = false; };
  }, [appActive, client, voiceInput]);

  const initialDraftKey = initialChatId
    ? chatDraftKey(ownerId, { chatId: initialChatId })
    : companionId
      ? chatDraftKey(ownerId, { companionId })
      : undefined;
  const [draftText] = useState(() => createDraftText(draftStore.read(initialDraftKey).text));
  const [mentions, setMentions] = useState<string[]>(() => draftStore.read(initialDraftKey).mentions);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [reply, setReply] = useState<ChatReply>();
  const visibleReply = recalledReply(unavailableShareReply(reply, isUnavailableShare), isRecalled);
  const [focused, setFocused] = useState(false);
  const quoteFocusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const inputFocused = useRef(false);
  const draftSelection = useRef<ComposerSelection | undefined>(undefined);
  const [emojiCaret, setEmojiCaret] = useState<ComposerSelection>();
  function cancelQuoteFocus() {
    if (quoteFocusTimer.current) clearTimeout(quoteFocusTimer.current);
    quoteFocusTimer.current = null;
  }
  useEffect(() => {
    if (!appActive) cancelQuoteFocus();
  }, [appActive]);

  const focusAfterPanel = useRef(false);

  useEffect(() => {
    if (!focusAfterPanel.current || tray !== "none" || voiceMode) return;
    focusAfterPanel.current = false;
    inputRef.current?.focus();
  }, [tray, voiceMode]);

  useEffect(() => {
    if (!emojiCaret || tray !== "none" || voiceMode) return;
    const frame = requestAnimationFrame(() => setEmojiCaret(current => current === emojiCaret ? undefined : current));
    return () => cancelAnimationFrame(frame);
  }, [emojiCaret, tray, voiceMode]);

  useEffect(() => {
    if (tray === "none" || !visible) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setTray("none");
      return true;
    });
    return () => subscription.remove();
  }, [tray, visible]);

  const [photos, setPhotos] = useState<ChatImageDraft[]>([]);
  const photoDraft = useRef<ChatImageDraft[]>([]);
  const [pickingPhotos, setPickingPhotos] = useState(false);
  const pickingPhotosRef = useRef(false);
  const draftKeyRef = useRef<string | undefined>(initialDraftKey);
  const mentionsRef = useRef(mentions);
  mentionsRef.current = mentions;

  const saveDraft = useCallback((text: string, companionIds: string[]) => {
    draftStore.write(draftKeyRef.current, { text, mentions: companionIds });
  }, [draftStore]);

  const updateDraft = useCallback((text: string) => {
    draftText.set(text);
    saveDraft(text, mentionsRef.current);
  }, [draftText, saveDraft]);

  // Words that come back never replace what was typed since.
  const putBack = useCallback((text: string) => {
    const current = draftText.get();
    updateDraft(current ? `${current}\n${text}` : text);
  }, [draftText, updateDraft]);

  const refusedText = textRows.find(row => row.state === "failed" && row.refused);
  useEffect(() => {
    if (!chat?.id || refusedText?.state !== "failed") return;
    textQueue.removeFailed(chat.id, refusedText.key);
    putBack(refusedText.text);
    toast(refusedText.reason);
  }, [chat?.id, putBack, refusedText, textQueue]);

  const updateMentions = useCallback((change: (current: string[]) => string[]) => {
    const next = change(mentionsRef.current);
    mentionsRef.current = next;
    setMentions(next);
    saveDraft(draftText.get(), next);
  }, [draftText, saveDraft]);

  /** The chat has been found: what was written before belongs to it. */
  const adoptDraft = useCallback((targetChatId: string) => {
    const nextKey = chatDraftKey(ownerId, { chatId: targetChatId });
    if (!nextKey || nextKey === draftKeyRef.current) return;
    const restored = draftStore.adopt(draftKeyRef.current, nextKey);
    draftKeyRef.current = nextKey;
    draftText.set(restored.text);
    draftSelection.current = undefined;
    setEmojiCaret(undefined);
    mentionsRef.current = restored.mentions;
    setMentions(restored.mentions);
  }, [draftStore, draftText, ownerId]);

  // The drafts of the last time are read from the phone when the app starts. They never replace words typed since.
  useEffect(() => draftStore.subscribe?.(() => {
    if (draftText.get() || mentionsRef.current.length) return;
    const restored = draftStore.read(draftKeyRef.current);
    draftText.set(restored.text);
    if (restored.mentions.length) setMentions(mentionsRef.current = restored.mentions);
  }), [draftStore, draftText]);

  useEffect(() => () => {
    const abandoned = photoDraft.current;
    photoDraft.current = [];
    void discardChatImages(client.imageStorage, abandoned);
    cancelQuoteFocus();
  }, [client]);

  useEffect(() => {
    if (!chat || chat.direct !== false) return;
    const current = mentionsRef.current;
    const valid = current.filter(id => chat.members.some(member => member.companionId === id));
    if (valid.length !== current.length) updateMentions(() => valid);
  }, [chat?.id, updateMentions]);

  async function pickPhotos(source: "library" | "camera") {
    if (!client.imageStorage || pickingPhotosRef.current) return;
    const remaining = MAX_CHAT_IMAGES - photoDraft.current.length;
    if (remaining <= 0) return;
    const session = thread.session.current;
    pickingPhotosRef.current = true;
    setPickingPhotos(true);
    try {
      const camera = source === "camera";
      if (camera && Platform.OS !== "web") {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (session !== thread.session.current) return;
        if (!permission.granted) {
          toast("相机权限未开启，可在系统设置中允许拍摄，或从相册选图。");
          return;
        }
      }
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["images"], quality: 1,
        base64: false, exif: false,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
      };
      const result = camera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: true, selectionLimit: remaining });
      if (result.canceled || session !== thread.session.current) return;
      const batch = await prepareBatch(result.assets, remaining, async asset => {
        const id = randomUuidLower();
        const image = await preparePostImage(asset);
        return { ...image, input: { path: `chat/${id}.${image.ext}`, width: image.width, height: image.height } };
      }, () => session === thread.session.current);
      if (!batch) return;
      photoDraft.current = [...photoDraft.current, ...batch.images];
      setPhotos(photoDraft.current);
      if (batch.rejected) toast("部分图片未加入，每条最多 4 张，单张压缩后需在 1 MB 内。");
    } catch {
      if (session === thread.session.current) {
        toast(source === "camera" ? "无法打开相机，可检查权限或从相册选图。" : "无法打开系统相册，请检查相册权限后重试。");
      }
    } finally {
      pickingPhotosRef.current = false;
      setPickingPhotos(false);
    }
  }

  function removePhoto(removed: ChatImageDraft) {
    if (pickingPhotosRef.current) return;
    const session = thread.session.current;
    const next = photoDraft.current.filter(photo => photo !== removed);
    photoDraft.current = next;
    setPhotos(next);
    void discardChatImages(client.imageStorage, [removed]).then(cleaned => {
      if (!cleaned && session === thread.session.current) toast("部分已上传的图片未能清理。");
    });
  }

  function sendFavorite(item: FavoriteEmoji, source: { uri: string; release?: () => void }) {
    if (!thread.chatId.current || !client.imageStorage || readOnly || voiceBusy
      || pickingPhotosRef.current) return false;
    const path = `chat/${randomUuidLower()}.${item.ext}`;
    const contentType = chatImageMime(path);
    if (!contentType) return false;
    void send({
      key: makeIdempotencyKey("chat-msg"), sentAt: new Date().toISOString(),
      image: {
        input: { path, width: item.width, height: item.height },
        previewUri: source.uri, revokePreview: source.release, contentType,
      },
    });
    return true;
  }

  const describe = (err: unknown) => sendFailure(err, isGroup);

  function sendText(id: string, message: TextEnvelope) {
    textQueue.enqueue(id, message, item => {
      if (item.replyId && (client.isMessageRecalled?.(item.replyId) || client.isShareUnavailable?.(item.replyId))) {
        return Promise.reject(new Error("reply unavailable"));
      }
      return client.sendMessage(id, item.body, item.mentions, item.key);
    }, describe);
  }

  async function send(favorite?: FavoriteSend) {
    const plainText = draftText.get().trim();
    const activeReply = favorite ? undefined : visibleReply;
    const targetId = thread.chatId.current;
    const selected = favorite ? [favorite.image] : photoDraft.current;
    if (!favorite && !plainText && !selected.length) return;
    const text = favorite ? FAVORITE_STICKER_BODY : activeReply ? encodeChatReply(plainText, activeReply) : plainText;
    if (text === undefined) {
      toast("回复太长，请缩短文字或移除引用。");
      return;
    }
    if (Array.from(text).length > MAX_MESSAGE_LENGTH) {
      toast(`消息最多 ${MAX_MESSAGE_LENGTH} 字，请分段发送。`);
      return;
    }
    const storage = client.imageStorage;
    if (readOnly || voiceBusy || (!text && !selected.length) || (selected.length && !storage)
        || !targetId || pickingPhotosRef.current) return;
    if (!selected.length) {
      sendText(targetId, {
        key: makeIdempotencyKey("chat-msg"), body: text, text: plainText,
        mentions: isGroup ? mentionsRef.current : [], replyId: activeReply?.messageId,
      });
      draftSelection.current = undefined;
      setEmojiCaret(undefined);
      updateDraft("");
      updateMentions(() => []);
      setReply(undefined);
      setMentionOpen(false);
      setTray("none");
      onSending();
      return;
    }
    const key = favorite?.key ?? makeIdempotencyKey("chat-msg");
    const request = {
      kind: favorite ? "favorite" as const : "message" as const,
      key, body: text, text: plainText, images: [...selected],
      mentions: !favorite && isGroup ? [...mentionsRef.current] : [],
      replyId: activeReply?.messageId, sentAt: favorite?.sentAt ?? new Date().toISOString(),
    };
    const completion = mediaQueue.send(targetId, request, client, readMediaBytes, describe);
    if (!favorite) {
      draftSelection.current = undefined;
      setEmojiCaret(undefined);
      photoDraft.current = [];
      setPhotos([]);
      updateDraft("");
      updateMentions(() => []);
      setReply(undefined);
      setTray("none");
      setMentionOpen(false);
    }
    onSending();
    try {
      await completion;
    } catch {
      // The account-owned queue retains the payload and its original key for retry.
    }
  }

  async function checkVoice() {
    if (checkingVoice.current) return;
    if (!client.listVoices) { toast("语音输入暂不可用。"); return; }
    checkingVoice.current = true;
    const session = thread.session.current;
    try {
      const result = await withRequestDeadline(() => client.listVoices!(), 1800);
      if (session !== thread.session.current) return;
      thread.offline.current = false;
      setVoiceStatus(result.input);
      if (voiceAvailability(result.input, voiceFeature)) {
        Keyboard.dismiss();
        setVoiceMode(true);
      } else toast("语音输入暂未开放。");
    } catch (error) {
      if (session !== thread.session.current) return;
      thread.offline.current = isConnectionError(error);
      toast(thread.offline.current ? "当前无网络，联网后可发送语音。" : "语音输入暂不可用。");
    } finally { checkingVoice.current = false; }
  }

  async function sendVoice(input: ChatVoiceInput, key: string) {
    const targetId = thread.chatId.current;
    if (!targetId || !client.sendVoice || readOnly) {
      throw new ApiProblemError(409, "INVALID_STATE", "CONFLICT", "DO_NOT_RETRY", "local");
    }
    // The message has its own row from here on. The recorder and the text box do not wait for the network.
    void mediaQueue.send(targetId, { kind: "voice", input, key }, client, readMediaBytes, describe)
      .catch(() => undefined);
  }

  function toggleVoice() {
    setTray("none");
    if (!voiceMode && (thread.offline.current || hasConnectionIssue())) { toast("当前无网络，联网后可发送语音。"); return; }
    if (!voiceMode && mentions.length) { toast("请先移除提及，再切换语音。"); return; }
    if (!voiceMode && (client.listVoices || voiceEnabled !== true)) { void checkVoice(); return; }
    if (voiceMode) {
      focusAfterPanel.current = true;
      setVoiceMode(false);
    } else {
      Keyboard.dismiss();
      setMentionOpen(false);
      setVoiceMode(true);
    }
  }

  function toggleAttachments() {
    setVoiceMode(false);
    setMentionOpen(false);
    if (tray !== "attachments") Keyboard.dismiss();
    setTray(tray === "attachments" ? "none" : "attachments");
  }

  function toggleEmoji() {
    setVoiceMode(false);
    if (tray === "emoji") {
      setTray("none");
      inputRef.current?.focus();
    } else {
      Keyboard.dismiss();
      setMentionOpen(false);
      setTray("emoji");
    }
  }

  function insertEmoji(emoji: string): boolean {
    if (!chat || readOnly || voiceBusy) return false;
    const next = insertChatEmoji(draftText.get(), emoji, draftSelection.current, MAX_MESSAGE_LENGTH);
    if (!next) {
      toast(`消息最多 ${MAX_MESSAGE_LENGTH} 字，请删减后再插入表情。`);
      return false;
    }
    draftSelection.current = next.selection;
    setEmojiCaret(next.selection);
    updateDraft(next.text);
    return true;
  }

  const input: Pick<ComponentProps<typeof TextInput>, "onChangeText" | "onFocus" | "onBlur" | "onSelectionChange"> = {
    onChangeText(value) {
      // Words that were put back can be over the limit together: shortening them has to stay possible.
      if (Array.from(value).length > MAX_MESSAGE_LENGTH && value.length >= draftText.get().length) {
        toast(`消息最多 ${MAX_MESSAGE_LENGTH} 字，请删减后再输入。`);
        return;
      }
      setEmojiCaret(undefined);
      updateDraft(value);
    },
    onFocus() {
      inputFocused.current = true;
      setFocused(true);
      setTray("none");
    },
    onBlur() {
      inputFocused.current = false;
      setFocused(false);
    },
    onSelectionChange({ nativeEvent }) {
      if (inputFocused.current) draftSelection.current = nativeEvent.selection;
    },
  };

  return {
    text: draftText, inputRef, input, focused,
    /** Where an emoji was just put: the caret goes behind it. */
    caret: emojiCaret,
    adoptDraft, putBack,
    /** Stores the words on the screen again: a chat that was not found took its stored draft along. */
    keepDraft: () => saveDraft(draftText.get(), mentionsRef.current),
    /** The panels and the keyboard go; what is written stays. */
    close() {
      setTray("none");
      setMentionOpen(false);
      Keyboard.dismiss();
    },
    /** These words go into the input, to be written on at once. */
    edit(text: string) {
      putBack(text);
      if (tray !== "none" || voiceMode) {
        focusAfterPanel.current = true;
        setTray("none");
        setVoiceMode(false);
      } else inputRef.current?.focus();
    },
    reply: visibleReply,
    /** The next message answers this one. `whenClosed` gets the focusing to do once a menu in front has closed. */
    replyTo(target: QuoteInput, whenClosed?: (focus: () => void) => void) {
      setTray("none");
      setVoiceMode(false);
      setReply({ messageId: target.messageId, speaker: target.speaker, excerpt: target.text });
      cancelQuoteFocus();
      if (whenClosed) whenClosed(() => inputRef.current?.focus());
      else {
        quoteFocusTimer.current = setTimeout(() => {
          quoteFocusTimer.current = null;
          if (appActive) inputRef.current?.focus();
        }, 80);
      }
    },
    dropReply: () => setReply(undefined),
    replyRecalled: (messageId: string) => setReply(current => recalledReply(current, id => id === messageId)),
    mentions, mentionOpen, toggleMentions: () => setMentionOpen(value => !value),
    toggleMention: (id: string) => updateMentions(current => current.includes(id) ? current.filter(entry => entry !== id) : [...current, id]),
    tray, toggleAttachments, toggleEmoji, insertEmoji,
    photos, pickingPhotos, pickPhotos: (source: "library" | "camera") => void pickPhotos(source), removePhoto,
    /** This phone can record and the server takes recordings. */
    voiceInput,
    /** What the server says about voice; unknown until it has answered. */
    voiceEnabled, voiceMode, voiceBusy, setVoiceBusy, toggleVoice, sendVoice,
    send: () => void send(), sendFavorite,
    /** A message that failed goes out once more, as it was. */
    sendAgain: sendText,
  };
}
