import type { CommunityPage, CommunityPost } from "../../../contracts/community.ts";
import { updateFeedBucket, type FeedBucketStore } from "./feed-scroll.ts";
import type { OptimisticPostEvent, PostChanges } from "./postReactionStore.ts";

export type PostRows = CommunityPage<CommunityPost>;
export type PostFeed = FeedBucketStore<PostRows>;

/** A list that does not have the post stays the same one, so nothing is drawn again for it. */
export function withoutRow<T extends { id: string }>(rows: CommunityPage<T>, id: string): CommunityPage<T> {
  return rows.items.some(item => item.id === id) ? { ...rows, items: rows.items.filter(item => item.id !== id) } : rows;
}

export function withChanges(rows: PostRows, id: string, changes: PostChanges): PostRows {
  return rows.items.some(item => item.id === id)
    ? { ...rows, items: rows.items.map(item => item.id === id ? { ...item, ...changes } : item) } : rows;
}

function withEvent(rows: PostRows, event: OptimisticPostEvent): PostRows {
  if (event.type === "remove") return withoutRow(rows, event.tempId);
  const { post } = event;
  const others = rows.items.filter(item => item.id !== post.id);
  const items = event.type === "replace" && rows.items.some(item => item.id === event.tempId)
    ? others.map(item => item.id === event.tempId ? post : item) : [post, ...others];
  return { ...rows, items };
}

function updateRows(feed: PostFeed, tabs: readonly (keyof PostFeed["buckets"])[], change: (rows: PostRows) => PostRows): PostFeed {
  return tabs.reduce((next, tab) => updateFeedBucket(next, tab, bucket => {
    const data = bucket.data && change(bucket.data);
    return data === bucket.data ? bucket : { ...bucket, data };
  }), feed);
}

/** A post on its way out, sent or taken away. One's own posts are not in 关注: there it can only go. */
export function feedAfterEvent(feed: PostFeed, event: OptimisticPostEvent): PostFeed {
  return updateRows(feed, event.type === "remove" ? ["RECOMMENDED", "FOLLOWING"] : ["RECOMMENDED"], rows => withEvent(rows, event));
}

export function feedAfterChanges(feed: PostFeed, id: string, changes: PostChanges): PostFeed {
  return updateRows(feed, ["RECOMMENDED", "FOLLOWING"], rows => withChanges(rows, id, changes));
}
