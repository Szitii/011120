/**
 * The training file for a fine-tuned twin: a chat export as "what was said so far → what the person
 * answered" examples, for a provider that trains a copy of a model on them.
 *
 * Not used by the server. A twin made by twin.ts asks no model and is what the import builds; this
 * is for trying the other way (a model trained on the person's messages), which measured best for
 * likeness in the published tests and costs money per person: backend/scripts/twin-train-file.ts
 * writes the file, and the newest exchanges are kept out of it, to test what was trained against
 * what the person really said.
 */
import { ImportPolicyError } from "../companion-import/errors.ts";
import type { ChatLog } from "./parse.ts";
import { ANSWER_MS, MIN_TWIN_MESSAGES, turnsOf } from "./twin.ts";
import { clean } from "../companion-import/habits.ts";

/** One example in the chat format providers train on: the conversation up to and with the person's answer. */
export interface TrainingExample { readonly messages: readonly { readonly role: "system" | "user" | "assistant"; readonly content: string }[] }

/** How many turns before the answer an example shows. */
const CONTEXT_TURNS = 6;

/**
 * The same line in every example, and to be sent unchanged when the trained model is used: a model
 * trained with one system text answers worse under another.
 */
export const trainingSystem = (name: string): string => `你是${name}，正在用聊天软件和对方聊天。用你自己平时说话的方式回复。`;

/**
 * Every answer of `speaker` with the turns before it, oldest first; several messages sent in one go
 * are one turn, a line each. `train` is all but the newest `heldOut` examples, which are `test`.
 * An example with something that may not be kept in it (a phone number, a link, a key) is left out.
 */
export function trainingExamples(log: ChatLog, speaker: string, name: string, heldOut = 50): { train: TrainingExample[]; test: TrainingExample[] } {
  if (!log.speakers.some(entry => entry.id === speaker)) throw new ImportPolicyError("CHAT_LOG_SPEAKER_UNKNOWN", "The chat export has no such speaker.");
  const turns = turnsOf(log), system = { role: "system" as const, content: trainingSystem(name) };
  const examples: TrainingExample[] = [];
  turns.forEach((turn, n) => {
    const before = turns[n - 1];
    if (turn.speaker !== speaker || before === undefined || before.speaker === speaker) return;
    if (turn.at > 0 && before.at > 0 && turn.at - before.at > ANSWER_MS) return;
    // The turns of this conversation before the answer: back to a silence longer than an answer waits, a few at most.
    let from = n - 1;
    while (from > 0 && n - from < CONTEXT_TURNS && !(turns[from]!.at > 0 && turns[from - 1]!.at > 0 && turns[from]!.at - turns[from - 1]!.at > ANSWER_MS)) from -= 1;
    const shown = turns.slice(from, n + 1);
    // It starts with what the other side said: a provider wants a user message first.
    const start = shown.findIndex(entry => entry.speaker !== speaker);
    const said = shown.slice(start).map(entry => ({ role: entry.speaker === speaker ? "assistant" as const : "user" as const, content: entry.lines.join("\n") }));
    if (said.every(message => clean(message.content))) examples.push({ messages: [system, ...said] });
  });
  if (examples.length < MIN_TWIN_MESSAGES) {
    throw new ImportPolicyError("CHAT_LOG_TOO_SHORT", `Training needs at least ${MIN_TWIN_MESSAGES} answers of the person.`);
  }
  const kept = Math.max(0, Math.min(heldOut, Math.floor(examples.length / 5)));
  return { train: examples.slice(0, examples.length - kept), test: examples.slice(examples.length - kept) };
}
