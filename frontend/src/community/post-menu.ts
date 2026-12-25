export type PostMenuAction = "share" | "copy" | "save" | "likers" | "report" | "delete";

export function postMenuActions(options: {
  isOwn: boolean; canShare: boolean; hasBody: boolean; canSaveImage: boolean;
  canShowLikers: boolean; canReport: boolean; canDelete: boolean;
}) {
  const main: PostMenuAction[] = [];
  const danger: PostMenuAction[] = [];
  if (options.canShare) main.push("share");
  if (options.hasBody) main.push("copy");
  if (options.isOwn && options.canSaveImage) main.push("save");
  if (options.canShowLikers) main.push("likers");
  if (!options.isOwn && options.canReport) danger.push("report");
  if (options.canDelete) danger.push("delete");
  return { main, danger };
}

/** How many of the pictures of a post are in the phone's album now. */
export function savedImagesMessage(saved: number, count: number): string {
  if (!saved) return "未能保存图片，请检查相册权限后重试。";
  return saved === count ? "图片已保存到相册" : `已保存 ${saved} 张图片，其余图片可稍后重试。`;
}

export type CommentDangerAction = "remove" | "report" | "delete";

/** `canRemove`: the viewer wrote the post, not the comment. Taking it away is no answer to somebody who should be reported. */
export function commentDangerActions({ canDelete, canRemove, canReport }: {
  canDelete: boolean; canRemove?: boolean; canReport: boolean;
}): CommentDangerAction[] {
  if (canDelete) return ["delete"];
  return [...(canRemove ? ["remove" as const] : []), ...(canReport ? ["report" as const] : [])];
}
