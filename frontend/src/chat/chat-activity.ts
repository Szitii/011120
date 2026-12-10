import type { ChatActivity, ChatActivityKind } from "../../../contracts/chat.ts";

const PRESENTATION: Record<ChatActivityKind, string | null> = {
  MEMORY: "记下了一件事",
  KNOWLEDGE: null,
  COMMUNITY: null,
  SKILL: null,
  SEARCH: null,
  PICTURE: null,
};

// These Unicode code points are decorative four-point stars. Preserve ordinary user punctuation.
export function stripActivityDecoration(label: string): string {
  return label.replace(/[\u2726-\u2728\u2729\u272D\u272E\u{1F31F}\u{1F4AB}]\uFE0F?/gu, "").replace(/\s+/g, " ").trim();
}

const BACKGROUND_ACTION = /看了看(?:照片|图片)|查看了.{0,12}(?:照片|图片)|查看图片|看图|调用(?:了)?工具|工具调用|(?:检索|读取|回顾|查找)(?:了)?记忆|(?:AI\s*)?正在思考|正在分析|搜索了|读取了/u;
const MEMORY_SAVED = /(?:记住|记下)(?:了|这|一)|已(?:记住|记下|记录)|保存(?:了)?(?:一条|新的?)记忆|新增(?:了)?(?:一条)?记忆/u;

export function chatActivityFeedback(items?: readonly ChatActivity[]): string | undefined {
  for (const activity of items ?? []) {
    const display = PRESENTATION[activity.kind];
    if (typeof display !== "string") continue;
    const label = stripActivityDecoration(activity.label);
    if (!BACKGROUND_ACTION.test(label) && MEMORY_SAVED.test(label)) return display;
  }
}
