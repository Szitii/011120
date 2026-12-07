import AsyncStorage from "@react-native-async-storage/async-storage";
import { mergeTopicCandidates, normalizeTopicName } from "./topic-text";

export * from "./topic-text";

const MAX_RECENT_TOPICS = 20;

export function recentTopicsKey(ownerId: string): string {
  return `companion:recent-topics:v1:${encodeURIComponent(ownerId)}`;
}

export async function loadRecentTopics(ownerId: string): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(recentTopicsKey(ownerId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return mergeTopicCandidates({
      recent: parsed.filter((item): item is string => typeof item === "string"),
      feedTopics: [],
      seeds: [],
    }).slice(0, MAX_RECENT_TOPICS);
  } catch {
    return [];
  }
}

export async function recordRecentTopics(ownerId: string, topics: readonly string[]): Promise<string[]> {
  const normalized = topics.map(normalizeTopicName).filter(Boolean);
  if (normalized.length === 0) return loadRecentTopics(ownerId);
  const existing = await loadRecentTopics(ownerId);
  const merged = mergeTopicCandidates({
    recent: [...normalized.reverse(), ...existing],
    feedTopics: [],
    seeds: [],
  }).slice(0, MAX_RECENT_TOPICS);
  try {
    await AsyncStorage.setItem(recentTopicsKey(ownerId), JSON.stringify(merged));
  } catch {
    // Non-fatal local convenience cache
  }
  return merged;
}
