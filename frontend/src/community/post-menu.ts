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

export type CommentDangerAction = "remove" | "report" | "delete";

/** `canRemove`: the viewer wrote the post, not the comment. Taking it away is no answer to somebody who should be reported. */
export function commentDangerActions({ canDelete, canRemove, canReport }: {
  canDelete: boolean; canRemove?: boolean; canReport: boolean;
}): CommentDangerAction[] {
  if (canDelete) return ["delete"];
  return [...(canRemove ? ["remove" as const] : []), ...(canReport ? ["report" as const] : [])];
}
