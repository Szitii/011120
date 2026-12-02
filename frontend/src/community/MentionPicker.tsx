import { WellTextInput } from "../components/NeumorphicWell";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ScrollView, Text, View, useWindowDimensions } from "react-native";
import type { ActorContext, CommunityActor } from "../../../contracts/community";
import { BottomSheet } from "../components/BottomSheet";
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
  if (!mentions.length) return null;
  return <View style={s.row}>
    <Text style={s.meta}>提及</Text>
    {mentions.map(mention => (
      <CommunityButton key={mention.id} selected label={`@${mention.displayName} ×`}
        accessibilityLabel={`移除提及 ${mention.displayName}（@${mention.handle}）`}
        onPress={() => onRemove(mention.id)} disabled={disabled} />
    ))}
  </View>;
}

export function MentionPicker({ client, viewer, selfId, related = [], selected, onChange, onClose }: {
  client: CommunityClient;
  viewer: ActorContext;
  selfId: string;
  related?: CommunityActor[];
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

  const actors = query ? matching?.items ?? [] : input.trim() ? [] : [...related, ...items];
  const candidates = [...new Map(actors.map(actor => [actor.id, actor])).values()]
    .filter(actor => actor.id !== selfId);
  const chosen = new Set(selected.map(item => item.id));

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
        {candidates.map(actor => {
          const included = chosen.has(actor.id);
          return <View key={actor.id} style={[s.row, { justifyContent: "space-between" }]}>
            <View style={s.actorTextWrap}><ActorLine actor={actor} subtitle={`@${actor.handle}`} /></View>
            <CommunityButton label={included ? "移除" : "提及"} selected={included}
              accessibilityLabel={`${included ? "移除提及" : "提及"} ${actor.displayName}（@${actor.handle}）`}
              disabled={!included && selected.length >= MAX_MENTIONS}
              onPress={() => {
                if (included) onChange(selected.filter(item => item.id !== actor.id));
                else if (selected.length < MAX_MENTIONS) {
                  const mention = { id: actor.id, displayName: actor.displayName, handle: actor.handle };
                  onChange([...selected, mention], mention);
                  onClose();
                }
              }} />
          </View>;
        })}
        {query ? <>
          {!matching && <Text accessibilityLiveRegion="polite" style={s.meta}>正在搜索…</Text>}
          {matching?.error && <>
            <Text accessibilityRole="alert" style={s.error}>{matching.error}</Text>
            <CommunityButton label="重试搜索" onPress={() => { setMatches(undefined); setSearchRetry(value => value + 1); }} />
          </>}
          {matching?.items && !candidates.length && <Text style={s.meta}>没有符合条件的用户或家机。</Text>}
          {(matching?.items?.length ?? 0) >= 20 && <Text style={s.meta}>结果较多，可以再多输入几个字。</Text>}
        </> : !input.trim() ? <>
          {loading && <Text style={s.meta}>正在读取关注列表…</Text>}
          {error && <CommunityButton label="关注列表暂时无法读取，重试" onPress={() => setReload(value => value + 1)} />}
          {!loading && !error && !candidates.length && <Text style={s.meta}>输入关键词搜索社区身份。</Text>}
          {!loading && !error && cursor && <CommunityButton label="加载更多关注" onPress={() => setNext(cursor)} />}
        </> : <Text style={s.meta}>请输入 1–{SEARCH_QUERY_LIMIT} 个字的关键词。</Text>}
      </ScrollView>
    </View>
  </BottomSheet>;
}
