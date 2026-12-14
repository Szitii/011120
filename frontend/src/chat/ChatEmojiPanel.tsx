import AsyncStorage from "@react-native-async-storage/async-storage";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { CommunityButton } from "../community/components";
import { preparePostImage, type PreparedPostImage } from "../community/imagePrep";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";
import type { UiPalette } from "../theme/skinTokens";
import { deleteFavoriteEmoji, listFavoriteEmoji, openFavoriteEmoji, pinFavoriteEmoji, saveFavoriteEmoji, subscribeFavoriteEmoji } from "./favorite-emoji-store";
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

export function ChatEmojiPanel({ ownerId, onInsert, onSendFavorite, onFavoriteToast, sendingDisabled }: {
  ownerId: string;
  onInsert: (emoji: string) => boolean;
  onSendFavorite?: SendFavorite;
  onFavoriteToast: (message: string) => void;
  sendingDisabled: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const { height } = useWindowDimensions();
  const [tab, setTab] = useState<"emoji" | "favorites">("emoji");
  const [selection, setSelection] = useState<ReadonlySet<string>>();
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
    {tab === "emoji" || !onSendFavorite ? <>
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
      onSend={onSendFavorite} onToast={onFavoriteToast} sendingDisabled={sendingDisabled}
      selection={selection} setSelection={setSelection} />}
    {onSendFavorite && !selection && <View accessibilityRole="tablist" style={styles.switcher}>
      {(["emoji", "favorites"] as const).map(key => (
        <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: tab === key }}
          onPress={() => setTab(key)} style={styles.segment}>
          <Text style={[styles.segmentLabel, tab === key && styles.selectedLabel]}>{key === "emoji" ? "Emoji" : "收藏"}</Text>
          {tab === key && <View style={styles.underline} />}
        </Pressable>
      ))}
    </View>}
  </View>;
}

