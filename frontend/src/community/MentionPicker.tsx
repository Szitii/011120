import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { ActorContext, CommunityActor } from "../../../contracts/community";
import type { Chat } from "../../../contracts/chat";
import type { OwnerCompanionSummary } from "../contracts";
import { InlineComposerSuggestions } from "./InlineComposerSuggestions";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import type { CommunityClient } from "./client";
import { CommunityRequestScope } from "./request-scope";
import { useCommunityStyles } from "./components";
import { SEARCH_DEBOUNCE_MS, SEARCH_TIMEOUT_MS, searchMentionActors, searchQuery } from "./search";

export const MAX_MENTIONS = 10;
export type Mention = Pick<CommunityActor, "id" | "displayName" | "handle">;

export function MentionChips({ mentions, onRemove, disabled }: {
  mentions: Mention[];
  onRemove: (id: string) => void;
  disabled: boolean;
}) {
  const s = useCommunityStyles();
  const { ui } = useSkin();
  if (!mentions.length) return null;
  return <View style={s.row}>
    <Text style={s.meta}>提及</Text>
    {mentions.map(mention => (
      <Pressable
        key={mention.id}
        accessibilityRole="button"
        accessibilityLabel={`移除提及 ${mention.displayName}（@${mention.handle}）`}
        disabled={disabled}
        onPress={() => onRemove(mention.id)}
        style={({ pressed }) => [
          {
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: RADIUS.pill,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: ui.line,
            backgroundColor: ui.topicWash,
          },
          disabled && { opacity: 0.5 },
          pressed && !disabled && { opacity: 0.72 },
        ]}
      >
        <Text style={{ fontSize: 12.5, fontWeight: "500", color: ui.topicInk }}>
          @{mention.displayName} ×
        </Text>
      </Pressable>
    ))}
  </View>;
}

