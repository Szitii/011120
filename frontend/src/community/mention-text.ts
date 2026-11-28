export function typedMentionOffset(previous: string, next: string): number | undefined {
  if (next.length !== previous.length + 1) return;
  let offset = 0;
  while (offset < previous.length && previous[offset] === next[offset]) offset++;
  if (next[offset] === "@" && (offset === 0 || !/[a-z0-9._+-]/i.test(next[offset - 1]))
      && previous.slice(offset) === next.slice(offset + 1)) return offset;
}

export function insertMention(text: string, name: string, trigger?: number): string {
  if (trigger !== undefined && text[trigger] === "@") {
    const after = text.slice(trigger + 1);
    return `${text.slice(0, trigger)}@${name}${/^\s/u.test(after) ? "" : " "}${after}`;
  }
  const spacer = text && !/\s$/u.test(text) ? " " : "";
  return `${text}${spacer}@${name} `;
}
