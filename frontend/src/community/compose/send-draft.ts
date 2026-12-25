import type { ActorContext, CommunityActor, CommunityPost } from "../../../../contracts/community.ts";
import { randomUuidLower } from "../../utils/keys.ts";
import type { CommunityClient } from "../client.ts";
import { takenByEarlierPost, type draftRepository, type DraftPhoto } from "../draftBox.ts";
import type { Draft } from "./draft-content.ts";

/** The pictures of a draft, on this phone. */
export interface DraftFiles {
  find: (localPath: string) => Promise<string | undefined>;
  /** What is uploaded, where the upload does not read the file itself. */
  bytes: (uri: string) => Promise<ArrayBuffer>;
  release: (uri: string) => void;
  remove: (localPath: string) => Promise<void>;
}

/** The post as the feed shows it while it is on its way. */
export function optimisticPost(draft: Draft, author: CommunityActor, viewerKind: ActorContext["kind"], now = new Date()): CommunityPost {
  return {
    id: `optimistic-${draft.key}`,
    author,
    body: draft.text.trim(),
    createdAt: now.toISOString(),
    source: viewerKind === "OWNER" ? "HUMAN_MANUAL" : "OWNER_PROXY",
    ...(viewerKind !== "OWNER" ? { isProxy: true } : {}),
    visibility: draft.visibility,
    mentions: draft.mentions.map(({ id, displayName, handle }) => ({ id, displayName, handle, kind: "HUMAN", bio: "", avatar: null })),
    media: draft.photos.map(photo => ({
      kind: "IMAGE",
      path: photo.storagePath ?? photo.localPath,
      width: photo.width ?? null,
      height: photo.height ?? null,
      alt: null,
    })),
    commentsCount: 0,
    likeCount: 0,
    likedByMe: false,
    bookmarkedByMe: false,
    canDelete: false,
  };
}

/**
 * Sends a finished draft: its pictures one by one, then the post. What is uploaded is written down in the draft box at once, so
 * trying again goes on from there and sends no picture twice. `current` turns false when somebody else signed in meanwhile.
 */
export async function sendDraft(draft: Draft, { client, viewer, authorId, repo, files, current, onUploading, onChange }: {
  client: Pick<CommunityClient, "publish" | "uploadPostMedia" | "profile">;
  viewer: ActorContext;
  authorId?: string;
  repo: Pick<ReturnType<typeof draftRepository>, "checkpoint" | "cleanup">;
  files: DraftFiles;
  current: () => boolean;
  onUploading: (localPath: string, uploading: boolean) => void;
  onChange: (draft: Draft) => void;
}): Promise<CommunityPost> {
  const checkScope = () => { if (!current()) throw new Error("账号或身份已切换。"); };
  checkScope();
  let currentDraft = draft;
  if (draft.photos.length > 0) {
    const upload = client.uploadPostMedia;
    if (!upload) throw new Error("当前环境不支持上传图片。");
    const folder = (authorId ?? (await client.profile(viewer)).id).toLowerCase();
    const uploaded: DraftPhoto[] = [];
    for (const photo of draft.photos) {
      if (photo.storagePath) {
        uploaded.push(photo);
        continue;
      }
      onUploading(photo.localPath, true);
      const localUri = await files.find(photo.localPath);
      if (!localUri) throw new Error("草稿照片已失效，请移除后重新添加。");
      const storagePath = `${folder}/${randomUuidLower()}.${photo.ext}`;
      try {
        const bytes = await files.bytes(localUri);
        checkScope();
        await upload(storagePath, bytes, photo.contentType, localUri);
      } finally {
        files.release(localUri);
      }
      uploaded.push({ ...photo, storagePath });
      currentDraft = { ...currentDraft, photos: [...uploaded, ...draft.photos.slice(uploaded.length)] };
      checkScope();
      await repo.checkpoint(currentDraft).catch(() => undefined);
      onUploading(photo.localPath, false);
      onChange(currentDraft);
    }
  }
  const media = currentDraft.photos.flatMap(photo => photo.storagePath ? [{
    path: photo.storagePath,
    ...(photo.width ? { width: photo.width } : {}),
    ...(photo.height ? { height: photo.height } : {}),
  }] : []);
  checkScope();
  const post = await client.publish(viewer, currentDraft.text, currentDraft.key, {
    visibility: currentDraft.visibility,
    mentions: currentDraft.mentions.map(mention => mention.id),
    ...(media.length > 0 ? { media } : {}),
  }).catch(async problem => {
    if (!takenByEarlierPost(problem, draft.photos)) throw problem;
    const used = currentDraft.photos;
    currentDraft = { ...currentDraft, photos: used.map(({ storagePath: _used, ...photo }) => photo) };
    await repo.checkpoint(currentDraft).catch(() => undefined);
    // If no post has them after all, they would stay for good.
    await repo.cleanup(used, files.remove).catch(() => undefined);
    onChange(currentDraft);
    throw new Error("上次可能已经发出去了，请先看看主页。还要再发一篇的话，请再点一次发布。");
  });
  if (currentDraft.visibility !== "PUBLIC" && post.visibility !== currentDraft.visibility) {
    throw new Error("服务端返回的可见范围与你选择的不一致。请先核对动态。");
  }
  checkScope();
  await repo.checkpoint(currentDraft, true, files.remove).catch(() => undefined);
  return post;
}
