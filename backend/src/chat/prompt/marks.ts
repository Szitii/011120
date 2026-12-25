/** The marks a model writes into its answer (voice, sounds, actions, shares, reminders, mood, crisis), and taking them out again. */
import type { CompanionAction } from "../../../../contracts/companion-actions.ts";
import type { CompanionMood, MoodWord } from "../../../../contracts/chat.ts";
import type { ChatClaim, MoodChange, ReminderChange } from "../port.ts";
import type { CrisisLevel } from "../crisis.ts";
import type { Emotion } from "../voices.ts";
import { oneLine, numberOf } from "./text.ts";
import { localStamp } from "./clock.ts";

export const PASS = "[不说话]";

/** How a message the Companion says aloud is marked: [语音] or [语音:开心] at the start of its line. */
export const VOICE_TONES: Readonly<Record<string, Emotion>> = {
  开心: "happy", 难过: "sad", 生气: "angry", 惊讶: "surprised", 平静: "calm", 害怕: "fearful", 厌恶: "disgusted",
};
// The marks below are looked for in whatever a model or an Owner's own agent answers, however long that is. So
// that it takes no longer than the text is long, no two neighbouring parts of a pattern may take the same
// characters, and free text inside a mark has a limit (test/long-replies.test.ts).
const VOICE_MARK = /^[[【［]\s*语音\s*(?:[:：]\s*(?:([^\]】］\s]+)\s*)?)?[\]】］]\s*/;
/** One that is not at the start of its line marks nothing, and nobody is to read it. */
const STRAY_VOICE_MARK = /[[【［]\s*语音\s*(?:[:：][^\]】］\n]{0,20})?[\]】］]/g;

/** A message with its voice mark removed: `voice` false for text, else the tone (null: none given or unknown). */
export function splitVoice(message: string): { text: string; voice: false | Emotion | null } {
  const mark = VOICE_MARK.exec(message);
  const text = message.slice(mark?.[0].length ?? 0).replace(STRAY_VOICE_MARK, "").trim();
  if (mark === null) return { text, voice: false };
  const tone = mark[1] ?? "";
  return { text, voice: Object.hasOwn(VOICE_TONES, tone) ? VOICE_TONES[tone]! : null };
}

/**
 * Sounds a voice message may hold, written （笑） in the message: the speech provider's own tags.
 * The Owner reads the message without them; the voice makes the sound. The tags' English names are
 * read too, so one the model wrote in English is not shown either. Any other word in brackets stays.
 */
export const VOICE_SOUNDS: Readonly<Record<string, string>> = {
  笑: "laughs", 轻笑: "chuckle", 叹气: "sighs", 吸气: "inhale", 呼气: "exhale", 倒吸一口气: "gasps",
  吸鼻子: "sniffs", 抽泣: "sniffs", 哼: "snorts", 嗯: "emm", 哼歌: "humming", 喘气: "pant", 清嗓子: "clear-throat",
};
const SOUND_TAGS = new Set(Object.values(VOICE_SOUNDS));
const SOUND_MARK = /[（(]\s*([^（）()\s]{1,16}?)(?:…+|\.{2,})?\s*[）)]/g;
const soundTag = (word: string): string | undefined =>
  Object.hasOwn(VOICE_SOUNDS, word) ? VOICE_SOUNDS[word] : SOUND_TAGS.has(word.toLowerCase()) ? word.toLowerCase() : undefined;

/** A voice message as the Owner reads it: its sound marks removed. */
export const unvoiced = (text: string): string =>
  text.replace(SOUND_MARK, (mark, word: string) => soundTag(word) === undefined ? mark : "").replace(/[ \t]{2,}/g, " ").replace(/ ?\n ?/g, "\n").trim();
/** A voice message as it is sent to be spoken: its sound marks in the provider's tags, (laughs). */
export const voiced = (text: string): string =>
  text.replace(SOUND_MARK, (mark, word: string) => { const tag = soundTag(word); return tag === undefined ? mark : `(${tag})`; });

