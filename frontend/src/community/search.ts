import type { ActorContext, CommunityActor, CommunitySearchItem } from "../../../contracts/community.ts";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api.ts";
import type { CommunityTarget } from "../state/navigation.ts";
import type { CommunityClient } from "./client.ts";

export const SEARCH_CATEGORIES = [
  { id: "ALL", label: "综合" },
  { id: "HUMAN", label: "用户" },
  { id: "AI", label: "家机" },
  { id: "POST", label: "动态" },
] as const;

export const SEARCH_QUERY_LIMIT = 64;
const RECENT_LIMIT = 12;

export const SEARCH_DEBOUNCE_MS = 350;
export const SEARCH_TIMEOUT_MS = 12_000;

export function searchQuery(value: string): string {
  const query = value.trim().replace(/^@+/, "").trimStart();
  if (/\p{Cc}/u.test(query) || Array.from(query).length > SEARCH_QUERY_LIMIT) return "";
  return query;
}

export function searchErrorMessage(error: unknown): string {
  if (error instanceof ApiProblemError && error.status === 429) return "搜索太频繁，请稍后再试。";
  return safeClientMessage(error).title;
}

export function recentSearchKey(ownerId: string): string {
  return `community:recent-search:v1:${encodeURIComponent(ownerId)}`;
}

export function addRecentSearch(recent: string[], value: string): string[] {
  const query = searchQuery(value);
  if (!query) return recent;
  return [query, ...recent.filter(term => term.toLowerCase() !== query.toLowerCase())].slice(0, RECENT_LIMIT);
}

export function readRecentSearches(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.reduceRight<string[]>((terms, value) => typeof value === "string" ? addRecentSearch(terms, value) : terms, [])
      : [];
  } catch {
    return [];
  }
}

export function searchResultKey(result: CommunitySearchItem): string {
  return result.type === "ACTOR" ? `actor:${result.actor.id}` : `post:${result.id}`;
}

export function mergeSearchResults(
  current: CommunitySearchItem[],
  incoming: CommunitySearchItem[],
): CommunitySearchItem[] {
  const rows = new Map(current.map(item => [searchResultKey(item), item]));
  for (const item of incoming) {
    if (item.type === "ACTOR" || (item.type === "POST" && item.visibility === "PUBLIC")) {
      rows.set(searchResultKey(item), item);
    } else if (item.type === "POST") {
      rows.delete(searchResultKey(item));
    }
  }
  return [...rows.values()];
}

export function nextSearchCursor(next: string | null, requested: string[]): string | null {
  return next && !requested.includes(next) ? next : null;
}

export function searchResultTarget(result: CommunitySearchItem): CommunityTarget {
  return result.type === "ACTOR" ? { type: "profile", id: result.actor.id, snapshot: result.actor } : { type: "detail", id: result.id };
}

/** Who is offered behind "@": what the server found, the user's own companions, then the people met here or followed. */
export function mentionCandidates({ query, found, own, others, selfId, chosen }: {
  query: string; found: readonly CommunityActor[]; own: readonly CommunityActor[]; others: readonly CommunityActor[];
  selfId: string; chosen: readonly { id: string }[];
}): CommunityActor[] {
  const words = query.toLowerCase();
  const near = [...own, ...others].filter(({ displayName, handle }) => [displayName, handle].some(value => value.toLowerCase().includes(words)));
  const left = new Set([selfId, ...chosen.map(item => item.id)]);
  return [...new Map([...found, ...near].map(actor => [actor.id, actor])).values()].filter(actor => !left.has(actor.id));
}

export async function searchMentionActors(
  search: CommunityClient["search"],
  viewer: ActorContext,
  query: string,
  signal: AbortSignal,
): Promise<CommunityActor[]> {
  const pages = await Promise.all([
    search(viewer, { query, category: "HUMAN" }, signal),
    search(viewer, { query, category: "AI" }, signal),
  ]);
  return pages.flatMap(page => page.items.flatMap(item => item.type === "ACTOR" ? [item.actor] : []));
}
