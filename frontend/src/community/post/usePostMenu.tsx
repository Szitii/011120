import { useState } from "react";
import { Platform } from "react-native";
import type { CommunityPost, ReportTarget } from "../../../../contracts/community.ts";
import { BottomSheet } from "../../components/BottomSheet.tsx";
import { GlassActionGroups, type GlassAction } from "../../components/GlassActionGroups";
import { postMenuActions, type PostMenuAction } from "../post-menu";
import { useAfterSheet } from "../useAfterSheet";
import type { CommunityPageState } from "../useCommunityPage";
import { copyText, savePostImages } from "./take-along";
import type { usePostAuthor } from "./usePostAuthor";
import { DELETE_AS_COMPANION, type DeleteTarget } from "./useRemoval";

/** What else can be done with the post: `button` for the top bar, when there is anything, and the sheet it opens. */
export function usePostMenu(page: CommunityPageState, post: CommunityPost | undefined, { isOwn, companion }: Pick<ReturnType<typeof usePostAuthor>, "isOwn" | "companion">,
  { onShare, onReport, onRemove }: { onShare: (post: CommunityPost) => void; onReport: (target: ReportTarget) => void; onRemove: (target: DeleteTarget) => void }) {
  const { client, own, active, busy, navigate, shareChatClient, shareDmClient } = page;
  const [open, setOpen] = useState(false);
  const afterMenu = useAfterSheet(active);
  const { main, danger } = post ? postMenuActions({
    isOwn: isOwn || !!companion, canShare: post.visibility === "PUBLIC" || Boolean(shareChatClient || shareDmClient), hasBody: Boolean(post.body.trim()),
    canSaveImage: Platform.OS !== "web" && Boolean(client?.postMediaSource && post.media?.some(item => item.kind === "IMAGE")),
    canShowLikers: Boolean(client?.likers && post.likeCount > 0),
    canReport: Boolean(own), canDelete: post.canDelete || !!companion,
  }) : { main: [], danger: [] };
  const hasMenu = main.length + danger.length > 0;

  function row(key: PostMenuAction, post: CommunityPost): GlassAction {
    const actions: Record<PostMenuAction, Omit<GlassAction, "key">> = {
      share: { label: "转发给家机 / 好友", icon: "arrow-redo-outline", onPress: () => onShare(post) },
      copy: { label: "复制正文", icon: "copy-outline", onPress: () => void copyText(page, post.body) },
      save: { label: "保存图片", icon: "download-outline", onPress: () => void savePostImages(page, post) },
      likers: { label: "查看赞过的人", icon: "heart-outline", onPress: () => navigate({ type: "likers", id: post.id }) },
      report: { label: "举报动态", icon: "flag-outline", onPress: () => onReport({ kind: "POST", id: post.id }) },
      delete: { label: companion ? DELETE_AS_COMPANION : "删除动态", icon: "trash-outline", onPress: () => onRemove({ kind: "posts", id: post.id, by: companion }) },
    };
    const action = actions[key];
    return { ...action, key, onPress: () => afterMenu.choose(() => setOpen(false), action.onPress) };
  }

  return {
    button: hasMenu ? { accessibilityLabel: "更多动态操作", accessibilityState: { expanded: open }, disabled: busy, onPress: () => setOpen(true) } : undefined,
    sheet: (
      <BottomSheet glass grouped visible={open && hasMenu} title="更多动态操作"
        onClose={() => setOpen(false)} onDismiss={afterMenu.ran}>
        {post && <GlassActionGroups main={main.map(key => row(key, post))} danger={danger.map(key => row(key, post))} />}
      </BottomSheet>
    ),
  };
}
