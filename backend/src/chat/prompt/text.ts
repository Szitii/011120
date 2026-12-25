/** Cutting text for a prompt. */
import { maskCredentials } from "../../base/private-text.ts";

/** "120 characters of it…": the Owner's post as one line. */
export const clip = (text: string, max = 120): string => {
  // By characters, not UTF-16 units: a cut through the middle of an emoji leaves half of it in the prompt.
  const chars = Array.from(oneLine(text));
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
};

export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** A multi-line text as the models are told it: credentials masked, at most one blank line in a row, cut at `max`. */
export const block = (value: unknown, max: number): string => typeof value !== "string" ? ""
  : Array.from(maskCredentials(value).replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim()).slice(0, max).join("");

export const cut = (text: string, max: number): string => {
  const chars = Array.from(oneLine(text));
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max).join("")}……`;
};

const CHINESE_NUMBERS = "一二三四五六七八九十";
/** The number a replace mark names: plain or full-width digits, or 一 to 十. */
export const numberOf = (text: string): number => CHINESE_NUMBERS.includes(text) ? CHINESE_NUMBERS.indexOf(text) + 1
  : Number(text.replace(/[０-９]/g, digit => String(digit.charCodeAt(0) - 0xff10)));
