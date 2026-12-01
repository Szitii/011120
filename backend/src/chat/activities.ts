import type { ChatActivity, ChatActivityKind } from "../../../contracts/chat.ts";
import { hasCredential } from "../companion-import/policy.ts";
import { hasInternalModelLeak } from "./prompt.ts";
import { SafetyPipeline } from "./safety.ts";

export type { ChatActivity, ChatActivityKind };

const MAX_ACTIVITIES = 6;
const MAX_LABEL_CHARS = 24;
const MAX_SUMMARY_CHARS = 80;
const PATH_HINT = /(?:^|[\s"'`(])(?:~\/|\/Users\/|\/home\/|\/tmp\/|\/var\/|\/etc\/|[A-Za-z]:\\)/;
const COMMAND_HINT = /(?:&&|\|\||;\s*(?:rm|cat|ls|cd|sh|bash|zsh|curl|wget|node|python|openclaw)\b|\$\([^)]+\)|`[^`]+`)/i;

const safety = new SafetyPipeline();
const clip = (text: string, max: number): string => Array.from(text.replace(/\s+/g, " ").trim()).slice(0, max).join("");

function cleanField(text: string, max: number): string | null {
  const trimmed = clip(text, max);
  if (!trimmed || hasInternalModelLeak(trimmed) || hasCredential(trimmed) || PATH_HINT.test(trimmed) || COMMAND_HINT.test(trimmed)) {
    return null;
  }
  const scan = safety.scanOutput(trimmed);
  if (scan.decision === "BLOCK") return null;
  const safe = clip(scan.sanitized, max);
  return safe.length > 0 ? safe : null;
}

/** Keep only verified, deduplicated, strictly desensitized Companion activities. */
export function sanitizeActivities(items: readonly ChatActivity[]): ChatActivity[] {
  const seen = new Set<string>();
  const kept: ChatActivity[] = [];
  for (const item of items) {
    if (kept.length >= MAX_ACTIVITIES) break;
    const label = cleanField(item.label, MAX_LABEL_CHARS);
    const summary = cleanField(item.summary, MAX_SUMMARY_CHARS);
    if (!label || !summary) continue;
    const key = `${item.kind}\0${summary}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({ kind: item.kind, label, summary });
  }
  return kept;
}

export const memoryActivity = (count: number): ChatActivity => ({
  kind: "MEMORY",
  label: "翻了翻记忆",
  summary: `回忆起 ${count} 条相关记忆`,
});

export const knowledgeActivity = (count: number): ChatActivity => ({
  kind: "KNOWLEDGE",
  label: "翻了翻资料",
  summary: `参考了 ${count} 条设定资料`,
});

export const pictureActivity = (count: number): ChatActivity => ({
  kind: "PICTURE",
  label: "看了看照片",
  summary: `查看了 ${count} 张照片的内容`,
});

export const searchActivity = (count: number): ChatActivity => ({
  kind: "SEARCH",
  label: "上网查了查",
  summary: `联网查询了 ${count} 次公开信息`,
});

export const skillActivity = (title?: string): ChatActivity => {
  const safeTitle = title ? cleanField(title, 16) : null;
  return {
    kind: "SKILL",
    label: "用了一下小技能",
    summary: safeTitle ? `使用「${safeTitle}」完成了一次查询` : "调用了一项技能完成查询",
  };
};

export const communityActivity = (summary: string): ChatActivity => ({
  kind: "COMMUNITY",
  label: "逛了逛社区",
  summary,
});