export function MentionPicker({
  client,
  viewer,
  selfId,
  related = [],
  ownedCompanions = [],
  listChats,
  selected,
  onChange,
  input,
}: {
  client: CommunityClient;
  viewer: ActorContext;
  selfId: string;
  related?: CommunityActor[];
  ownedCompanions?: OwnerCompanionSummary[];
  listChats?: () => Promise<{ items: Chat[] }>;
  selected: Mention[];
  onChange: (mentions: Mention[], inserted?: Mention) => void;
  input: string;
}) {
  const [matches, setMatches] = useState<{ key: string; items?: CommunityActor[]; error?: string }>();
  const [items, setItems] = useState<CommunityActor[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [next, setNext] = useState<string>();
  const scope = useRef(new CommunityRequestScope());
  const query = searchQuery(input);
  const searchKey = JSON.stringify([viewer.kind, viewer.id, query]);
  const matching = matches?.key === searchKey ? matches : undefined;
  const { kind, id } = viewer;

  useLayoutEffect(() => {
    if (!query) return;
    const request = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const debounce = setTimeout(() => {
      timeout = setTimeout(() => {
        request.abort();
        setMatches({ key: searchKey, error: "搜索超时，请重试。" });
      }, SEARCH_TIMEOUT_MS);
      void searchMentionActors(client.search, { kind, id }, query, request.signal).then(actors => {
        if (!request.signal.aborted) setMatches({ key: searchKey, items: actors });
      }).catch(() => {
        if (!request.signal.aborted) {
          request.abort();
          setMatches({ key: searchKey, error: "搜索暂不可用" });
        }
      }).finally(() => clearTimeout(timeout));
    }, SEARCH_DEBOUNCE_MS);
    return () => { request.abort(); clearTimeout(debounce); clearTimeout(timeout); };
  }, [client, kind, id, query, searchKey]);

  useEffect(() => {
    const request = scope.current;
    const current = request.begin();
    void client.following(viewer, next).then(page => {
      if (!current()) return;
      setItems(previous => [...(next ? previous : []), ...page.items.map(item => item.actor)]);
      setCursor(page.nextCursor === next ? null : page.nextCursor);
    }).catch(() => undefined);
    return () => request.invalidate();
  }, [client, viewer.kind, viewer.id, next]);

  useEffect(() => {
    if (!listChats) return;
    let active = true;
    void listChats()
      .then(res => {
        if (active && Array.isArray(res?.items)) setChats(res.items);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [listChats]);

  const myCompanionActors = useMemo<CommunityActor[]>(() => {
    const out: CommunityActor[] = [];
    const seen = new Set<string>();
    for (const item of ownedCompanions) {
      if (!item.socialReady || !item.socialTwinId || item.socialTwinId === selfId || seen.has(item.socialTwinId)) continue;
      seen.add(item.socialTwinId);
      out.push({
        id: item.socialTwinId,
        displayName: item.displayName,
        handle: item.handle ?? item.displayName,
        kind: "AI",
        bio: "",
        avatar: item.avatar ?? null,
      });
    }
    return out;
  }, [ownedCompanions, selfId]);

  const myCompanionIdSet = useMemo(
    () => new Set(myCompanionActors.map(actor => actor.id)),
    [myCompanionActors],
  );

  const recentChatActors = useMemo<CommunityActor[]>(() => {
    const knownById = new Map<string, CommunityActor>();
    const knownByName = new Map<string, CommunityActor>();
    for (const actor of [...related, ...items]) {
      if (actor.id === selfId) continue;
      knownById.set(actor.id, actor);
      knownByName.set(actor.displayName, actor);
    }
    const companionById = new Map(ownedCompanions.map(c => [c.companionId, c]));
    const sortedChats = [...chats].sort((a, b) => {
      const ta = Date.parse(a.activeAt) || 0;
      const tb = Date.parse(b.activeAt) || 0;
      return tb - ta;
    });
    const out: CommunityActor[] = [];
    const seen = new Set<string>(myCompanionIdSet);
    for (const chat of sortedChats) {
      for (const member of chat.members) {
        const comp = companionById.get(member.companionId);
        const actor: CommunityActor | undefined = comp?.socialReady && comp.socialTwinId
          ? {
              id: comp.socialTwinId,
              displayName: comp.displayName,
              handle: comp.handle ?? comp.displayName,
              kind: "AI",
              bio: "",
              avatar: comp.avatar ?? null,
            }
          : knownById.get(member.companionId) ?? knownByName.get(member.displayName);
        if (!actor || actor.id === selfId || seen.has(actor.id)) continue;
        seen.add(actor.id);
        out.push(actor);
      }
    }
    for (const actor of [...related, ...items]) {
      if (actor.id === selfId || seen.has(actor.id)) continue;
      seen.add(actor.id);
      out.push(actor);
    }
    return out;
  }, [chats, items, myCompanionIdSet, ownedCompanions, related, selfId]);

  const chosen = new Set(selected.map(item => item.id));
  const candidates = new Map<string, CommunityActor>();
  for (const actor of [...(matching?.items ?? []), ...myCompanionActors, ...recentChatActors]) {
    if (actor.id === selfId || chosen.has(actor.id) || selected.length >= MAX_MENTIONS) continue;
    if (query && !(matching?.items?.includes(actor)) &&
      ![actor.displayName, actor.handle].some(value => value.toLowerCase().includes(query.toLowerCase()))) continue;
    candidates.set(actor.id, actor);
  }
  const suggestions = Array.from(candidates.values(), actor => ({
    key: actor.id, label: `@${actor.displayName}`, onPress: () => {
      const { id, displayName, handle } = actor;
      const mention = { id, displayName, handle };
      onChange([...selected, mention], mention);
    },
  }));
  if (!query && cursor && selected.length < MAX_MENTIONS) {
    suggestions.push({ key: "more", label: "更多关注", onPress: () => setNext(cursor) });
  }
  return <InlineComposerSuggestions label="提及联想" items={suggestions}
    status={suggestions.length ? undefined : selected.length >= MAX_MENTIONS ? "已达提及人数上限"
      : query ? matching?.error ?? (matching ? "没有匹配的用户或家机" : "正在搜索…")
      : "输入昵称查找用户或家机"} />;
}
