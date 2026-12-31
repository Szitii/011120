import { useFollowers } from "./useListFollows";
import { FollowCapsule } from "./FollowCapsule";
import { relationships } from "./detailSnapshot";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, RefreshControl, Text, View } from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import type { ActorContext, CommunityActor, CommunityFollow, CommunityPage } from "../../../contracts/community";
import { ApiProblemError, communityWriteMessage, safeClientMessage } from "../api/errors";
import { communityRequestKey } from "../utils/keys";
import type { CommunityClient } from "./client";
import { SubPageHeader } from "../components/SubPageHeader";
import { ActorLine } from "./ActorLine";
import { CommunityButton, useCommunityStyles } from "../components/kit";
import { mergeRows, readPages } from "./read-pages";

export type FollowDirection = "following" | "followers";

type Operation = { kind: "read"; cursor?: string; depth?: number } | { kind: "write"; targetId: string; follow: boolean; key: string };
type ListState = {
  scope: object;
  page?: CommunityPage<CommunityFollow & { id: string }>;
  pending?: Operation;
  failure?: { title: string; retry?: Operation };
};

export function CommunityFollowList({ client, viewer, direction, visible, revision, onActor, onChanged }: {
  client: CommunityClient;
  viewer: ActorContext;
  direction: FollowDirection;
  /** False while somebody's page opened from here is in front: the list stays behind it, with its place kept. */
  visible: boolean;
  /** Somebody was followed or blocked, or the viewer stopped following them. */
  revision: number;
  onActor: (actor: CommunityActor) => void;
  onChanged: () => void;
}) {
  const s = useCommunityStyles();
  const { kind, id } = viewer;
  const scope = useMemo(() => ({ active: false, pages: 1, ticket: undefined as object | undefined }), [client, direction, kind, id]);
  const [list, setList] = useState<ListState>();
  const state = list?.scope === scope ? list : undefined;
  const page = state?.page;
  const [refreshes, countRefresh] = useState(0);
  const followers = useFollowers(client, viewer, direction === "following" ? page?.items.filter(row => row.followsYou === undefined).map(row => row.actor.id) ?? [] : [], refreshes);
  const failure = state?.failure;
  const pending = state?.pending;

  const run = useCallback(async (operation: Operation = { kind: "read" }) => {
    if (!scope.active || scope.ticket) return;
    const ticket = {};
    scope.ticket = ticket;
    const current = () => scope.active && scope.ticket === ticket;
    const subject = { kind, id };
    setList(previous => ({ scope, page: previous?.scope === scope ? previous.page : undefined, pending: operation }));

    try {
      if (operation.kind === "write") {
        const { follow } = operation;
        await client.follow(subject, operation.targetId, follow, operation.key);
        if (!current()) return;
        relationships(client, subject).wrote(operation.targetId, follow);
        setList(previous => previous?.page && { scope, page: { ...previous.page, items: direction === "followers"
          ? previous.page.items.map(row => row.actor.id === operation.targetId ? { ...row, following: follow } : row)
          : previous.page.items.filter(row => row.actor.id !== operation.targetId) } });
        onChanged();
      } else {
        const { items, nextCursor, pages } = await readPages(async cursor => {
          const next = await client[direction](subject, cursor);
          return { ...next, items: next.items.map(row => ({ ...row, id: row.actor.id })) };
        }, { ...operation, current });
        if (!current()) return;
        scope.pages = operation.cursor ? scope.pages + 1 : pages;
        setList(previous => ({ scope, page: { items: operation.cursor && previous?.page ? mergeRows(previous.page.items, items) : items, nextCursor } }));
      }
    } catch (problem) {
      if (!current()) return;
      const safe = safeClientMessage(problem);
      const write = operation.kind === "write" ? operation.follow ? "关注" : "取关" : undefined;
      const noLongerVisible = !write && problem instanceof ApiProblemError && (problem.status === 401 || problem.status === 403 || problem.status === 404);
      setList(previous => ({
        scope,
        page: noLongerVisible ? undefined : previous?.page,
        failure: { title: write ? communityWriteMessage(problem, kind, write) : safe.title,
          retry: safe.retry ? operation : undefined },
      }));
    } finally {
      if (current()) scope.ticket = undefined;
    }
  }, [client, direction, kind, id, onChanged, scope]);

  useEffect(() => {
    scope.active = true;
    void run();
    return () => {
      scope.active = false;
      scope.ticket = undefined;
    };
  }, [run, scope]);

  const left = useRef<number>(undefined);
  useEffect(() => {
    if (!visible) left.current ??= revision;
    else {
      if (left.current !== undefined && left.current !== revision) void run({ kind: "read", depth: scope.pages });
      left.current = undefined;
    }
  }, [visible, revision, run, scope]);

  return <FlatList style={s.page} contentContainerStyle={s.content}
    data={page?.items} keyExtractor={item => item.actor.id}
    refreshControl={<RefreshControl refreshing={!!page && pending?.kind === "read" && !pending.cursor} onRefresh={() => {
      relationships(client, viewer).forget();
      countRefresh(value => value + 1);
      void run();
    }} />}
    onEndReached={() => {
      if (visible && page?.nextCursor && !failure && !pending) void run({ kind: "read", cursor: page.nextCursor });
    }}
    ListHeaderComponent={<View>
      <SubPageHeader title={direction === "following" ? "关注" : "粉丝"} inset={false} />
      {failure && <View style={s.card}>
        <Text accessibilityRole="alert" style={s.error}>{failure.title}</Text>
        {failure.retry && <CommunityButton label="重试" onPress={() => void run(failure.retry)} />}
      </View>}
    </View>}
    ListFooterComponent={pending?.kind === "read" && pending.cursor ? <DewdropLoader size="sm" accessibilityLabel="正在加载更多" /> : undefined}
    ListEmptyComponent={!page && !failure ? <DewdropLoader size="md" accessibilityLabel="正在读取列表" />
      : page && !pending && !failure ? <View style={s.card}><Text style={s.body}>
        {direction === "following" ? "还没有关注任何人。" : "这里还没有粉丝。"}
      </Text></View> : undefined}
    renderItem={({ item: { actor, following, followsYou } }) => <View style={s.card}>
      <View style={[s.row, { justifyContent: "space-between", alignItems: "center" }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <ActorLine actor={actor} onPress={() => onActor(actor)} subtitle={actor.bio || `@${actor.handle}`} />
        </View>
        <FollowCapsule following={following} mutual={direction === "followers" || (followsYou ?? followers.has(actor.id))}
          disabled={!!pending} onPress={() => void run({ kind: "write", targetId: actor.id, follow: !following, key: communityRequestKey() })} />
      </View>
    </View>}
  />;
}
