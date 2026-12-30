/** Counting how somebody writes, for a persona made of what they wrote (ai-chat.ts, chat-log/twin.ts). */
import { hasActiveContent, hasCredential, hasPii, hasPromptInjection } from "../base/private-text.ts";

export const chars = (text: string): number => Array.from(text).length;
export const percent = (part: number, whole: number): number => (whole === 0 ? 0 : Math.round(100 * part / whole));
/** One decimal below ten, so a rare phrase does not read as "0%". */
export const rate = (part: number, whole: number): string => {
  const value = whole === 0 ? 0 : 100 * part / whole;
  return value >= 10 ? `${Math.round(value)}%` : `${Math.max(0.1, Math.round(value * 10) / 10)}%`;
};
/** At most `count` of `list`, spread evenly over it (all of it when it is no longer). */
export const spread = <T>(list: readonly T[], count: number): T[] =>
  list.length <= count ? [...list] : Array.from({ length: count }, (_, n) => list[Math.floor((n + 0.5) * list.length / count)]!);

/** What may be shown to a model and kept: no credential, private number or address, instruction or link. */
export const clean = (text: string): boolean => !hasCredential(text) && !hasPii(text) && !hasPromptInjection(text) && !hasActiveContent(text)
  && !/\{\{|<START>|<BOT>|<USER>/i.test(text);

// Looked for from where such a run begins: one tried from each of its signs takes the square of its length.
export const ENDS = /(?<![。.！!？?~～…])[。.！!？?~～…]+$/u;
export const PARTICLES = ["啊", "呀", "吧", "呢", "嘛", "哦", "噢", "啦", "哈", "呗", "捏", "耶", "哇", "喔", "嗯", "欸", "诶", "咯", "喽", "哒", "滴", "惹"];
export const FACE = /\p{Extended_Pictographic}/u;
export const FACES = /\p{Extended_Pictographic}|\[[一-龥A-Za-z]{1,6}\]/gu;

/** The most frequent of `found`, as "「x」3%" of `whole`, at least `least` percent each. */
export function commonest(found: ReadonlyMap<string, number>, whole: number, most: number, least: number): string[] {
  return [...found].sort((a, b) => b[1] - a[1]).filter(([, count]) => 100 * count / whole >= least).slice(0, most)
    .map(([what, count]) => `「${what}」${rate(count, whole)}`);
}

export const month = (at: number): string => `${new Date(at).getUTCFullYear()}年${new Date(at).getUTCMonth() + 1}月`;
