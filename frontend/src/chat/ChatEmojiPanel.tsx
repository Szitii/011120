import AsyncStorage from "@react-native-async-storage/async-storage";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { CommunityButton } from "../community/components";
import { preparePostImage, type PreparedPostImage } from "../community/imagePrep";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";
import type { UiPalette } from "../theme/skinTokens";
import { deleteFavoriteEmoji, listFavoriteEmoji, openFavoriteEmoji, saveFavoriteEmoji } from "./favorite-emoji-store";
import type { FavoriteEmoji } from "./favorite-emoji-index";
import { addRecentEmoji, EMOJI_GROUPS, emojiStorageKey, readRecentEmoji } from "./emoji";

type EmojiGroup = (typeof EMOJI_GROUPS)[number]["id"] | "recent";
const TABS = [{ id: "recent", title: "最近使用" }, ...EMOJI_GROUPS] as const;
const TOUCH_TARGET = 44;
const MAX_GRID_HEIGHT = 184;
const SCREEN_HEIGHT_SHARE = 0.24;
const pendingWrites = new Map<string, Promise<string[]>>();

function loadRecent(key: string): Promise<string[]> {
  return pendingWrites.get(key) ?? AsyncStorage.getItem(key).then(readRecentEmoji);
}

function rememberEmoji(key: string, emoji: string): Promise<string[]> {
  const writing = loadRecent(key).catch(() => AsyncStorage.getItem(key).then(readRecentEmoji)).then(async recent => {
    const next = addRecentEmoji(recent, emoji);
    await AsyncStorage.setItem(key, JSON.stringify(next));
    return next;
  });
  pendingWrites.set(key, writing);
  const finish = () => {
    if (pendingWrites.get(key) === writing) pendingWrites.delete(key);
  };
  void writing.then(finish, finish);
  return writing;
}

type SendFavorite = (item: FavoriteEmoji, image: NonNullable<Awaited<ReturnType<typeof openFavoriteEmoji>>>) => boolean;

export function ChatEmojiPanel({ ownerId, onInsert, onSendFavorite, sendingDisabled }: {
  ownerId: string;
  onInsert: (emoji: string) => boolean;
  onSendFavorite: SendFavorite;
  sendingDisabled: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const { height } = useWindowDimensions();
  const [tab, setTab] = useState<"emoji" | "favorites">("emoji");
  const [group, setGroup] = useState<EmojiGroup>("faces");
  const [recent, setRecent] = useState<string[]>();
  const [storageError, setStorageError] = useState(false);
  const generation = useRef(0);
  const key = emojiStorageKey(ownerId);

  useEffect(() => {
    const current = ++generation.current;
    void loadRecent(key).then(items => {
      if (current === generation.current) setRecent(items);
    }).catch(() => {
      if (current === generation.current) setStorageError(true);
    });
    return () => { generation.current++; };
  }, [key]);

  function selectEmoji(emoji: string) {
    if (!onInsert(emoji)) return;
    const current = ++generation.current;
    void rememberEmoji(key, emoji).then(items => {
      if (current !== generation.current) return;
      setRecent(items);
      setStorageError(false);
    }).catch(() => {
      if (current === generation.current) setStorageError(true);
    });
  }

  const items = group === "recent" ? recent ?? [] : EMOJI_GROUPS.find(item => item.id === group)?.items ?? [];
  const gridHeight = Math.max(TOUCH_TARGET, Math.min(MAX_GRID_HEIGHT, height * SCREEN_HEIGHT_SHARE));
  return <View style={styles.panel}>
    {tab === "emoji" ? <>
      <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabs}>
        {TABS.map(tab => <CommunityButton key={tab.id} label={tab.title} selected={tab.id === group}
          onPress={() => setGroup(tab.id)} />)}
      </ScrollView>
      <ScrollView key={group} keyboardShouldPersistTaps="always"
        style={{ maxHeight: gridHeight }}
        contentContainerStyle={styles.grid}>
        {items.map(emoji => <Pressable key={emoji} accessibilityRole="button" accessibilityLabel={`插入 ${emoji}`}
          onPress={() => selectEmoji(emoji)} style={styles.emoji}>
          <Text style={styles.glyph}>{emoji}</Text>
        </Pressable>)}
        {group === "recent" && storageError && <Text accessibilityLiveRegion="polite" style={styles.meta}>
          最近使用暂时无法同步到本机。
        </Text>}
        {group === "recent" && !storageError && items.length === 0 &&
          <Text style={styles.meta}>{recent ? "选过的表情会出现在这里。" : "正在读取最近使用…"}</Text>}
      </ScrollView>
    </> : <FavoriteGrid ownerId={ownerId} maxHeight={Math.max(156, gridHeight)}
      onSend={onSendFavorite} sendingDisabled={sendingDisabled} />}
    <View accessibilityRole="tablist" style={styles.switcher}>
      {(["emoji", "favorites"] as const).map(key => (
        <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: tab === key }}
          onPress={() => setTab(key)} style={styles.segment}>
          <Text style={[styles.segmentLabel, tab === key && styles.selectedLabel]}>{key === "emoji" ? "Emoji" : "收藏"}</Text>
          {tab === key && <View style={styles.underline} />}
        </Pressable>
      ))}
    </View>
  </View>;
}

