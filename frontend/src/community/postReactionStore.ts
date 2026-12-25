import type { CommunityActor, CommunityComment, CommunityPost } from "../../../contracts/community.ts";

/** What changed about a post, and nothing else: a list of liked posts must be able to tell a like from a comment. */
export type PostChanges = Partial<Pick<CommunityPost, "likedByMe" | "likeCount" | "bookmarkedByMe" | "commentsCount">>;

/** A comment that is not sent yet. `key` stays with the words: sent again after a lost answer, it is still one comment. */
export type CommentDraft = {
  text: string;
  mentions: Pick<CommunityActor, "id" | "displayName" | "handle">[];
  replyTarget?: CommunityComment;
  key: string;
};
const KEPT_COMMENT_DRAFTS = 20;

export type OptimisticPostEvent =
  | { type: "prepend"; post: CommunityPost }
  | { type: "replace"; tempId: string; post: CommunityPost }
  | { type: "remove"; tempId: string };

type Listener = (viewerKey: string, postId: string, changes: PostChanges) => void;
type PrependListener = (viewerKey: string, event: OptimisticPostEvent) => void;

type Pending = { value: boolean };
type Entry = {
  server: CommunityPost;
  pendingLike?: Pending;
  pendingBookmark?: Pending;
  version: number;
  renderKey?: string;
  publishing?: boolean;
};

function project(entry: Entry) {
  const { server, pendingLike, pendingBookmark } = entry;
  if (!pendingLike && !pendingBookmark) return server;
  const likedByMe = pendingLike?.value ?? server.likedByMe;
  return { ...server, likedByMe,
    likeCount: Math.max(0, server.likeCount + Number(likedByMe) - Number(server.likedByMe)),
    bookmarkedByMe: pendingBookmark?.value ?? server.bookmarkedByMe };
}

