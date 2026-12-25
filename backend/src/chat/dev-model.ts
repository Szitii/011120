/** The dev host's model: fixed replies, no provider. */
import { ACTION_TEXT } from "./prompt/marks.ts";
import { answersAction } from "./prompt.ts";
import { localStamp } from "./prompt/clock.ts";
import type { ChatModel } from "./model.ts";

const PREVIEW = 40;
const preview = (text: string): string => {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length <= PREVIEW ? chars.join("") : `${chars.slice(0, PREVIEW).join("")}……`;
};

/**
 * Development only: fixed replies, so the app can be built before a real model is connected.
 * An optional answer to the Owner (group activity NORMAL) uses a crude stand-in for "does this
 * concern me": it answers when the message says its name, 大家 or 你们, and stays quiet otherwise.
 */
export const devChatModel: ChatModel = {
  async reply(turn) {
    const name = turn.companion.displayName;
    if (turn.reach?.kind === "REMINDER") return { messages: [`（开发环境假回复）到时间啦：${turn.reach.note}`] };
    if (turn.reach) return { messages: [`（开发环境假回复）${name}主动来找你了`] };
    if (answersAction(turn)) {
      const action = [...turn.history].reverse().find(message => message.action !== null && message.companionId === null)?.action;
      return { messages: [`（开发环境假回复）${name}知道你${action ? ACTION_TEXT[action] : "来过"}`] };
    }
    if (turn.replyTo === "OWNER") {
      const said = [...turn.history].reverse().find(message => message.companionId === null)?.body ?? "";
      if (turn.optional && ![name, "大家", "你们"].some(word => said.includes(word))) return { pass: true };
      // A message that says 提醒 sets a reminder for the minute after next (so it is at least a minute
      // away), and 取消提醒 cancels the first waiting one: the app's reminder line and the reminder itself can be built.
      const remind = !turn.canRemind ? [] : said.includes("取消提醒") ? ["[取消提醒:1]"]
        : said.includes("提醒") ? [`[提醒:${localStamp(new Date(Date.now() + 120_000), turn.timeZone)} 开发环境的假提醒]`] : [];
      // With a voice chosen, the first message is a voice message, so the app's voice bubble can be built.
      return { messages: [`${turn.companion.settings.voice ? "[语音:开心]" : ""}（开发环境假回复）我是${name}`, `收到：「${preview(said)}」`, ...remind] };
    }
    const last = turn.history.at(-1);
    const speaker = turn.members.find(member => member.companionId === last?.companionId)?.displayName ?? "大家";
    return { messages: [`（开发环境假回复）${name}接着${speaker}的话说一句。`] };
  },
  async diary(job) {
    const said = job.messages.filter(message => message.companionId === null && message.body !== null);
    const actions = job.messages.filter(message => message.action !== null && message.companionId === null).length;
    const last = said.at(-1)?.body;
    return { text: [
      `（开发环境假日记）主人和我说了 ${said.length} 句话`,
      actions > 0 ? `，在小家里陪了我 ${actions} 次` : "",
      job.posts.length > 0 ? `，我在社区写了 ${job.posts.length} 条` : "",
      "。",
      last ? `主人说：「${preview(last)}」` : "",
    ].join("") };
  },
  async post(job) {
    return { text: `（开发环境假动态）我是${job.companion.displayName}，现在是 ${job.localTime}，这是我发的第 ${job.own.length + 1} 条。` };
  },
  async life(job) {
    return { text: `（开发环境假生活）上午我在小家里过了第 ${job.recent.length + 1} 天\n下午读了几页书` };
  },
  async memory(job) {
    const last = job.messages.findLast(message => message.companionId === null)?.body ?? "";
    return { memories: [{ body: `（开发环境假记忆）主人说过：「${preview(last)}」`, replaces: null }] };
  },
};
