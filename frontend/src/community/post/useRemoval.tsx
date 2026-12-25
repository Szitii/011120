import { useState } from "react";
import type { ActorContext, CommunityPost } from "../../../../contracts/community.ts";
import { GlassConfirmSheet } from "../../components/GlassConfirmSheet";
import type { OwnerCompanionSummary } from "../../contracts";
import { communityRequestKey } from "../../utils/keys.ts";
import { clearPostMedia } from "../PostImage.tsx";
import type { CommunityPageState } from "../useCommunityPage";

/** `by`: the user's companion who wrote it, and as whom it is deleted. `under`: somebody's comment under the viewer's post. */
export type DeleteTarget = { kind: "posts" | "comments"; id: string; by?: OwnerCompanionSummary; under?: boolean };

export const DELETE_AS_COMPANION = "删除（以 TA 的身份）";

/** Asks, and deletes the post or a comment under it. The page goes with its post; after a comment it is read again. */
export function useRemoval({ client, viewer, store, busy, busyRef, mutate, error, setError, onChanged, onBack }: CommunityPageState, post: CommunityPost | undefined,
  { onCommentGone, readAgain }: { onCommentGone: (id: string) => void; readAgain: () => Promise<void> }) {
  const [target, setTarget] = useState<DeleteTarget>();

  function confirm() {
    if (!client || !target) return;
    const pictures = target.kind === "posts" ? post?.media?.map(media => media.path) ?? [] : [];
    const writer: ActorContext = target.by ? { kind: "COMPANION", id: target.by.companionId } : viewer;
    void mutate(() => client.remove(writer, target.kind, target.id, communityRequestKey()), {
      success: () => {
        setTarget(undefined);
        if (target.kind === "posts") {
          store.forget(target.id);
          clearPostMedia(target.id);
        } else onCommentGone(target.id);
        for (const path of pictures) void client.deletePostMedia?.(path).catch(() => undefined);
      },
      after: () => {
        if (target.kind !== "posts") return readAgain();
        onChanged();
        onBack();
      },
    });
  }

  return {
    remove: (next: DeleteTarget) => { if (!busyRef.current) setTarget(next); },
    asking: target !== undefined,
    sheet: <GlassConfirmSheet danger visible={Boolean(target)} title={target?.under ? "移除评论" : "删除内容"} confirmLabel={target?.under ? "移除" : "删除"}
      message={error || (target?.under ? "移除后，所有人都看不到这条评论和它下面的回复。"
        : `${target?.by ? `会以「${target.by.displayName}」的身份删除。` : ""}删除后，该内容将从社区和相关通知中隐藏。`)}
      busy={busy} onConfirm={confirm} onClose={() => {
        if (busyRef.current) return;
        setTarget(undefined);
        setError("");
      }} />,
  };
}
