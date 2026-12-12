export type ComposerSelection = { start: number; end: number };

export function inlineToken(text: string, position: number) {
  const caret = Math.max(0, Math.min(position, text.length));
  const before = text.slice(0, caret);
  // iOS may keep the syllables of marked pinyin separated until conversion.
  const match = /(?:^|[^a-zA-Z0-9._+@#-])(@[\p{L}\p{M}\p{N}_·.-]*|#(?:[a-zü]+(?:[ \u00a0\u2006\u202f']+[a-zü]+)*[ \u00a0\u2006\u202f']*|[\p{L}\p{M}\p{N}_·.-]*))$/iu.exec(before);
  if (!match) return undefined;
  const raw = match[1];
  const marker = raw[0];
  const query = raw.slice(1);
  const suffix = (/^[\p{L}\p{M}\p{N}_·.-]*/u.exec(text.slice(caret))?.[0] ?? "").replace(/\.+$/, "");
  return { marker, query, start: caret - raw.length, end: caret + suffix.length };
}

export function replaceComposerRange(text: string, range: ComposerSelection, value: string, separate = false) {
  const rest = text.slice(range.end);
  const spacer = separate && (!rest || /^[\p{L}\p{M}\p{N}@#]/u.test(rest)) ? " " : "";
  const prefix = text.slice(0, range.start);
  const leadingSpace = /^[@#]/.test(value) && /[\p{L}\p{M}\p{N}._+@#-]$/u.test(prefix) ? " " : "";
  const before = prefix + leadingSpace + value + spacer;
  const caret = before.length + (separate && /^\s/u.test(rest) ? 1 : 0);
  return { text: before + rest, selection: { start: caret, end: caret } };
}
