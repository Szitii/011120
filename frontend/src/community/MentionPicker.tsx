import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { ActorContext, CommunityActor } from "../../../contracts/community";
import type { OwnerCompanionSummary } from "../contracts";
import { InlineComposerSuggestions } from "./InlineComposerSuggestions";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import type { CommunityClient } from "./client";
import { ownActors } from "./own-actors";
import { CommunityRequestScope } from "./request-scope";
import { useCommunityStyles } from "../components/kit";
import { SEARCH_DEBOUNCE_MS, SEARCH_TIMEOUT_MS, mentionCandidates, searchMentionActors, searchQuery } from "./search";

export const MAX_MENTIONS = 10;
const NO_COMPANIONS: OwnerCompanionSummary[] = [];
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
  ownedCompanions = NO_COMPANIONS,
  selected,
  onChange,
  input,
}: {
  client: CommunityClient;
  viewer: ActorContext;
  selfId: string;
  related?: CommunityActor[];
  ownedCompanions?: OwnerCompanionSummary[];
  selected: Mention[];
  onChange: (mentions: Mention[], inserted?: Mention) => void;
  input: string;
}) {
  const [matches, setMatches] = useState<{ key: string; items?: CommunityActor[]; error?: string }>();
  const [items, setItems] = useState<CommunityActor[]>([]);
  const [own, setOwn] = useState<CommunityActor[]>([]);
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
    let current = true;
    void ownActors(client, ownedCompanions).then(actors => { if (current) setOwn(actors); });
    return () => { current = false; };
  }, [client, ownedCompanions]);

  const candidates = selected.length >= MAX_MENTIONS ? [] : mentionCandidates({
    query, found: matching?.items ?? [], own, others: [...related, ...items], selfId, chosen: selected,
  });
  const suggestions = candidates.map(actor => ({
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
