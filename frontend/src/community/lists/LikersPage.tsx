import { useMemo } from "react";
import { Text } from "react-native";
import type { CommunityLiker, CommunityPage } from "../../../../contracts/community.ts";
import { GlassEmptyState } from "../../components/GlassEmptyState";
import { useCommunityStyles } from "../../components/kit.tsx";
import { PageFrame, PageHeader } from "../PageFrame";
import { PageList, PageLoader } from "../PageList";
import { useCommunityPage, type CommunityTargetProps } from "../useCommunityPage";
import { useKeptList } from "../useKeptScroll";
import { FollowActorRow, useListFollows } from "../useListFollows";
import { usePageErrors } from "../usePageErrors";
import { usePageRead, type PageSource } from "../usePageRead";

/** Who liked a post. */
export function LikersPage({ target, ...props }: CommunityTargetProps<{ type: "likers" }>) {
  const page = useCommunityPage(props);
  const { client, viewer, social, error, navigate, onBack, onFollowsChanged } = page;
  const s = useCommunityStyles();
  const reading = usePageRead(page, useMemo<PageSource<{ rows: CommunityPage<CommunityLiker> }> | undefined>(() => client && {
    withoutOwn: true,
    async read({ list }) {
      const { likers } = client;
      if (!likers) throw new Error("Likers unavailable.");
      const rows = await list(cursor => likers(viewer, target.id, cursor));
      for (const liker of rows.items) social.heard(liker);
      return { rows };
    },
  }, [client, social, viewer.kind, viewer.id, target]), {
    followed: setData => setData(previous => previous && { rows: { ...previous.rows, items: previous.rows.items.map(row => social.latest(row)) } }),
  });
  const { data, loading, revision, follows } = reading;
  const place = useKeptList(page.visible);
  const { notices, toast } = usePageErrors(page, reading);
  const likers = data?.rows.items ?? [];
  const told = new Map(likers.flatMap(({ id, following, followsYou }) => following === undefined ? [] : [[id, { following, followsYou }]]));
  const listed = useListFollows(client, viewer, likers.map(actor => actor.id), revision + follows, onFollowsChanged, told.size ? told : undefined);

  return (
    <PageFrame>
      <PageHeader title="点赞的人" onBack={onBack} />
      <PageList page={page} reading={reading} place={place}>
        {notices}
        {loading && <PageLoader />}
        {listed.sheet}
        {!!listed.error && <Text accessibilityRole="alert" style={s.error}>{listed.error}</Text>}
        {likers.map(actor => (
          <FollowActorRow key={actor.id} actor={actor} action={listed.action} onPress={() => navigate({ type: "profile", id: actor.id, snapshot: actor })} />
        ))}
        {!loading && !error && data && likers.length === 0 && !data.rows.nextCursor
          && <GlassEmptyState icon="heart-outline" title="暂时没有可显示的点赞用户。" compact />}
      </PageList>
      {toast}
    </PageFrame>
  );
}
