import type { ActorContext, PostVisibility } from "../../../../contracts/community";
import { ApiProblemError, communityWriteMessage } from "../../api/errors";
import type { DraftPhoto } from "../draftBox";
import { MAX_MENTIONS, type Mention } from "../MentionPicker";

export const MAX_PHOTOS = 9;
export type Draft = {
  id: string;
  text: string;
  key: string;
  photos: DraftPhoto[];
  visibility: PostVisibility;
  mentions: Mention[];
};

function isLocalPhotoPath(value: unknown): value is string {
  return typeof value === "string" && /^post-community-[a-z0-9-]+\.[a-z0-9]{1,8}$/.test(value);
}

export function readDraftPhotos(value: unknown): DraftPhoto[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: DraftPhoto[] = [];
  for (const item of value) {
    if (isLocalPhotoPath(item) && !seen.has(item)) {
      seen.add(item);
      result.push({ localPath: item, contentType: "image/jpeg", ext: "jpg" });
    } else if (item && typeof item === "object" && "localPath" in item && isLocalPhotoPath(item.localPath) && !seen.has(item.localPath)) {
      seen.add(item.localPath);
      const record = item as Record<string, unknown>;
      const ext = record.ext === "png" || record.ext === "webp" ? record.ext : "jpg";
      const contentType = record.contentType === "image/png" || record.contentType === "image/webp" ? record.contentType : "image/jpeg";
      result.push({
        localPath: item.localPath,
        contentType,
        ext,
        width: typeof record.width === "number" ? record.width : undefined,
        height: typeof record.height === "number" ? record.height : undefined,
        storagePath: typeof record.storagePath === "string" ? record.storagePath : undefined,
      });
    }
    if (result.length >= MAX_PHOTOS) break;
  }
  return result;
}

export function hasDraftContent(draft: Draft | undefined, defaultVisibility: PostVisibility) {
  return Boolean(draft && (draft.text.trim() || draft.photos.length || draft.mentions.length || draft.visibility !== defaultVisibility));
}

export function firstDraftLine(text: string): string {
  const line = text.split(/\r?\n/).map(item => item.trim()).find(Boolean);
  return line ?? "纯图片草稿";
}

export function formatDraftTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "刚刚";
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const pad = (n: number) => String(n).padStart(2, "0");
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return `今天 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function readMentions(value: unknown): Mention[] {
  if (!Array.isArray(value)) return [];
  const entries = new Map<string, Mention>();
  for (const item of value) {
    if (item && typeof item.id === "string" && typeof item.displayName === "string" && typeof item.handle === "string") {
      entries.set(item.id, { id: item.id, displayName: item.displayName, handle: item.handle });
    }
  }
  return [...entries.values()].slice(0, MAX_MENTIONS);
}
export function friendlyComposeError(problem: unknown, viewerKind: ActorContext["kind"]): string {
  if (problem instanceof ApiProblemError) {
    return communityWriteMessage(problem, viewerKind, "发帖");
  }
  if (problem instanceof Error && problem.message) {
    if (/[\u4e00-\u9fa5]/.test(problem.message)) return problem.message;
    const lower = problem.message.toLowerCase();
    if (lower.includes("network") || lower.includes("timeout") || lower.includes("fetch")) {
      return "网络连接异常，请检查网络后重试。";
    }
    if (lower.includes("cancel") || lower.includes("abort")) {
      return "操作已取消。";
    }
    if (lower.includes("storage") || lower.includes("formdata") || lower.includes("upload")) {
      return "图片上传失败，请稍后重试。";
    }
  }
  return communityWriteMessage(problem, viewerKind, "发帖");
}
