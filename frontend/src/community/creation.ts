import type { CommunityPost, PostVisibility } from "../../../contracts/community.ts";
import { extractTopics } from "./topic-text.ts";

// Below this effective width, badges and author names compete for one line.
export function singleColumnPlaza(width: number, fontScale: number) {
  return width / fontScale < 345;
}

export const APPEARANCE_TOPIC = "外观分享";

export function isAppearanceWork(post: Pick<CommunityPost, "topics" | "visibility" | "media" | "body">) {
  return post.visibility === "PUBLIC" && !!post.media?.[0]?.path?.trim()
    && (post.topics ?? extractTopics(post.body)).slice(0, 5).includes(APPEARANCE_TOPIC);
}

export function appearanceHint(text: string, visibility: PostVisibility, photos: number, fromPlaza: boolean) {
  const index = extractTopics(text).indexOf(APPEARANCE_TOPIC);
  if (index < 0) return fromPlaza ? "已移除 #外观分享，将按普通动态发布。" : undefined;
  if (visibility !== "PUBLIC") return "会按当前可见范围发布，不进入公开外观广场。";
  if (index >= 5) return "只有前 5 个话题生效，请将 #外观分享 前移。";
  if (!photos) return "外观广场只展示有图的公开动态。第一张图会作为封面。";
  return "公开发布后，第一张图将作为外观封面。";
}

const outlines = new Map([
  ["晒小家", ["使用的平台", "最喜欢的细节", "搭建经验"]],
  [APPEARANCE_TOPIC, ["适用版本", "作者与原作链接", "使用许可", "使用方法"]],
  ["小家教程", ["适用环境", "准备工作", "操作步骤", "如何恢复"]],
  ["小家求助", ["使用环境", "遇到的问题", "已经试过的方法"]],
]);

export function creationOutline(topic: string) {
  const labels = outlines.get(topic);
  return labels && ["#" + topic, ...labels.map(label => label + "：")].join("\n");
}

export function untouchedOutline(text: string) {
  const first = text.trim().split(/\s/, 1)[0];
  if (!first.startsWith("#")) return false;
  const outline = creationOutline(first.slice(1));
  if (!outline) return false;
  const lines = new Set(outline.split("\n"));
  return text.trim().split("\n").every(line => !line.trim() || lines.has(line.trim()));
}

export type PlazaPage<T> = { items: T[]; nextCursor?: string | null };
export type PlazaResults<T> = PlazaPage<T> & { seen: Set<string> };

export function mergePlazaPage<T extends { id: string }>(
  previous: PlazaResults<T> | undefined, page: PlazaPage<T>, eligible?: (item: T) => boolean,
) {
  const seen = new Set(previous?.seen);
  const nextCursor = page.nextCursor || undefined;
  if (nextCursor && seen.has(nextCursor)) throw new Error("Repeated plaza cursor");
  if (nextCursor) seen.add(nextCursor);
  const unique = new Map(previous?.items.map(item => [item.id, item]));
  for (const item of page.items) {
    if (!eligible || eligible(item)) unique.set(item.id, item);
    else unique.delete(item.id);
  }
  return { items: [...unique.values()], seen, nextCursor };
}