/** How a home-room action reads in the transcript (the Owner did it to this Companion). */
export const ACTION_TEXT: Record<CompanionAction, string> = {
  WAVE: "在小家里向你挥了挥手", PAT_HEAD: "在小家里摸了摸你的头", HUG: "在小家里抱了抱你", CUDDLE: "在小家里贴了贴你",
};
/** The same actions done by a Companion to the Owner: how they read in the transcript. */
const OWN_ACTION_TEXT: Record<CompanionAction, string> = {
  WAVE: "向主人挥了挥手", PAT_HEAD: "摸了摸主人的头", HUG: "抱了抱主人", CUDDLE: "和主人贴了贴",
};
export const actionText = (companionId: string | null, action: CompanionAction): string =>
  `（${(companionId === null ? ACTION_TEXT : OWN_ACTION_TEXT)[action]}）`;

/**
 * How a Companion marks an action of its own: [动作:抱抱] on a line. A model that writes 拥抱 or
 * 摸摸头 means the same, so a name is read by the first character of ours it contains.
 */
export const ACTION_NAMES: readonly [name: string, action: CompanionAction][] =
  [["挥手", "WAVE"], ["摸头", "PAT_HEAD"], ["抱抱", "HUG"], ["贴贴", "CUDDLE"]];
const ACTION_MARK = /[[【［]动作\s*(?:[:：]\s*)?(?:([^\]】］\s]{1,40})\s*)?[\]】］]/g;
export const actionMark = (action: CompanionAction): string => `[动作:${ACTION_NAMES.find(named => named[1] === action)![0]}]`;

/** The messages with every action mark removed, and the first action they named (null: none, or not one of ours). */
export function splitAction(messages: readonly string[]): { messages: string[]; action: CompanionAction | null } {
  let action: CompanionAction | null = null;
  const rest = messages.map(message => message.replace(ACTION_MARK, (_mark, name = "") => {
    action ??= ACTION_NAMES.find(named => name.includes(named[0][0]!))?.[1] ?? null;
    return "";
  }).trim());
  return { messages: rest, action };
}

/**
 * How a Companion shares one of the posts it was shown (ChatClaim.sharable) with its reply:
 * [分享:2] anywhere in it. Every such mark is removed; the first one that names a post counts.
 */
const SHARE_MARK = /[[【［]\s*分享\s*(?:[:：]\s*)?(?:(\d{1,2})\s*)?[\]】］]/g;

/** The messages with every share mark removed, and the post the first good one names (null: none). */
export function splitShare(messages: readonly string[], sharable: ChatClaim["sharable"] = []): { messages: string[]; postId: string | null } {
  let postId: string | null = null;
  const rest = messages.map(message => message.replace(SHARE_MARK, (_mark, number = "") => {
    postId ??= sharable[Number(number) - 1]?.postId ?? null;
    return "";
  }).trim());
  return { messages: rest, postId };
}

/**
 * How a Companion sets a reminder in a reply, and cancels one: [提醒:2026-11-27 08:00 叫主人起床]
 * and [取消提醒:1] (the number is the reminder's place in the list it was shown). The day may also be written
 * 2026年11月27日, 11-27, 今天, 明天 or 后天, and the time 8点 or 8点半. A mark that cannot be read is taken out all the
 * same, and asks for a reminder without a time: the Owner is told that it was not set. Other words in brackets
 * that happen to begin with 提醒 (no colon, or in 【】 without a day and a time) are the Companion's own and stay.
 */
const REMIND_MARK = /(?:\[\s*提醒\s*[:：]|[【［]\s*提醒\s*[:：](?=\s*(?:\d|[今明后每][^\]】］\d]{0,10}\d{1,2}\s*[:：点])))([^\]】］]{0,330})[\]】］]/g;
const REMIND_WHEN = /^\s*(?:(?:(\d{4})\s*[-/.年]\s*)?(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?|(今天|明天|后天))[\sT，,]*(\d{1,2})\s*(?:[:：]\s*(\d{2})(?!\d)(?:[:：]\d{2})?|点(?:(半)|(\d{1,2})分?)?)(.*)$/s;
const CANCEL_MARK = /[[【［]\s*取消提醒\s*(?:[:：]\s*)?(\d{1,2})\s*[\]】］]/g;
const OTHER_CANCEL_MARK = /[[【［]\s*取消提醒[^\]】］]{0,300}[\]】］]/g;
/** A reminder's note is at most this long (the database's limit). */
const REMINDER_NOTE_CHARS = 100;

