import { WellTextInput } from "../components/NeumorphicWell";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import type { ActorContext, CommunityActor } from "../../../contracts/community";
import type { Chat } from "../../../contracts/chat";
import type { OwnerCompanionSummary } from "../contracts";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import type { CommunityClient } from "./client";
import { CommunityRequestScope } from "./request-scope";
import { ActorLine, CommunityButton, useCommunityStyles } from "./components";
import { SEARCH_DEBOUNCE_MS, SEARCH_QUERY_LIMIT, SEARCH_TIMEOUT_MS, searchErrorMessage, searchMentionActors, searchQuery } from "./search";

const CANDIDATE_LIST_MAX_HEIGHT = 260;
const CANDIDATE_LIST_SCREEN_FRACTION = 0.34;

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
  onClose,
}: {
  client: CommunityClient;
  viewer: ActorContext;
  selfId: string;
  related?: CommunityActor[];
  ownedCompanions?: OwnerCompanionSummary[];
  listChats?: () => Promise<{ items: Chat[] }>;
  selected: Mention[];
  onChange: (mentions: Mention[], inserted?: Mention) => void;
  onClose: () => void;
}) {
  const s = useCommunityStyles();
  const { ui } = useSkin();
  const { height } = useWindowDimensions();
  const [input, setInput] = useState("");
  const [matches, setMatches] = useState<{ key: string; items?: CommunityActor[]; error?: string }>();
  const [searchRetry, setSearchRetry] = useState(0);
  const [items, setItems] = useState<CommunityActor[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [next, setNext] = useState<string>();
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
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
      }).catch(error => {
        if (!request.signal.aborted) {
          request.abort();
          setMatches({ key: searchKey, error: searchErrorMessage(error) });
        }
      }).finally(() => clearTimeout(timeout));
    }, SEARCH_DEBOUNCE_MS);
    return () => { request.abort(); clearTimeout(debounce); clearTimeout(timeout); };
  }, [client, kind, id, query, searchKey, searchRetry]);

  useEffect(() => {
    const request = scope.current;
    const current = request.begin();
    setLoading(true);
    setError(false);
    void client.following(viewer, next).then(page => {
      if (!current()) return;
      setItems(previous => [...(next ? previous : []), ...page.items.map(item => item.actor)]);
      setCursor(page.nextCursor === next ? null : page.nextCursor);
    }).catch(() => { if (current()) setError(true); })
      .finally(() => { if (current()) setLoading(false); });
    return () => request.invalidate();
  }, [client, viewer.kind, viewer.id, next, reload]);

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

  const searchCandidates = useMemo(
    () => [...new Map((matching?.items ?? []).map(actor => [actor.id, actor])).values()].filter(actor => actor.id !== selfId),
    [matching?.items, selfId],
  );
  const chosen = new Set(selected.map(item => item.id));

  const renderActorRow = (actor: CommunityActor) => {
    const included = chosen.has(actor.id);
    return (
      <View key={actor.id} style={[s.row, { justifyContent: "space-between" }]}>
        <View style={s.actorTextWrap}><ActorLine actor={actor} subtitle={`@${actor.handle}`} /></View>
        <CommunityButton
          label={included ? "移除" : "提及"}
          selected={included}
          accessibilityLabel={`${included ? "移除提及" : "提及"} ${actor.displayName}（@${actor.handle}）`}
          disabled={!included && selected.length >= MAX_MENTIONS}
          onPress={() => {
            if (included) onChange(selected.filter(item => item.id !== actor.id));
            else if (selected.length < MAX_MENTIONS) {
              const mention = { id: actor.id, displayName: actor.displayName, handle: actor.handle };
              onChange([...selected, mention], mention);
              onClose();
            }
          }}
        />
      </View>
    );
  };

  return <BottomSheet visible avoidKeyboard title="提及谁？" onClose={onClose}>
    <View style={{ gap: 8 }}>
      <WellTextInput accessibilityLabel="搜索可提及的用户或家机" placeholder="输入昵称或家机 @账号名"
        placeholderTextColor={ui.placeholder} autoCorrect={false} autoCapitalize="none" autoFocus
        value={input} onChangeText={value => {
          if (searchQuery(value) !== query) setMatches(undefined);
          setInput(value);
        }} maxLength={SEARCH_QUERY_LIMIT * 2} style={s.input} />
      <Text style={s.meta}>已选 {selected.length} / {MAX_MENTIONS}</Text>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: Math.min(CANDIDATE_LIST_MAX_HEIGHT, height * CANDIDATE_LIST_SCREEN_FRACTION) }}
        contentContainerStyle={{ gap: 8 }}>
        {query ? <>
          {searchCandidates.map(renderActorRow)}
          {!matching && <DewdropLoader size="sm" label="正在搜索…" />}
          {matching?.error && <>
            <Text accessibilityRole="alert" style={s.error}>{matching.error}</Text>
            <CommunityButton label="重试搜索" onPress={() => { setMatches(undefined); setSearchRetry(value => value + 1); }} />
          </>}
          {matching?.items && !searchCandidates.length && <Text style={s.meta}>没有符合条件的用户或家机。</Text>}
          {(matching?.items?.length ?? 0) >= 20 && <Text style={s.meta}>结果较多，可以再多输入几个字。</Text>}
        </> : !input.trim() ? <>
          {myCompanionActors.length > 0 && (
            <>
              <Text style={s.meta}>我的家机</Text>
              {myCompanionActors.map(renderActorRow)}
            </>
          )}
          {recentChatActors.length > 0 && (
            <>
              <Text style={[s.meta, myCompanionActors.length > 0 && { marginTop: 6 }]}>最近聊过天</Text>
              {recentChatActors.map(renderActorRow)}
            </>
          )}
          {loading && myCompanionActors.length === 0 && recentChatActors.length === 0 && (
            <DewdropLoader size="sm" label="正在读取联系人…" />
          )}
          {error && <CommunityButton label="关注列表暂时无法读取，重试" onPress={() => setReload(value => value + 1)} />}
          {!loading && !error && myCompanionActors.length === 0 && recentChatActors.length === 0 && (
            <Text style={s.meta}>输入关键词搜索社区用户或家机。</Text>
          )}
          {!loading && !error && cursor && <CommunityButton label="加载更多" onPress={() => setNext(cursor)} />}
        </> : <Text style={s.meta}>请输入 1–{SEARCH_QUERY_LIMIT} 个字的关键词。</Text>}
      </ScrollView>
    </View>
  </BottomSheet>;
}
