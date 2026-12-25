import { useState } from "react";
import { Keyboard, Text, View } from "react-native";
import type { CommunityComment, CommunityPost, ReportTarget } from "../../../../contracts/community.ts";
import { DewdropLoader } from "../../components/DewdropLoader";
import { GlassEmptyState } from "../../components/GlassEmptyState";
import { useCommunityStyles } from "../../components/kit.tsx";
import { useThemedStyles } from "../../theme/SkinProvider";
import { hapticImpactMedium } from "../../utils/haptics";
import { CommentThread } from "../CommentThread";
import { ContentCard } from "../ContentCard.tsx";
import { ActionCapsule } from "../FollowCapsule";
import { PageFrame, PageHeader } from "../PageFrame";
import { PageList, PageLoader } from "../PageList";
import { mergeRows } from "../read-pages";
import { ReportModal } from "../ReportModal";
import { createLocalStyles } from "../screen-styles";
import { commentPlaceholder } from "../social-display";
import { useCommunityPage, type CommunityTargetProps } from "../useCommunityPage";
import { useKeptList } from "../useKeptScroll";
import { useKeyboardRoom } from "../useKeyboardRoom";
import { usePageErrors } from "../usePageErrors";
import { usePostActions } from "../usePostActions";
import { CommentComposer } from "./CommentComposer";
import { CommentMenu } from "./CommentMenu";
import { useCommentDraft } from "./useCommentDraft";
import { useCommentLikes } from "./useCommentLikes";
import { useCommentTarget } from "./useCommentTarget";
import { usePost } from "./usePost";
import { usePostAuthor } from "./usePostAuthor";
import { usePostMenu } from "./usePostMenu";
import { useRemoval } from "./useRemoval";

const EMPTY_POSTS: CommunityPost[] = [];