// Each WorldApp session owns one store. Switching away and back creates a new instance.
export function createPostStore(scope: string, viewerKey: string, limit = 200) {
  const entries = new Map<string, Entry>();
  const listeners = new Set<Listener>();
  const feedListeners = new Set<PrependListener>();
  const commentDrafts = new Map<string, CommentDraft>();
  let pinned: string[] = [];
  let clock = 0;
  let invalidated = -1;
  let epoch = 0;
  const version = () => ++clock;
  const ticket = () => {
    const captured = epoch;
    return () => epoch === captured;
  };
  function touch(entry: Entry) {
    const id = entry.server.id;
    entries.delete(id);
    entries.set(id, entry);
    for (const [key, row] of entries) {
      if (entries.size <= limit) break;
      if (row.pendingLike || row.pendingBookmark || row.publishing) continue;
      entries.delete(key);
      pinned = pinned.filter(item => item !== key);
    }
  }
  function emit(entry: Entry, field: "pendingLike" | "pendingBookmark" | "commentsCount") {
    const { likedByMe, likeCount, bookmarkedByMe, commentsCount } = project(entry);
    const changes = field === "pendingLike" ? { likedByMe, likeCount } : field === "pendingBookmark" ? { bookmarkedByMe } : { commentsCount };
    for (const notify of listeners) notify(viewerKey, entry.server.id, changes);
  }
  function feed(event: OptimisticPostEvent) {
    for (const notify of feedListeners) notify(viewerKey, event);
  }
  function remember(posts: readonly CommunityPost[], started = clock) {
    if (started < invalidated) return [];
    return posts.map(server => {
      const entry = entries.get(server.id) ?? { server, version: started };
      if (entry.version <= started && !entry.publishing) {
        entry.server = server;
        entry.version = started;
      }
      touch(entry);
      return project(entry);
    });
  }
  function snapshot(id: string) {
    const entry = entries.get(id);
    if (!entry) return;
    touch(entry);
    return project(entry);
  }
  function begin(post: CommunityPost, field: "pendingLike" | "pendingBookmark") {
    const entry: Entry = entries.get(post.id) ?? { server: post, version: clock };
    if (entry[field]) return;
    const pending = { value: !(field === "pendingLike" ? entry.server.likedByMe : entry.server.bookmarkedByMe) };
    entry[field] = pending;
    entry.version = ++clock;
    touch(entry);
    emit(entry, field);
    function settle(result?: { liked: boolean; likeCount: number } | { bookmarked: boolean }) {
      if (entries.get(post.id) !== entry || entry[field] !== pending) return false;
      if (result && field === "pendingLike" && "liked" in result) {
        entry.server = { ...entry.server, likedByMe: result.liked, likeCount: result.likeCount };
      }
      if (result && field === "pendingBookmark" && "bookmarked" in result) {
        entry.server = { ...entry.server, bookmarkedByMe: result.bookmarked };
      }
      delete entry[field];
      entry.version = ++clock;
      touch(entry);
      emit(entry, field);
      return true;
    }
    return { value: pending.value, settle };
  }
  /** The number of comments, just read or just changed: every list that shows the post follows. */
  function setCommentsCount(id: string, commentsCount: number) {
    const entry = entries.get(id);
    if (!entry) return;
    entry.server = { ...entry.server, commentsCount };
    entry.version = ++clock;
    touch(entry);
    emit(entry, "commentsCount");
  }
  function forget(id: string) {
    invalidated = ++clock;
    entries.delete(id);
    pinned = pinned.filter(key => key !== id);
    feed({ type: "remove", tempId: id });
  }
  function revokeAuthor(id: string) {
    invalidated = ++clock;
    for (const entry of entries.values()) {
      if (entry.server.author.id === id && !entry.publishing) forget(entry.server.id);
    }
  }
  function reset() {
    ++epoch;
    invalidated = ++clock;
    entries.clear();
    pinned = [];
  }
  function insert(post: CommunityPost, publishing = false, tempId?: string) {
    if (tempId) entries.delete(tempId);
    // A feed refresh may already have delivered this post while publishing.
    const row: Entry = entries.get(post.id) ?? { server: post, version: clock };
    row.publishing = publishing;
    row.renderKey = tempId ?? row.renderKey;
    row.version = ++clock;
    touch(row);
    const ids = pinned.filter(id => id !== post.id);
    const next = tempId && ids.includes(tempId) ? ids.map(id => id === tempId ? post.id : id) : [post.id, ...ids];
    pinned = next.filter((id, index) => index < 10 || entries.get(id)?.publishing);
    feed(tempId ? { type: "replace", tempId, post } : { type: "prepend", post });
  }
  async function publish(post: CommunityPost, send: () => Promise<CommunityPost>, done: () => void,
    failed: (error: unknown) => void) {
    if (entries.has(post.id)) return;
    insert(post, true);
    const task = entries.get(post.id);
    try {
      const confirmed = await send();
      if (entries.get(post.id) !== task) return;
      insert(confirmed, false, post.id);
      done();
    } catch (error) {
      if (entries.get(post.id) !== task) return;
      entries.delete(post.id);
      pinned = pinned.filter(id => id !== post.id);
      feed({ type: "remove", tempId: post.id });
      failed(error);
    }
  }
  return {
    scope, reset, ticket, version, validRead: (start: number) => start >= invalidated,
    remember, snapshot, begin, setCommentsCount, forget, revokeAuthor, insert, publish,
    // Not emptied by reset(): a refused read is no reason to throw away what somebody is writing. Another account or identity has a store of its own.
    commentDraft: (postId: string) => commentDrafts.get(postId),
    keepCommentDraft(postId: string, draft?: CommentDraft) {
      commentDrafts.delete(postId);
      if (!draft) return;
      commentDrafts.set(postId, draft);
      if (commentDrafts.size > KEPT_COMMENT_DRAFTS) commentDrafts.delete(commentDrafts.keys().next().value!);
    },
    cached: () => Array.from(entries.values(), project),
    prepended: () => pinned.flatMap(id => { const post = snapshot(id); return post ? [post] : []; }),
    isOptimisticPostPending: (id: string) => !!entries.get(id)?.publishing,
    getStablePostRenderKey: (id: string) => entries.get(id)?.renderKey ?? id,
    subscribePostReactions(listener: Listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    subscribePrependedPosts(listener: PrependListener) {
      feedListeners.add(listener);
      return () => { feedListeners.delete(listener); };
    },
  };
}

export type PostStore = ReturnType<typeof createPostStore>;
