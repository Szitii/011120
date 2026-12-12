import { useMemo } from "react";
import type { ActorContext } from "../../../contracts/community";
import type { CommunityClient } from "./client";
import { InlineComposerSuggestions } from "./InlineComposerSuggestions";
import { useTopicSuggestions } from "./useTopicSuggestions";
import { mergeTopicCandidates, SEED_TOPICS, topicSuggestionInput } from "./topics";

export function TopicPicker({ viewer, readTopics, query, recentTopics, feedTopics, onSelect }: {
  viewer: ActorContext;
  readTopics: CommunityClient["topics"];
  query: string;
  recentTopics: readonly string[];
  feedTopics: readonly string[];
  onSelect: (topic: string) => void;
}) {
  const { query: normalizedQuery, canCreate } = topicSuggestionInput(query);
  const suggestions = useTopicSuggestions(readTopics, viewer, normalizedQuery, true);
  const candidates = useMemo(() => mergeTopicCandidates({
    recent: [...suggestions, ...recentTopics], feedTopics, seeds: SEED_TOPICS, query: normalizedQuery,
  }), [suggestions, recentTopics, feedTopics, normalizedQuery]);
  const create = canCreate && !candidates.some(topic => topic.toLowerCase() === normalizedQuery.toLowerCase());
  return <InlineComposerSuggestions label="话题联想" status={!create && !candidates.length ? "输入话题名称" : undefined} items={[
    ...(create ? [{ key: "create", label: `创建并添加 #${normalizedQuery}`, onPress: () => onSelect(normalizedQuery) }] : []),
    ...candidates.map(topic => ({ key: topic, label: `#${topic}`, onPress: () => onSelect(topic) })),
  ]} />;
}
