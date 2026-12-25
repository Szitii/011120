import type { DiaryPage, DiaryWriteResult } from "../../../contracts/chat.ts";

export type ShelfMeta = {
  count: number;
  hasMore: boolean;
  latestAt?: string;
  loading?: boolean;
  failed?: boolean;
};

/** What the cover of a book says, from the first page of its diary. */
export function shelfMetaOf(page: Pick<DiaryPage, "items" | "nextCursor">, companionId: string, removed: ReadonlySet<string>): ShelfMeta {
  const own = page.items
    .filter(item => item.companionId === companionId && !removed.has(item.id))
    .sort((a, b) => b.writtenAt.localeCompare(a.writtenAt) || b.id.localeCompare(a.id));
  return { count: own.length, hasMore: Boolean(page.nextCursor), latestAt: own[0]?.writtenAt, loading: false };
}

const FAILURES = {
  UNAVAILABLE: "当前没有可用模型，暂时无法写日记。已有日记仍可阅读。",
  DISABLED: "日记生成暂未开放。已有日记仍可阅读。",
  QUOTA: "今天的日记生成额度已用完。",
  BLOCKED: "本次日记未通过内容审核。",
  ERROR: "本次日记没能生成。已有日记仍可阅读。",
} as const;

/** What a check for a new entry says on the page. `asked`: somebody tapped for it; only then is "nothing to write" worth a line. */
export function writeNotice({ status, failure }: Pick<DiaryWriteResult, "status" | "failure">, asked: boolean): string | undefined {
  if (failure && failure in FAILURES) return FAILURES[failure];
  if (status === "OFF") return "日记已关闭，可以在家机设置里开启。";
  if (asked && status === "NOT_DUE") return "还没到写下一篇日记的时间。";
  if (asked && status === "NOTHING_NEW") return "从上一篇到现在，还没有新内容可写。";
  return undefined;
}
