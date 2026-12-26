/**
 * Names as the community shows them: a person's, and a Companion's with its account name. Read where one becomes
 * public, not where a Companion gets it: before that only its Owner sees it. Names that are public already stay.
 */
import { RequestProblem } from "../http/types.ts";

/** What shows nothing: zero-width signs, those that turn the direction of writing round, blanks that are no space. */
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Zl}\p{Zp}\u2800]/gu;
/** Where an emoji is made with one: between its parts, behind it for the coloured form, in the flags of England, Scotland and Wales. */
const IN_EMOJI = /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])\u200d(?=\p{Extended_Pictographic})|(?<=\p{Emoji})[\ufe0e\ufe0f]|(?<=\u{1f3f4})[\u{e0020}-\u{e007e}]+\u{e007f}/gu;

/**
 * What the team is called, and nobody else: two people of the same name look the same here. The Chinese words wherever
 * they stand, whatever stands between their characters; the Latin ones as whole words (there is an admin in Badminton).
 */
const OURS = /官方|客服|管理[员員]|[运運][营營]|系[统統]通知|(?<!\d)011120(?!\d)/;
const OURS_LATIN = /(?<![a-z])(?:admin(?:istrator)?|moderator|official|support|system)(?![a-z])/;

/** Whether there is anything to see in a text. */
export const visible = (text: string): boolean => text.replace(UNSEEN, "").trim() !== "";

/** Throws when a name cannot be public. It is kept as it was written; only for this look are its characters made alike. */
export function admitName(name: string): void {
  const plain = name.normalize("NFKC").toLowerCase();
  if (!visible(name) || name.replace(IN_EMOJI, "").search(UNSEEN) >= 0 || OURS.test(plain.replace(/[^\p{L}\p{N}]/gu, "")) || OURS_LATIN.test(plain)) {
    throw new RequestProblem(400, "NAME_NOT_ALLOWED", "This name cannot be used in public.");
  }
}