function FavoriteGrid({ ownerId, maxHeight, onSend, sendingDisabled }: {
  ownerId: string;
  maxHeight: number;
  onSend: SendFavorite;
  sendingDisabled: boolean;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [items, setItems] = useState<FavoriteEmoji[]>();
  const [notice, setNotice] = useState("");
  const [work, setWork] = useState<"load" | "import" | "delete" | "send" | undefined>("load");
  const [toDelete, setToDelete] = useState<FavoriteEmoji>();
  const active = useRef(false);
  const pending = useRef(false);

  async function run(operation: "load" | "import" | "delete" | "send", action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setWork(operation);
    setNotice("");
    try {
      await action();
    } catch {
      if (active.current) {
        setNotice({
          load: "暂时无法读取收藏表情。",
          import: "无法导入这张图片，请换一张重试。",
          delete: "暂时无法删除，请重试。",
          send: "这张表情无法读取，可以长按删除后重新导入。",
        }[operation]);
      }
    } finally {
      pending.current = false;
      if (active.current) setWork(undefined);
    }
  }

  function reload() {
    void run("load", async () => {
      const next = await listFavoriteEmoji(ownerId);
      if (active.current) setItems(next);
    });
  }

  useEffect(() => {
    active.current = true;
    reload();
    return () => { active.current = false; };
  }, [ownerId]);

  function importImage() {
    void run("import", async () => {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"], quality: 1,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      });
      if (!active.current || picked.canceled || !picked.assets[0]) return;
      let prepared: PreparedPostImage | undefined;
      try {
        prepared = await preparePostImage(picked.assets[0]);
        if (!active.current) return;
        const next = await saveFavoriteEmoji(ownerId, prepared);
        if (active.current) setItems(next);
      } finally {
        prepared?.revokePreview?.();
      }
    });
  }

  function send(item: FavoriteEmoji) {
    void run("send", async () => {
      const source = await openFavoriteEmoji(item);
      if (!source) throw new Error("收藏文件不存在");
      if (!active.current || !onSend(item, source)) source.release?.();
    });
  }

  function confirmDelete() {
    if (!toDelete) return;
    void run("delete", async () => {
      const next = await deleteFavoriteEmoji(ownerId, toDelete);
      if (active.current) {
        setItems(next);
        setToDelete(undefined);
      }
    });
  }

  return <>
    <ScrollView keyboardShouldPersistTaps="always" style={{ maxHeight }}>
      {notice && items !== undefined ? <Text accessibilityLiveRegion="polite" style={styles.meta}>{notice}</Text> : null}
      {items === undefined ? (work === "load"
        ? <DewdropLoader size="sm" label="正在读取收藏" />
        : <GlassEmptyState compact icon="image-outline" title={notice || "暂时无法读取收藏表情"}
            actionLabel="重试" onAction={reload} />)
        : items.length === 0
          ? <GlassEmptyState compact icon="images-outline" title="还没有收藏表情"
              actionLabel="从相册导入" actionIcon="add" onAction={importImage} retrying={work === "import"} />
          : <View style={styles.grid}>
              <Pressable accessibilityRole="button" accessibilityLabel="从相册导入" disabled={!!work}
                onPress={importImage} style={styles.importTile}>
                {work === "import" ? <DewdropLoader size="sm" /> : <Ionicons name="add" size={22} color={ui.accentInk} />}
              </Pressable>
              {items.map((item, index) => <FavoriteTile key={item.id} item={item} index={index}
                onSend={() => send(item)} onDelete={() => { setNotice(""); setToDelete(item); }}
                busy={!!work} sendingDisabled={sendingDisabled} />)}
            </View>}
    </ScrollView>
    <GlassConfirmSheet visible={!!toDelete} title="删除收藏表情" message={notice || "从本机收藏中移除这张图片？"}
      confirmLabel="删除" danger busy={work === "delete"} onConfirm={confirmDelete}
      onClose={() => { setNotice(""); setToDelete(undefined); }} />
  </>;
}

function FavoriteTile({ item, index, busy, sendingDisabled, onSend, onDelete }: {
  item: FavoriteEmoji;
  index: number;
  busy: boolean;
  sendingDisabled: boolean;
  onSend: () => void;
  onDelete: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [uri, setUri] = useState<string>();
  useEffect(() => {
    let active = true;
    let release: (() => void) | undefined;
    void openFavoriteEmoji(item).then(source => {
      if (active) {
        release = source?.release;
        setUri(source?.uri);
      } else source?.release?.();
    }).catch(() => undefined);
    return () => { active = false; release?.(); };
  }, [item.id, item.ext]);

  return (
    <Pressable style={styles.favoriteTile} accessibilityRole="button" accessibilityLabel={`收藏表情 ${index + 1}`}
      accessibilityHint={sendingDisabled || !uri ? "长按可删除" : "点按发送，长按删除"}
      accessibilityActions={[{ name: "delete", label: "删除收藏表情" }]}
      onAccessibilityAction={event => { if (!busy && event.nativeEvent.actionName === "delete") onDelete(); }}
      disabled={busy} onPress={uri && !sendingDisabled ? onSend : undefined} onLongPress={onDelete}>
      {uri ? <Image source={{ uri }} style={styles.favoriteImage} contentFit="contain" transition={0} />
        : <Ionicons name="image-outline" size={20} color={ui.secondaryIcon} />}
    </Pressable>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  panel: { gap: 6, paddingBottom: 6 },
  tabs: { gap: 6, alignItems: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  emoji: { width: TOUCH_TARGET, height: TOUCH_TARGET, alignItems: "center", justifyContent: "center" },
  glyph: { fontSize: 22 },
  switcher: { alignSelf: "center", flexDirection: "row", gap: 16 },
  segment: { minWidth: 52, minHeight: 32, alignItems: "center", justifyContent: "center" },
  segmentLabel: { fontSize: 13, fontWeight: "600", color: ui.muted },
  selectedLabel: { color: ui.ink },
  underline: { position: "absolute", bottom: 1, width: 18, height: 2, borderRadius: RADIUS.pill, backgroundColor: ui.accentInk },
  favoriteTile: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  favoriteImage: { width: 44, height: 44, borderRadius: RADIUS.micro },
  importTile: { width: 48, height: 48, alignItems: "center", justifyContent: "center",
    borderRadius: RADIUS.control, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
  meta: { color: ui.muted, paddingVertical: 10 },
});
