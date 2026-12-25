import { useState } from "react";
import { Platform } from "react-native";
import type { ActorContext, CommunityPost, CommunityProfile } from "../../../../contracts/community";
import { findMedia, removeMedia } from "../../album/mediaFiles";
import type { CommunityClient } from "../client";
import { DraftCapacityError } from "../draftBox";
import { readMediaBytes } from "../imagePrep";
import type { PostStore } from "../postReactionStore";
import { extractTopics } from "../topics";
import { friendlyComposeError, type Draft } from "./draft-content";
import { optimisticPost, sendDraft, type DraftFiles } from "./send-draft";
import type { PostDraft } from "./usePostDraft";

const files: DraftFiles = {
  find: findMedia,
  // A phone uploads the file from where it is.
  bytes: async uri => Platform.OS === "web" ? readMediaBytes(uri) : new ArrayBuffer(0),
  release: uri => { if (Platform.OS === "web") URL.revokeObjectURL(uri); },
  remove: removeMedia,
};

/**
 * Publishing: the draft is put into the box first, so nothing is lost whatever happens next. With `onOptimisticPublish` the page
 * is left at once and the post shows in the feed while it is sent. `ready`: the post is complete and may be sent.
 */
export function usePublish({ draft, setDraft, repo, toSaved, pending, picking, alive }: PostDraft, {
  store, client, viewer, author, ready, recordTopics, setError, setToast, onPublished, onOptimisticPublish,
}: {
  store: PostStore;
  client: CommunityClient;
  viewer: ActorContext;
  author?: CommunityProfile;
  ready: boolean;
  recordTopics: (topics: string[]) => void;
  setError: (message: string) => void;
  setToast: (message: string) => void;
  onPublished: (post: CommunityPost) => void;
  onOptimisticPublish?: (optimisticPost: CommunityPost, runPublish: () => Promise<CommunityPost>) => void;
}) {
  const [isPublishing, setIsPublishing] = useState(false);
  const [uploadingPaths, setUploadingPaths] = useState<string[]>([]);
  const canPublish = ready && !isPublishing;

  async function send(snapshot: Draft, current: () => boolean): Promise<CommunityPost> {
    const post = await sendDraft(snapshot, {
      client, viewer, authorId: author?.id, repo, files, current,
      onUploading(localPath, uploading) {
        if (alive.current) setUploadingPaths(previous => uploading ? [...previous, localPath] : previous.filter(path => path !== localPath));
      },
      onChange(next) { if (alive.current) setDraft(next); },
    });
    const topics = extractTopics(snapshot.text);
    if (topics.length > 0) recordTopics(topics);
    return post;
  }

  async function publish() {
    if (!draft || !canPublish || pending.current || picking.current || !author) return;
    if (store.isOptimisticPostPending("optimistic-" + draft.key)) return;
    pending.current = true;
    setIsPublishing(true);
    const current = store.ticket();
    try {
      await repo.saveDraftToBox(toSaved(draft), true, { publishing: true, remove: removeMedia });
    } catch (error) {
      pending.current = false;
      if (alive.current) {
        setIsPublishing(false);
        setToast(error instanceof DraftCapacityError ? error.message : "草稿未能保存，请检查存储空间或草稿箱后重试。");
      }
      return;
    }
    if (!alive.current || !current()) {
      pending.current = false;
      if (alive.current) setIsPublishing(false);
      return;
    }
    if (onOptimisticPublish) {
      onOptimisticPublish(optimisticPost(draft, author, viewer.kind), async () => {
        try {
          return await send(draft, current);
        } catch (error) {
          const saved = await repo.hasRevision(draft).catch(() => false);
          throw new Error(friendlyComposeError(error, viewer.kind) + (saved ? "草稿已保留。" : "请检查草稿箱。"));
        }
      });
      return;
    }
    setError("");
    try {
      const post = await send(draft, current);
      if (alive.current) onPublished(post);
    } catch (problem) {
      if (alive.current) {
        const message = friendlyComposeError(problem, viewer.kind);
        setError(message);
        setToast(message);
      }
    } finally {
      pending.current = false;
      if (alive.current) {
        setUploadingPaths([]);
        setIsPublishing(false);
      }
    }
  }

  return { isPublishing, uploadingPaths, canPublish, publish };
}
