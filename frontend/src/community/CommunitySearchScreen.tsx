import { FollowActorRow, useListFollows, type FollowState } from "./useListFollows";
import { relationships } from "./detailSnapshot";
import type { PostStore } from "./postReactionStore";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { FlatList, Keyboard, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { ActorContext, CommunitySearchCategory, CommunitySearchItem } from "../../../contracts/community.ts";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { LiquidSegmentedControl } from "../components/LiquidSegmentedControl";
import { PressableScale } from "../components/PressableScale";
import type { CommunityTarget } from "../state/navigation";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import type { CommunityClient } from "./client";
import { ActorLine } from "./ActorLine";
import { CommunityButton, useCommunityStyles } from "../components/kit";
import {
  addRecentSearch,
  mergeSearchResults,
  nextSearchCursor,
  readRecentSearches,
  recentSearchKey,
  SEARCH_CATEGORIES,
  SEARCH_DEBOUNCE_MS,
  SEARCH_QUERY_LIMIT,
  SEARCH_TIMEOUT_MS,
  searchErrorMessage,
  searchQuery,
  searchResultKey,
  searchResultTarget,
} from "./search";
import { SEED_TOPICS } from "./topic-text";
import { useTopicSuggestions } from "./useTopicSuggestions";

const TOUCH_TARGET = 44;
const SEARCH_TABS = SEARCH_CATEGORIES.map(({ id, label }) => ({ key: id, label }));

type Results = {
  key: string;
  items: CommunitySearchItem[];
  nextCursor: string | null;
  requestedCursors: string[];
  loading: boolean;
  error?: { title: string; cursor?: string };
};

export function CommunitySearchScreen({
  store,
  ownerId,
  viewer,
  client,
  onChanged,
  revision,
  followRevision,
  visible = true,
  initialQuery,
  initialCategory,
  onBack,
  onNavigate,
}: {
  store: PostStore;
  ownerId: string;
  viewer: ActorContext;
  client: CommunityClient;
  onChanged: () => void;
  revision: number;
  followRevision: number;
  visible?: boolean;
  initialQuery?: string;
  initialCategory?: CommunitySearchCategory;
  onBack?: () => void;
  onNavigate: (target: CommunityTarget) => void;
}) {
  const { search, topics: readTopics } = client;
  const s = useCommunityStyles();
  const { ui } = useSkin();
  const ls = useThemedStyles(createLocalStyles);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);

  const [input, setInput] = useState(initialQuery ?? "");
  const [category, setCategory] = useState<CommunitySearchCategory>(initialCategory ?? "ALL");
  const [results, setResults] = useState<Results>();
  const [recent, setRecent] = useState<string[]>();
  const [historyVersion, setHistoryVersion] = useState(0);
  const [historyError, setHistoryError] = useState("");
  const writing = useRef(false);
  const [savingHistory, setSavingHistory] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const query = searchQuery(input);
  const hasInput = input.trim().replace(/^@+/, "").trim().length > 0;
  const hotTopics = useTopicSuggestions(readTopics, viewer, "", visible && !hasInput);
  const key = JSON.stringify([viewer.kind, viewer.id, query, category]);
  const invalidQuery = !query && hasInput;
  const visibleResult = results?.key === key ? results : undefined;
  const historyKey = recentSearchKey(ownerId);
  const { kind: viewerKind, id: viewerId } = viewer;

  useEffect(() => {
    if (initialQuery !== undefined) {
      setInput(initialQuery);
      setResults(undefined);
    }
    if (initialCategory !== undefined) {
      setCategory(initialCategory);
    }
  }, [initialQuery, initialCategory]);

  // Not on the way back from a result: the keyboard would cover the list.
  const typed = useRef(hasInput);
  typed.current = hasInput;
  useEffect(() => {
    if (!visible || initialQuery || typed.current) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const raf = requestAnimationFrame(() => {
      if (cancelled) return;
      timer = setTimeout(() => {
        if (!cancelled) inputRef.current?.focus();
      }, 80);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
    };
  }, [visible, initialQuery]);

  useEffect(() => {
    let current = true;
    setHistoryError("");
    void AsyncStorage.getItem(historyKey).then(raw => {
      if (current) setRecent(readRecentSearches(raw));
    }).catch(() => {
      if (current) setHistoryError("无法读取近期搜索。");
    });
    return () => { current = false; };
  }, [historyKey, historyVersion]);

  async function writeRecent(next: string[]) {
    if (!recent || writing.current) return;
    writing.current = true;
    setSavingHistory(true);
    setHistoryError("");
    try {
      if (next.length) await AsyncStorage.setItem(historyKey, JSON.stringify(next));
      else await AsyncStorage.removeItem(historyKey);
      setRecent(next);
    } catch {
      setHistoryError("未能更新近期搜索，请重试。");
    } finally {
      writing.current = false;
      setSavingHistory(false);
    }
  }

  const run = useCallback(async (cursor?: string) => {
    if (!query || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setResults(previous => ({
      key,
      items: cursor && previous?.key === key ? previous.items : [],
      nextCursor: cursor ?? null,
      requestedCursors: cursor && previous?.key === key ? previous.requestedCursors : [],
      loading: true,
    }));
    function showError(title: string) {
      setResults(previous => previous?.key === key
        ? { ...previous, loading: false, error: { title, cursor } } : previous);
    }
    const timeout = setTimeout(() => {
      if (request.current !== controller) return;
      request.current = undefined;
      controller.abort();
      showError("搜索超时，请重试。");
    }, SEARCH_TIMEOUT_MS);
    controller.signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
    try {
      const page = await search({ kind: viewerKind, id: viewerId }, { query, category, cursor }, controller.signal);
      if (controller.signal.aborted) return;
      const social = relationships(client, { kind: viewerKind, id: viewerId });
      for (const item of page.items) if (item.type === "ACTOR") social.heard({ ...item, id: item.actor.id });
      setResults(previous => {
        if (previous?.key !== key) return previous;
        const requestedCursors = cursor ? [...previous.requestedCursors, cursor] : [];
        return {
          key,
          items: mergeSearchResults(previous.items, page.items),
          requestedCursors,
          nextCursor: nextSearchCursor(page.nextCursor, requestedCursors),
          loading: false,
        };
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      showError(searchErrorMessage(error));
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) request.current = undefined;
    }
  }, [client, search, query, viewerKind, viewerId, category, key]);

  const found = useRef<string>(undefined);
  found.current = results && !results.loading && !results.error ? results.key : undefined;
  const foundAt = useRef(revision);
  useLayoutEffect(() => {
    if (!visible || !query) return;
    // Back from a result: the list is still here, and so is the place in it, unless somebody was blocked or a post went meanwhile.
    const timer = found.current === key && foundAt.current === revision ? undefined : setTimeout(() => {
      foundAt.current = revision;
      void run();
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      request.current?.abort();
      request.current = undefined;
    };
  }, [search, query, key, run, visible]);

  useEffect(() => {
    const { following } = relationships(client, { kind: viewerKind, id: viewerId });
    setResults(previous => previous && { ...previous, items: previous.items.map(item =>
      item.type === "ACTOR" ? { ...item, following: following.get(item.actor.id) ?? item.following } : item) });
  }, [client, followRevision, viewerKind, viewerId]);
  useEffect(() => store.subscribePrependedPosts((_, event) => {
    if (event.type === "remove") setResults(previous => previous && { ...previous,
      items: previous.items.filter(item => item.type !== "POST" || item.id !== event.tempId) });
  }), [store]);

  function changeInput(value: string, nextCategory?: CommunitySearchCategory) {
    if (searchQuery(value) !== query) setResults(undefined);
    if (nextCategory && nextCategory !== category) {
      setResults(undefined);
      setCategory(nextCategory);
    }
    setInput(value);
  }

  function rememberQuery(explicit?: string) {
    const target = explicit ? searchQuery(explicit) : query;
    if (recent && target) void writeRecent(addRecentSearch(recent, target));
  }

  function pickSuggestion(term: string, nextCategory?: CommunitySearchCategory) {
    changeInput(term, nextCategory);
    rememberQuery(term);
    Keyboard.dismiss();
  }

  function openResult(result: CommunitySearchItem) {
    rememberQuery();
    Keyboard.dismiss();
    onNavigate(searchResultTarget(result));
  }

  const known = new Map<string, FollowState>();
  if (visible) {
    for (const item of visibleResult?.items ?? []) {
      if (item.type === "ACTOR") known.set(item.actor.id, item);
    }
  }
  const follows = useListFollows(client, viewer, [...known.keys()], revision, (id, following) => {
    setResults(previous => previous && { ...previous, items: previous.items.map(item =>
      item.type === "ACTOR" && item.actor.id === id ? { ...item, following } : item) });
    onChanged();
  }, known);
  return (
    <View style={s.page}>
      {follows.sheet}
      {!!follows.error && <Text style={s.error} accessibilityRole="alert">{follows.error}</Text>}
      {/* Single-line SafeArea Header: [<] + [Search Glass Capsule] */}
      <View style={ls.headerRow}>
        {onBack && (
          <PressableScale
            haptic="impactLight"
            accessibilityRole="button"
            accessibilityLabel="返回"
            onPress={() => {
              Keyboard.dismiss();
              onBack();
            }}
            style={ls.backBtn}
            contentStyle={ls.backBtnInner}
          >
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name="chevron-back" size={20} color={ui.ink} />
          </PressableScale>
        )}

        <View style={ls.searchCapsule}>
          <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <Ionicons name="search-outline" size={17} color={ui.muted} />
          <TextInput
            ref={inputRef}
            accessibilityLabel="搜索社区"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={SEARCH_QUERY_LIMIT * 2}
            onChangeText={text => changeInput(text)}
            onSubmitEditing={() => rememberQuery()}
            placeholder="搜索昵称、@账号、#话题或公开动态"
            placeholderTextColor={ui.placeholder}
            returnKeyType="search"
            style={ls.searchInput}
            value={input}
          />
          {input !== "" && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="清除搜索词"
              hitSlop={8}
              onPress={() => changeInput("")}
              style={ls.clearCircle}
            >
              <Ionicons name="close" size={14} color={ui.muted} />
            </Pressable>
          )}
        </View>
      </View>

      {!hasInput ? (
        /* Discovery State: hide 4 result tabs, show Recent Searches + Recommended Topics */
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={ls.discoveryContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        >
          <View style={ls.sectionGroup}>
            <View style={ls.sectionHeader}>
              <Text style={ls.sectionTitle}>推荐话题</Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
              contentContainerStyle={ls.hotTopics}>
              {(hotTopics.length ? hotTopics : SEED_TOPICS).map(topic => (
                <Pressable
                  key={topic}
                  accessibilityRole="button"
                  accessibilityLabel={`探索话题 ${topic}`}
                  onPress={() => { Keyboard.dismiss(); onNavigate({ type: "topic", topic }); }}
                  style={({ pressed }) => [ls.topicPill, pressed && { opacity: 0.72 }]}
                >
                  <Text style={ls.topicPillText} numberOfLines={1}>#{topic}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>

          {!!recent?.length && (
            <View style={ls.sectionGroup}>
              <View style={ls.sectionHeader}>
                <Text style={ls.sectionTitle}>最近搜索</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="清空最近搜索"
                  disabled={savingHistory}
                  hitSlop={8}
                  onPress={() => void writeRecent([])}
                  style={({ pressed }) => [ls.trashBtn, pressed && { opacity: 0.65 }]}
                >
                  <Ionicons name="trash-outline" size={16} color={ui.muted} />
                </Pressable>
              </View>
              <View style={ls.pillWrap}>
                {recent.map(term => (
                  <Pressable
                    key={term}
                    accessibilityRole="button"
                    accessibilityLabel={`搜索 ${term}`}
                    onPress={() => pickSuggestion(term)}
                    style={({ pressed }) => [ls.glassPill, pressed && { opacity: 0.72 }]}
                  >
                    <Text style={ls.glassPillText} numberOfLines={1}>{term}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {historyError !== "" && (
            <View style={s.card}>
              <Text accessibilityRole="alert" style={s.error}>{historyError}</Text>
              {!recent && <CommunityButton label="重试读取" onPress={() => setHistoryVersion(value => value + 1)} />}
            </View>
          )}
        </ScrollView>
      ) : (
        /* Result State: expand 4 category tabs + result list */
        <FlatList
          data={query ? visibleResult?.items ?? [] : []}
          keyExtractor={searchResultKey}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          contentContainerStyle={[s.content, s.feedContent]}
          ListHeaderComponent={
            <View style={ls.tabsWrap}>
              <LiquidSegmentedControl
                items={SEARCH_TABS}
                selected={category}
                onSelect={nextKey => {
                  if (nextKey === category) return;
                  setResults(undefined);
                  setCategory(nextKey);
                }}
              />
            </View>
          }
          renderItem={({ item }) => item.type === "ACTOR" ? (
            <FollowActorRow actor={item.actor} action={follows.action} onPress={() => openResult(item)} />
          ) : (
            <Pressable accessibilityRole="button" accessibilityLabel={`查看动态，${item.excerpt}`}
              style={s.card} onPress={() => openResult(item)}>
              <ActorLine actor={item.author} subtitle={`@${item.author.handle}`} />
              <Text style={s.body} numberOfLines={3}>{item.excerpt}</Text>
            </Pressable>
          )}
          ListEmptyComponent={
            invalidQuery ? (
              <GlassEmptyState
                icon="alert-circle-outline"
                title="请调整搜索词"
                subtitle={`限 ${SEARCH_QUERY_LIMIT} 个字，请去掉换行或控制字符。`}
              />
            ) : query && (!visibleResult || visibleResult.loading) ? (
              <View style={ls.loadingWrap}>
                <DewdropLoader size="md" accessibilityLabel="正在搜索社区内容" />
              </View>
            ) : query && visibleResult?.error ? (
              <GlassEmptyState
                icon="cloud-offline-outline"
                title={visibleResult.error.title}
                actionLabel="重试"
                onAction={() => void run(visibleResult.error?.cursor)}
              />
            ) : query && !visibleResult?.nextCursor ? (
              <GlassEmptyState
                icon="search-outline"
                title="没有找到相关内容"
                subtitle="换个昵称、@账号或 #话题试试"
              />
            ) : undefined
          }
          ListFooterComponent={
            visibleResult?.error && visibleResult.items.length > 0 ? (
              <GlassEmptyState compact icon="cloud-offline-outline" title={visibleResult.error.title}
                actionLabel="重试" onAction={() => void run(visibleResult.error?.cursor)} />
            ) : !!query && visibleResult?.nextCursor && !visibleResult.error && (!visibleResult.loading || visibleResult.items.length > 0) ? (
              <CommunityButton
                label={visibleResult.loading ? "正在加载…" : "加载更多"}
                disabled={visibleResult.loading}
                onPress={() => void run(visibleResult.nextCursor ?? undefined)}
              />
            ) : undefined
          }
        />
      )}
    </View>
  );
}

const createLocalStyles = (ui: UiPalette) =>
  StyleSheet.create({
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: CHROME.screenInset,
      paddingTop: 6,
      paddingBottom: 10,
    },
    backBtn: {
      width: TOUCH_TARGET,
      height: TOUCH_TARGET,
      borderRadius: RADIUS.pill,
      overflow: "hidden",
    },
    backBtnInner: {
      width: TOUCH_TARGET,
      height: TOUCH_TARGET,
      alignItems: "center",
      justifyContent: "center",
    },
    searchCapsule: {
      flex: 1,
      minWidth: 0,
      minHeight: TOUCH_TARGET,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      borderRadius: RADIUS.pill,
      overflow: "hidden",
    },
    searchInput: {
      position: "relative",
      flex: 1,
      minWidth: 0,
      minHeight: TOUCH_TARGET,
      fontSize: 15,
      color: ui.ink,
      paddingVertical: 0,
    },
    clearCircle: {
      width: 24,
      height: 24,
      borderRadius: RADIUS.pill,
      backgroundColor: ui.accentWash,
      alignItems: "center",
      justifyContent: "center",
    },
    discoveryContent: {
      paddingHorizontal: CHROME.screenInset,
      paddingTop: 10,
      paddingBottom: 32,
      gap: 20,
    },
    sectionGroup: {
      gap: 10,
    },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    sectionTitle: {
      fontSize: 13.5,
      fontWeight: "600",
      color: ui.muted,
    },
    trashBtn: {
      width: 30,
      height: 30,
      borderRadius: RADIUS.pill,
      alignItems: "center",
      justifyContent: "center",
    },
    pillWrap: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    glassPill: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: RADIUS.pill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.line,
      backgroundColor: ui.white,
    },
    glassPillText: {
      fontSize: 13.5,
      color: ui.ink,
    },
    hotTopics: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36 },
    topicPill: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: RADIUS.pill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.line,
      backgroundColor: ui.topicWash,
    },
    topicPillText: {
      fontSize: 13.5,
      fontWeight: "500",
      color: ui.topicInk,
    },
    tabsWrap: {
      marginBottom: 8,
    },
    loadingWrap: {
      paddingVertical: 48,
      alignItems: "center",
      justifyContent: "center",
    },
  });