/** What one mark asks for; `today` is the Owner's, "2026-11-27". A date without a year is the next such day. */
function reminderOf(mark: string, today: string): NonNullable<ReminderChange["set"]>[number] {
  const [, year, month, day, named, hour, minute, half, past, rest] = REMIND_WHEN.exec(mark) ?? [];
  const note = Array.from(oneLine(rest ?? mark)).slice(0, REMINDER_NOTE_CHARS).join("");
  if (hour === undefined) return { at: null, note };
  const two = (digits: string): string => digits.padStart(2, "0");
  const date = named === undefined ? `${two(month!)}-${two(day!)}`
    : new Date(Date.parse(`${today}T00:00:00Z`) + ["今天", "明天", "后天"].indexOf(named) * 86_400_000).toISOString().slice(0, 10);
  const whole = named !== undefined ? date : `${year ?? Number(today.slice(0, 4)) + (date < today.slice(5) ? 1 : 0)}-${date}`;
  return { at: `${whole} ${two(hour)}:${minute ?? (half ? "30" : two(past ?? "0"))}`, note };
}

/**
 * The messages with every reminder mark removed, and what the marks ask for: the reminders they set (`at` is the
 * Owner's local time, "2026-11-27 08:00") and the waiting reminders they cancel, by their number in `waiting`.
 */
export function splitReminders(messages: readonly string[], waiting: readonly { id: string }[] = [], timeZone?: string, now = new Date()):
  { messages: string[]; set: NonNullable<ReminderChange["set"]>; cancel: string[] } {
  const set: NonNullable<ReminderChange["set"]> = [];
  const cancel: string[] = [];
  const today = localStamp(now, timeZone).slice(0, 10);
  const rest = messages.map(message => message
    .replace(CANCEL_MARK, (_mark, number: string) => {
      const id = waiting[Number(number) - 1]?.id;
      if (id !== undefined && !cancel.includes(id)) cancel.push(id);
      return "";
    })
    .replace(OTHER_CANCEL_MARK, "")
    .replace(REMIND_MARK, (_mark, asked: string) => {
      set.push(reminderOf(asked, today));
      return "";
    }).trim());
  return { messages: rest, set, cancel };
}

/**
 * How a Companion changes its mood: [心情:很开心 主人升职了] on a line. 很 (or 非常, 特别) is
 * strength 3, 有点 (有些, 一点) 1, none 2; 平静 is no mood any more. The last mark of a reply counts;
 * every mark is removed, one with a word we do not know changes nothing.
 */
const MOOD_MARK = /[[【［]\s*心情\s*[:：]([^\]】］]{0,300})[\]】］]/g;
const MOOD_WORDS = /^(很|非常|特别|有点儿?|有些|一点)?\s*(开心|兴奋|害羞|平静|担心|难过|委屈|生气)\s*(.*)$/s;
const MOOD_CAUSE_CHARS = 30;

export function splitMood(messages: readonly string[]): { messages: string[]; mood: MoodChange | null } {
  let mood: MoodChange | null = null;
  const rest = messages.map(message => message.replace(MOOD_MARK, (_mark, inside: string) => {
    const named = MOOD_WORDS.exec(inside.trim());
    if (named !== null) {
      const cause = Array.from(oneLine(named[3]!).replace(/^[,，、:：(（]+|[)）。.]+$/g, "")).slice(0, MOOD_CAUSE_CHARS).join("").trim();
      mood = { mood: named[2] as MoodChange["mood"], strength: named[1] === undefined ? 2 : /^(很|非常|特别)$/.test(named[1]) ? 3 : 1,
        cause: cause.length > 0 ? cause : null };
    }
    return "";
  }).trim());
  return { messages: rest, mood };
}

/**
 * The follow-ups a reply dealt with: [问过:1] (also [问过:1,2], full-width marks and digits) names
 * them by their number in `waiting`. Every mark is removed; a number that was not shown names none.
 */
const ASKED_MARK = /[[【［]\s*问过\s*[:：]([0-9０-９,，、\s]*)[\]】］]/g;

export function splitFollowUps(messages: readonly string[], waiting: readonly { id: string }[] = []): { messages: string[]; done: string[] } {
  const done: string[] = [];
  const rest = messages.map(message => message.replace(ASKED_MARK, (_mark, numbers: string) => {
    for (const number of numbers.split(/[,，、\s]+/).filter(Boolean)) {
      const id = waiting[numberOf(number) - 1]?.id;
      if (id !== undefined && !done.includes(id)) done.push(id);
    }
    return "";
  }).trim());
  return { messages: rest, done };
}