/** One post, with its comments and the line to write one. */
export function PostPage({ target, ...props }: CommunityTargetProps<{ type: "detail" }>) {
  const page = useCommunityPage(props);
  const { store, client, visible, onTopicPress, onBack, own, ownUnavailable, busy, error } = page;
  const localStyles = useThemedStyles(createLocalStyles);
  const s = useCommunityStyles();
  const keyboard = useKeyboardRoom();
  const reading = usePost(page, target);
  const { data, setData, loading, load, commentsReady, nextCursor, repliesRevision, readRepliesAgain } = reading;
  const place = useKeptList(visible);
  const draft = useCommentDraft(page, target.id, place.wasHidden);
  const likes = useCommentLikes(page, reading);
  const lead = useCommentTarget(page, target, reading, place.ref);
  const [sentId, setSentId] = useState<string>();
  const [menuComment, setMenuComment] = useState<CommunityComment>();
  const [reportTarget, setReportTarget] = useState<ReportTarget>();
  const { openActor, toggleLike, toggleBookmark, openShareSheet, shareSheet } = usePostActions(page, {
    posts: EMPTY_POSTS, loading, inFeed: false, onGone: () => setData(undefined),
  });
  const author = usePostAuthor(page, data?.post, reading);
  const { follow } = author;
  const removal = useRemoval(page, data?.post, {
    readAgain: () => load(undefined, true),
    onCommentGone(id) {
      lead.setRemoved(id);
      readRepliesAgain();
    },
  });
  const menu = usePostMenu(page, data?.post, author, { onShare: openShareSheet, onReport: setReportTarget, onRemove: removal.remove });
  const { notices, toast } = usePageErrors(page, reading, { asking: removal.asking || follow.asking });

  const canCompose = own?.canPublish === true;
  const showComposer = canCompose || (!own && !ownUnavailable && store.snapshot(target.id) !== undefined);
  const placeholder = data && !data.rows.items.length
    ? commentPlaceholder(data.post.commentsCount, commentsReady, !!error) : undefined;

  function commentSent(post: CommunityPost, saved: CommunityComment) {
    setSentId(saved.id);
    store.setCommentsCount(post.id, post.commentsCount + 1);
    if (saved.parentCommentId) {
      lead.setSent({ rootId: saved.parentCommentId, id: saved.id });
      readRepliesAgain();
    } else {
      // Newest first, as the server lists them.
      setData(previous => previous && { ...previous, rows: { ...previous.rows, items: mergeRows([saved], previous.rows.items) } });
    }
  }

  function renderComment(comment: CommunityComment, highlighted: boolean) {
    const like = likes.likeOf(comment);
    return <ContentCard item={comment} flat
      animateEntrance={comment.id === sentId}
      onActor={() => openActor(comment.author.id, comment.author)}
      onMention={openActor} highlighted={highlighted}
      commentLiked={like?.liked ?? comment.likedByMe}
      commentLikeCount={like?.likeCount ?? comment.likeCount}
      onCommentLike={client?.commentLike ? () => void likes.toggle(comment) : undefined}
      onReply={canCompose && !busy ? () => draft.reply(comment) : undefined}
      onCommentActions={() => {
        if (busy) return;
        hapticImpactMedium();
        Keyboard.dismiss();
        setMenuComment(comment);
      }} />;
  }

  return (
    <PageFrame keyboard={keyboard}>
      <PageHeader title="动态详情" onBack={onBack} menu={menu.button} />
      <PageList page={page} reading={reading} place={place} nextCursor={nextCursor} paused={lead.id !== undefined}
        contentStyle={showComposer && { paddingBottom: 112 }}>
        {notices}
        {loading && !data && <PageLoader />}
        {client && data && (
          <>
            <ContentCard
              item={data.post}
              authorAction={!author.isOwn && (follow.action ? <ActionCapsule {...follow.action} />
                : !author.failed && <View style={{ minWidth: 76, alignItems: "center" }}>
                  <DewdropLoader size="sm" accessibilityLabel="读取关注状态" />
                </View>)}
              flat
              resolveMedia={client.postMediaSource}
              cacheScope={store.scope}
              onActor={() => openActor(data.post.author.id, data.post.author)}
              onMention={openActor}
              onTopicPress={onTopicPress}
              onLike={client.like ? () => toggleLike(data.post) : undefined}
              onShare={data.post.visibility === "PUBLIC" ? () => openShareSheet(data.post) : undefined}
              onBookmark={client.bookmark ? () => toggleBookmark(data.post) : undefined}
              onCommentPress={canCompose ? () => draft.input.current?.focus() : undefined}
              likeDisabled={busy}
            />
            {(placeholder !== "empty" || data.post.commentsCount > 0) && (
              <Text accessibilityRole="header" style={localStyles.detailCommentsHeading}>
                评论（{data.post.commentsCount}）
              </Text>
            )}
            {lead.status && <Text accessibilityLiveRegion="polite" style={s.meta}>{lead.status}</Text>}
            {data.rows.items.map(comment => (
              <CommentThread key={comment.id} root={comment}
                targetId={lead.reply?.rootId === comment.id ? lead.reply.id : undefined}
                notificationTargetId={target.commentId}
                highlighted={lead.isRoot(comment.id)}
                revision={repliesRevision}
                read={lead.readReplies} renderComment={renderComment} onPosition={lead.position} />
            ))}
            {placeholder === "loading" ? (
              <View style={{ paddingVertical: 20, alignItems: "center" }}>
                <DewdropLoader size="sm" accessibilityLabel="正在加载评论" />
              </View>
            ) : placeholder === "empty" && (
              <GlassEmptyState icon="chatbubble-outline" title="还没有评论，来留第一条吧。" compact />
            )}
          </>
        )}
      </PageList>
      {toast}
      {client && data && showComposer && (
        <CommentComposer page={page} draft={draft} data={data} loading={loading} keyboardUp={keyboard.up}
          onSubmit={() => draft.send(data.post, saved => commentSent(data.post, saved), () => void load(undefined, true))} />
      )}
      {shareSheet}
      <CommentMenu page={page} comment={menuComment} onClose={() => setMenuComment(undefined)}
        onReply={canCompose ? draft.reply : undefined}
        onShare={data?.post.visibility === "PUBLIC" ? comment => openShareSheet(data.post, comment) : undefined}
        onReport={setReportTarget} onRemove={removal.remove} />
      {follow.sheet}
      {removal.sheet}
      {menu.sheet}
      <ReportModal page={page} target={reportTarget} onClose={() => setReportTarget(undefined)} />
    </PageFrame>
  );
}
