import type { ActorContext } from "../../../contracts/community";
import type { CommunityClient } from "./client";
import { useTopicSuggestions } from "./useTopicSuggestions";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { BottomSheet } from "../components/BottomSheet";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { mergeTopicCandidates, SEED_TOPICS, topicQuery } from "./topics";

export function TopicPicker({
  visible,
  viewer,
  readTopics,
  initialQuery = "",
  recentTopics,
  feedTopics,
  onSelect,
  onClose,
}: {
  visible: boolean;
  viewer: ActorContext;
  readTopics: CommunityClient["topics"];
  initialQuery?: string;
  recentTopics: readonly string[];
  feedTopics: readonly string[];
  onSelect: (topic: string) => void;
  onClose: () => void;
}) {
  const { ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const [filterInput, setFilterInput] = useState(initialQuery);

  useEffect(() => {
    if (visible) setFilterInput(initialQuery);
  }, [visible, initialQuery]);

  const normalizedQuery = topicQuery(filterInput) ?? "";
  const suggestions = useTopicSuggestions(readTopics, viewer, filterInput, visible);
  const candidates = useMemo(
    () =>
      mergeTopicCandidates({
        recent: [...suggestions, ...recentTopics],
        feedTopics,
        seeds: SEED_TOPICS,
        query: normalizedQuery,
      }),
    [suggestions, recentTopics, feedTopics, normalizedQuery],
  );

  const hasExactMatch =
    normalizedQuery.length > 0 &&
    candidates.some(item => item.toLowerCase() === normalizedQuery.toLowerCase());

  return (
    <BottomSheet
      visible={visible}
      title="添加话题"
      avoidKeyboard
      onClose={onClose}
    >
      <View style={s.searchRow}>
        <Text style={s.hashPrefix}>#</Text>
        <TextInput
          accessibilityLabel="搜索或创建话题"
          value={filterInput}
          onChangeText={setFilterInput}
          placeholder="搜索已有话题或输入新话题…"
          placeholderTextColor={ui.placeholder}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={() => {
            if (normalizedQuery) onSelect(normalizedQuery);
          }}
          style={s.searchInput}
        />
        {filterInput.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="清空话题搜索"
            hitSlop={8}
            onPress={() => setFilterInput("")}
            style={s.clearBtn}
          >
            <Ionicons name="close-circle" size={16} color={ui.muted} />
          </Pressable>
        )}
      </View>

      <ScrollView style={s.list} contentContainerStyle={s.listContent} keyboardShouldPersistTaps="handled">
        {normalizedQuery.length > 0 && !hasExactMatch && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`创建并添加话题 ${normalizedQuery}`}
            onPress={() => onSelect(normalizedQuery)}
            style={({ pressed }) => [s.createRow, pressed && { opacity: 0.78 }]}
          >
            <View style={s.createBadge}>
              <Ionicons name="add" size={16} color={ui.accentInk} />
            </View>
            <Text style={s.createText} numberOfLines={1}>
              创建并添加 <Text style={s.createHighlight}>#{normalizedQuery}</Text>
            </Text>
          </Pressable>
        )}

        {candidates.map(topic => {
          const isRecent = recentTopics.some(r => r.toLowerCase() === topic.toLowerCase());
          return (
            <Pressable
              key={topic}
              accessibilityRole="button"
              accessibilityLabel={`选择话题 ${topic}`}
              onPress={() => onSelect(topic)}
              style={({ pressed }) => [s.topicRow, pressed && { opacity: 0.76 }]}
            >
              <Text style={s.topicLabel} numberOfLines={1}>
                #{topic}
              </Text>
              {isRecent && (
                <View style={s.recentPill}>
                  <Text style={s.recentText}>最近</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
    </BottomSheet>
  );
}

const createStyles = (ui: UiPalette) =>
  StyleSheet.create({
    searchRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: RADIUS.control,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.line,
      backgroundColor: ui.white,
      marginBottom: 10,
    },
    hashPrefix: {
      fontSize: 16,
      fontWeight: "700",
      color: ui.accentInk,
    },
    searchInput: {
      flex: 1,
      minWidth: 0,
      fontSize: 14.5,
      color: ui.ink,
      paddingVertical: 0,
    },
    clearBtn: {
      padding: 2,
    },
    list: {
      maxHeight: 280,
    },
    listContent: {
      gap: 6,
      paddingBottom: 6,
    },
    createRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 11,
      borderRadius: RADIUS.cardInner,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.line,
      backgroundColor: ui.accentWash,
    },
    createBadge: {
      width: 24,
      height: 24,
      borderRadius: RADIUS.pill,
      backgroundColor: ui.white,
      alignItems: "center",
      justifyContent: "center",
    },
    createText: {
      flex: 1,
      fontSize: 14.5,
      color: ui.ink,
    },
    createHighlight: {
      fontWeight: "700",
      color: ui.accentInk,
    },
    topicRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 11,
      borderRadius: RADIUS.cardInner,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.line,
      backgroundColor: ui.white,
    },
    topicLabel: {
      flex: 1,
      fontSize: 14.5,
      fontWeight: "600",
      color: ui.ink,
    },
    recentPill: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: RADIUS.pill,
      backgroundColor: ui.accentWash,
    },
    recentText: {
      fontSize: 11,
      fontWeight: "600",
      color: ui.accentInk,
    },
  });