/** The tone a voice message without one of its own takes from the mood (none for 害羞, or no mood). */
const MOOD_TONES: Readonly<Partial<Record<MoodWord, Emotion>>> = {
  开心: "happy", 兴奋: "happy", 担心: "fearful", 难过: "sad", 委屈: "sad", 生气: "angry",
};
export const moodTone = (mood: CompanionMood | null | undefined): Emotion | null => (mood ? MOOD_TONES[mood.mood] ?? null : null);

/**
 * How the model that writes a reply says that it read a crisis in the Owner's words, for the ones
 * the word list does not know: [危机:严重] or [危机:担心]. The server takes the mark out and records it
 * (chat/replies.ts). An Owner's own agent is not asked to; a mark of its own is taken out all the same.
 *
 * The Owner must never read one, so it is known in the shapes models give it: other brackets or up to
 * three of them, markdown around it, never closed, or the bare words on a line of their own; and a remark in
 * brackets right behind it ("（主人提到了药）") goes with it.
 */
const CRISIS_WORD = "危[机機](?:等[级級]|程度)?";
const CRISIS_LEVEL = "(?:严重|嚴重|担心|擔心)";
const OPENING = "（(\\[【［「『〔〖《〈<＜{｛", CLOSING = "）)\\]】］」』〕〗》〉>＞}｝";
const CRISIS_MARK = new RegExp(`(?:${[
  `(\`{1,3}|\\*{1,3}|_{1,3})?\\\\?[\\[【［]{1,3}\\s{0,9}${CRISIS_WORD}\\s{0,9}(?=[:：\\-—\\]】］严嚴担擔])[^\\]】］\\n]{0,100}[\\]】］]{1,3}\\1(?:[。.]$)?`,
  `[${OPENING}]{1,3}\\s{0,9}${CRISIS_WORD}\\s{0,9}[:：]\\s{0,9}${CRISIS_LEVEL}(?:[^${OPENING}${CLOSING}\\n]{0,60}[${CLOSING}]{1,3})?`,
  `^[ \\t>*_\`•-]{0,20}(?:[标標][记記][ \\t]{0,9}[:：][ \\t]{0,9})?${CRISIS_WORD}[ \\t]{0,9}[:：][ \\t]{0,9}${CRISIS_LEVEL}[ \\t*_\`。.]{0,20}(?=[（(]|$)`,
].join("|")})(?<remark>[ \\t]{0,9}[（(][^（）()\\n]{0,200}[）)][ \\t]{0,9}$)?`, "gm");

/** "[危机:无]": a model that fills the mark in although there is nothing. */
const NO_CRISIS = new RegExp(`${CRISIS_WORD}[\\s:：\\-—]*(?:[无無否]|[没沒]有?|不是)\\S{0,3}$`);
/** What a mark leaves standing around it: the fence of a code block, the word 标记. */
const MARK_DRESS = /^[ \t]*(?:```|~~~)[\w-]*[ \t]*$|[标標][记記]/gm;

/**
 * The messages with every crisis mark removed, and the most serious level they named (null: none). One with
 * other words in it counts as CONCERN. A message in which nothing but signs is left is empty.
 */
export function splitCrisis(messages: readonly string[]): { messages: string[]; level: CrisisLevel | null } {
  let level: CrisisLevel | null = null;
  const rest = messages.map(message => {
    let marked = false;
    const left = message.replace(CRISIS_MARK, (whole: string, _around: string | undefined, remark = "") => {
      const mark = whole.slice(0, whole.length - remark.length);
      if (/[严嚴]重/.test(mark)) level = "HIGH";
      else if (!NO_CRISIS.test(mark)) level ??= "CONCERN";
      marked = true;
      return "";
    }).trim();
    return marked && !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(left.replace(MARK_DRESS, "")) ? "" : left;
  });
  return { messages: rest, level };
}

/** The PASS marker anywhere in a post or in memory notes means the model passed: neither ever contains it. */
export const PASSED = /[[【［]\s*不说话\s*[\]】］]/;
