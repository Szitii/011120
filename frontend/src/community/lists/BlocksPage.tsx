import { useMemo } from "react";
import { View } from "react-native";
import type { CommunityBlock, CommunityPage } from "../../../../contracts/community.ts";
import { GlassEmptyState } from "../../components/GlassEmptyState";
import { CommunityButton as Button, useCommunityStyles } from "../../components/kit.tsx";
import { useThemedStyles } from "../../theme/SkinProvider";
import { communityRequestKey } from "../../utils/keys.ts";
import { ActorLine } from "../ActorLine.tsx";
import { PageFrame } from "../PageFrame";
import { ListTitle, PageList, PageLoader } from "../PageList";
import { createLocalStyles } from "../screen-styles";
import { useCommunityPage, type CommunityScreenProps } from "../useCommunityPage";
import { useKeptList } from "../useKeptScroll";
import { usePageErrors } from "../usePageErrors";
import { usePageRead, type PageSource } from "../usePageRead";

/** Whom this identity blocked, and the way back. */
export function BlocksPage(props: CommunityScreenProps) {
  const page = useCommunityPage(props);
  const { client, viewer, busy, mutate } = page;
  const s = useCommunityStyles();
  const localStyles = useThemedStyles(createLocalStyles);
  const reading = usePageRead(page, useMemo<PageSource<{ rows: CommunityPage<CommunityBlock> }> | undefined>(() => client && {
    read: async ({ list }) => ({ rows: await list(cursor => client.blocks(viewer, cursor)) }),
  }, [client, viewer.kind, viewer.id]));
  const { data, loading, load } = reading;
  const place = useKeptList(page.visible);
  const { notices, toast } = usePageErrors(page, reading);

  return (
    <PageFrame>
      <PageList page={page} reading={reading} place={place}>
        <ListTitle>屏蔽管理</ListTitle>
        {notices}
        {loading && <PageLoader />}
        {client && data?.rows.items.map(block => (
          <View key={block.id} style={s.card}>
            <View style={localStyles.rowBetween}>
              <View style={{ flex: 1 }}>
                <ActorLine actor={block.actor} subtitle={block.actor.handle ? `@${block.actor.handle}` : undefined} />
              </View>
              <Button
                label="取消屏蔽"
                disabled={busy}
                onPress={() => void mutate(() => client.block(viewer, block.id, false, communityRequestKey()), { after: () => load(undefined, true) })}
              />
            </View>
          </View>
        ))}
        {!loading && data?.rows.items.length === 0
          && <GlassEmptyState icon="shield-checkmark-outline" title="当前身份没有屏蔽其他居民。" compact />}
      </PageList>
      {toast}
    </PageFrame>
  );
}
