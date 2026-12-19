import type { ChatMessage } from "../../../contracts/chat";

export function sliceImmersiveMessages(items: readonly ChatMessage[], expanded: boolean): ChatMessage[] {
  const visible = items.filter(item => !!item.body?.trim());
  return expanded ? visible.slice(-20) : visible.slice(-4);
}