function FavoriteGrid({ ownerId, maxHeight, onSend, onToast, sendingDisabled, selection, setSelection }: {
  ownerId: string;
  maxHeight: number;
  onSend: SendFavorite;
  onToast: (message: string) => void;
  sendingDisabled: boolean;
  selection?: ReadonlySet<string>;
  setSelection: Dispatch<SetStateAction<ReadonlySet<string> | undefined>>;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [items, setItems] = useState<FavoriteEmoji[]>();
  const [notice, setNotice] = useState("");
  const [work, setWork] = useState<"load" | "import" | "delete" | "pin" | undefined>("load");
  const [toDelete, setToDelete] = useState<ReadonlySet<string>>();
  const active = useRef(false);
  const pending = useRef(false);

  async function run(operation: "load" | "import" | "delete" | "pin", action: () => Promise<void>) {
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
          pin: "暂时无法调整顺序，请重试。",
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
    const unsubscribe = subscribeFavoriteEmoji(ownerId, setItems);
    return () => { active.current = false; unsubscribe(); };
  }, [ownerId]);

  function importImage() {
    void run("import", async () => {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"], quality: 1, allowsEditing: true, aspect: [1, 1],
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      });
      if (!active.current || picked.canceled || !picked.assets[0]) return;
      let prepared: PreparedPostImage | undefined;
      try {
        prepared = await preparePostImage(picked.assets[0]);
        if (!active.current) return;
        const result = await saveFavoriteEmoji(ownerId, prepared);
        if (active.current && result === "duplicate") onToast("已添加过该表情");
      } finally {
        prepared?.revokePreview?.();
      }
    });
  }

  function confirmDelete() {
    if (!toDelete) return;
    void run("delete", async () => {
      await deleteFavoriteEmoji(ownerId, toDelete);
      if (active.current) {
        setSelection(previous => previous && new Set([...previous].filter(id => !toDelete.has(id))));
        setToDelete(undefined);
      }
    });
  }

  function pinSelection() {
    if (!selection?.size) return;
    void run("pin", async () => {
      await pinFavoriteEmoji(ownerId, selection);
      if (active.current) setSelection(new Set());
    });
  }

  function toggleSelection(id: string) {
    setSelection(previous => {
      if (!previous) return previous;
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const selectedCount = selection?.size ?? 0;

  return <>
    {(selection || !!items?.length) && <View style={styles.editHeader}>
      <Pressable accessibilityRole="button" disabled={!!work} hitSlop={6} style={styles.editAction}
        onPress={() => { setNotice(""); setSelection(previous => previous ? undefined : new Set()); }}>
        <Text style={styles.editLabel}>{selection ? "完成" : "编辑"}</Text>
      </Pressable>
    </View>}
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
              {!selection && <Pressable accessibilityRole="button" accessibilityLabel="从相册导入" disabled={!!work}
                onPress={importImage} style={styles.importTile}>
                {work === "import" ? <DewdropLoader size="sm" /> : <Ionicons name="add" size={22} color={ui.accentInk} />}
              </Pressable>}
              {items.map((item, index) => <FavoriteTile key={item.id} item={item} index={index}
                onSend={source => onSend(item, source)}
                onDelete={() => { setNotice(""); setToDelete(new Set([item.id])); }}
                selected={selection?.has(item.id)} onToggle={() => toggleSelection(item.id)}
                busy={!!work} sendingDisabled={sendingDisabled} />)}
            </View>}
    </ScrollView>
    {selection && <View style={styles.editFooter}>
      <Pressable accessibilityRole="button" disabled={!selectedCount || !!work} onPress={pinSelection}
        style={[styles.editAction, (!selectedCount || !!work) && styles.disabledAction]}>
        {work === "pin" ? <DewdropLoader size="sm" /> : <Text style={styles.editLabel}>移到最前</Text>}
      </Pressable>
      <Pressable accessibilityRole="button" disabled={!selectedCount || !!work}
        onPress={() => { setNotice(""); setToDelete(selection); }}
        style={[styles.editAction, (!selectedCount || !!work) && styles.disabledAction]}>
        <Text style={styles.deleteLabel}>删除 ({selectedCount})</Text>
      </Pressable>
    </View>}
    <GlassConfirmSheet visible={!!toDelete} title="删除收藏表情"
      message={notice || `从本机收藏中移除这 ${toDelete?.size ?? 0} 张表情？`}
      confirmLabel="删除" danger busy={work === "delete"} onConfirm={confirmDelete}
      onClose={() => { setNotice(""); setToDelete(undefined); }} />
  </>;
}

function FavoriteTile({ item, index, busy, sendingDisabled, onSend, onDelete, selected, onToggle }: {
  item: FavoriteEmoji;
  index: number;
  busy: boolean;
  sendingDisabled: boolean;
  onSend: (source: NonNullable<Awaited<ReturnType<typeof openFavoriteEmoji>>>) => boolean;
  onDelete: () => void;
  selected?: boolean;
  onToggle: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [uri, setUri] = useState<string>();
  const retainSource = useRef<(() => { uri: string; release: () => void }) | undefined>(undefined);
  useEffect(() => {
    let active = true;
    let release: (() => void) | undefined;
    void openFavoriteEmoji(item).then(source => {
      if (!active) { source?.release?.(); return; }
      setUri(source?.uri);
      if (!source) return;
      // Retain the already-rendered preview for the outgoing bubble, even if this tile unmounts.
      let users = 1;
      release = () => { if (--users === 0) source.release?.(); };
      retainSource.current = () => {
        users++;
        let held = true;
        return {
          uri: source.uri,
          release: () => { if (held) { held = false; release?.(); } },
        };
      };
    }).catch(() => undefined);
    return () => {
      active = false;
      retainSource.current = undefined;
      release?.();
    };
  }, [item.id, item.ext]);

  function send() {
    const source = retainSource.current?.();
    if (source && !onSend(source)) source.release();
  }

  const editing = selected !== undefined;
  return (
    <Pressable style={styles.favoriteTile} accessibilityRole={editing ? "checkbox" : "button"} accessibilityLabel={`收藏表情 ${index + 1}`}
      accessibilityState={editing ? { checked: selected } : undefined}
      accessibilityHint={editing ? undefined : sendingDisabled || !uri ? "长按可删除" : "点按发送，长按删除"}
      accessibilityActions={editing ? undefined : [{ name: "delete", label: "删除收藏表情" }]}
      onAccessibilityAction={event => { if (!busy && event.nativeEvent.actionName === "delete") onDelete(); }}
      disabled={busy} onPress={editing ? onToggle : uri && !sendingDisabled ? send : undefined} onLongPress={editing ? undefined : onDelete}>
      {uri ? <Image source={{ uri }} style={styles.favoriteImage} contentFit="contain" transition={0} />
        : <Ionicons name="image-outline" size={20} color={ui.secondaryIcon} />}
      {editing && <View pointerEvents="none" style={[styles.checkCircle, selected && styles.checkSelected]}>
        {selected && <Ionicons name="checkmark" size={11} color={ui.onAccent} />}
      </View>}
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
  editHeader: { flexDirection: "row", justifyContent: "flex-end" },
  editFooter: { flexDirection: "row", justifyContent: "space-between",
    borderTopWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
  editAction: { minHeight: 36, minWidth: 44, paddingHorizontal: 8, alignItems: "center", justifyContent: "center" },
  editLabel: { fontSize: 13, fontWeight: "600", color: ui.accentInk },
  deleteLabel: { fontSize: 13, fontWeight: "600", color: ui.danger },
  disabledAction: { opacity: 0.42 },
  checkCircle: { position: "absolute", top: 0, right: 0, width: 17, height: 17,
    borderRadius: RADIUS.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.muted,
    backgroundColor: ui.background[0], alignItems: "center", justifyContent: "center" },
  checkSelected: { backgroundColor: ui.accent, borderColor: ui.accent },
  meta: { color: ui.muted, paddingVertical: 10 },
});
