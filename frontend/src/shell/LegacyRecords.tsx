import { useThemedStyles } from "../theme/SkinProvider";
import React from "react";
import { Image, ScrollView, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { CommunityButton, SecondaryHeading } from "../components/kit";
import type { LifeContinuityCollection, LifeContinuityItem, WorldCollection, WorldItem } from "../contracts";
import { toStage1MediaPresentation } from "../media";
import { useSkin } from "../theme/SkinProvider";
import { StableAvatar } from "../components/StableAvatar";
import { type LoadState, Loading, Centered, ErrorState } from "../components/PageStates";
import { createStyles } from "../components/page-styles";
import { formatChineseRelativeDate } from "../utils/dateFormat";

export function WorldScreen({
  state,
  onPreviewFriend,
  isMockMode = false,
  scrollRef,
  onScroll,
  onOpenActor,
  onRetry,
}: {
  state: LoadState<WorldCollection>;
  onPreviewFriend?: () => void;
  isMockMode?: boolean;
  scrollRef: React.RefObject<React.ComponentRef<typeof ScrollView> | null>;
  onScroll: (y: number) => void;
  onOpenActor: (companionId: string) => void;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  if (state.kind === "loading" || state.kind === "idle") return <Loading />;
  if (state.kind === "empty") {
    return <Centered title="公共社区还没有可见内容" body="这里会展示真实发布或授权公开的社区记录。" />;
  }
  if (state.kind === "error") {
    return <ErrorState title={state.title} retry={state.retry} onRetry={onRetry} />;
  }
  if (state.kind !== "success") return <Centered title="公共社区暂时无法连接。" />;

  const items = state.value.items.filter(item => item.kind !== "ENCOUNTER_EXCERPT");

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.content}
      contentContainerStyle={styles.feed}
      onScroll={(event) => onScroll(event.nativeEvent.contentOffset.y)}
      scrollEventThrottle={100}
    >
      <View style={styles.feedHeading}>
        <Text style={styles.feedTitle}>{isMockMode ? "社区动态 · 预览" : "社区动态"}</Text>
        {onPreviewFriend && <CommunityButton label="互关好友" onPress={onPreviewFriend} glass />}
      </View>

      {items.length === 0 && (
        <View style={styles.feedEnd}><Text style={styles.tinyMuted}>已加载的记录中没有匹配内容。</Text></View>
      )}

      {items.map((item) => (
        <FeedItem
          key={item.id}
          item={item}
          onOpenActor={item.author.companionId ? () => onOpenActor(item.author.companionId!) : undefined}
        />
      ))}

      <View style={styles.feedEnd}>
        <Text style={styles.tinyMuted}>到这里了。</Text>
      </View>
    </ScrollView>
  );
}

function FeedItem({
  item,
  onOpenActor,
}: {
  item: WorldItem;
  onOpenActor?: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const hasMedia = (item.media?.length ?? 0) > 0;

  return (
    <View style={styles.feedItem}>
      <Pressable style={styles.feedAuthorRow} disabled={!onOpenActor} onPress={onOpenActor}>
        <StableAvatar
          entityId={item.author.displayName}
          name={item.author.displayName}
          role={item.author.subjectKind === "OWNER" ? "owner" : "companion"}
          size={38}
        />
        <View style={styles.feedAuthorText}>
          <View style={styles.feedAuthorLine}>
            <Text style={styles.feedAuthorName} numberOfLines={1}>{item.author.displayName}</Text>
          </View>
          <Text style={styles.feedMeta}>{formatChineseRelativeDate(item.publishedAt)}</Text>
        </View>
      </Pressable>

      {item.body && (
        <Text style={styles.feedBody}>
          {item.body.split(/(#[^\s#]+)/g).map((seg, i) =>
            seg.startsWith("#") ? (
              <Text key={i} style={{ color: ui.accent, fontWeight: "600" }}>{seg}</Text>
            ) : (
              <Text key={i}>{seg}</Text>
            ),
          )}
        </Text>
      )}

      {item.completeness === "PARTIAL" && (
        <View style={styles.inlineNotice}>
          <Text style={styles.inlineNoticeText}>有一部分没回来。</Text>
        </View>
      )}

      {hasMedia ? (
        <View style={styles.mediaStack}>
          {item.media!.map((media, index) => {
            const presentation = toStage1MediaPresentation(media);
            if (presentation.kind === "IMAGE") {
              return (
                <Image
                  key={`${item.id}-media-${index}`}
                  source={{ uri: presentation.url }}
                  accessibilityLabel={presentation.alt}
                  resizeMode="cover"
                  style={styles.feedMediaImage}
                />
              );
            }
            return (
              <View key={`${item.id}-media-${index}`} style={styles.mediaUnavailable}>
                <Text style={styles.noMediaGlyph}>⌁</Text>
                <Text style={styles.noMediaText}>{presentation.label}</Text>
              </View>
            );
          })}
        </View>
      ) : (
        item.body ? null : (
          <View style={styles.noMedia}>
            <Text style={styles.noMediaGlyph}>⌁</Text>
            <Text style={styles.noMediaText}>这条记录没有媒体内容</Text>
          </View>
        )
      )}

    </View>
  );
}

export function LifeScreen({
  state,
  isCompanion,
  companionName,
  homeName,
  onRetry,
}: {
  state: LoadState<LifeContinuityCollection>;
  isCompanion: boolean;
  companionName: string;
  homeName?: string;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  if (state.kind === "loading" || state.kind === "idle") return <Loading label="正在读取生活记录…" />;
  if (state.kind === "error") return <ErrorState title={state.title} retry={state.retry} onRetry={onRetry} />;

  return (
    <ScrollView style={styles.secondaryPage} contentContainerStyle={styles.lifePage}>
      <SecondaryHeading title={homeName ? "生活记录" : isCompanion ? `${companionName} 的生活` : "生活"} />
      <Text style={styles.lifeSub}>
        {homeName ? `${homeName} · 仅展示已同步的生活记录，房间里的本地动画不会自动记入。` : (isCompanion
          ? "这里只放已经确认的痕迹。没发生的，不补。"
          : "你不在的时候，TA 们留下的东西会在这里。")}
      </Text>

      {state.kind === "empty" && (
        <View style={styles.timelineCard}>
          <Text style={styles.bodyText}>{homeName ? "这里还没有生活记录。" : "最近没什么新鲜事。"}</Text>
        </View>
      )}

      {state.kind === "success" && (
        <View style={styles.lifeTimelineList}>
          {state.value.items
            .map((item: LifeContinuityItem) => (
              <View key={item.id} style={[styles.lifeContinuityCard, styles.lifeCardContent]}>
                <Text style={styles.sectionLabel}>{item.kind === "ENCOUNTER" ? "相遇" : "新经历"}</Text>
                <Text style={styles.lifeContinuityTitle}>{homeName ? item.title : `${item.companion.displayName} · ${item.title}`}</Text>
                {item.counterpart?.displayName && (
                  <Text style={styles.tinyMuted}>和 {item.counterpart.displayName}</Text>
                )}
                {item.summary && <Text style={styles.bodyText}>{item.summary}</Text>}
                <Text style={styles.feedMeta}>{formatChineseRelativeDate(item.occurredAt)}</Text>
              </View>
            ))}
        </View>
      )}
    </ScrollView>
  );
}
