/**
 * Makes the training file for a fine-tuned twin from a chat export, on this computer: nothing is
 * sent anywhere and nothing costs money here. Training itself is done at a provider and is paid for.
 *
 *   npm run twin:train -- ~/Desktop/chat.json                  who is in the export
 *   npm run twin:train -- ~/Desktop/chat.json 阿青             write the files for 阿青 (a name or an id from the list)
 *   npm run twin:train -- ~/Desktop/chat.json 阿青 --held-out 80
 *
 * Writes next to the export: <export>.train.jsonl (one example a line, in the chat format providers
 * train on: a system line, then the conversation ending with the person's answer) and
 * <export>.test.jsonl (the newest answers, kept out of the training: what a trained model is to be
 * compared with). When the trained model is used, send the system line of the examples unchanged.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseChatLog } from "../src/chat-log/parse.ts";
import { trainingExamples } from "../src/chat-log/train.ts";

const args = process.argv.slice(2);
const at = args.indexOf("--held-out");
const heldOut = at < 0 ? 50 : Number(args[at + 1]);
const [file, who] = args.filter((_, n) => at < 0 || (n !== at && n !== at + 1));
if (file === undefined || !Number.isInteger(heldOut) || heldOut < 0) throw new Error("usage: twin:train <export file> [<speaker>] [--held-out <n>]");

const log = parseChatLog(readFileSync(resolve(file), "utf8"));
const speaker = log.speakers.find(entry => entry.id === who || entry.name === who);
if (speaker === undefined) {
  console.log(`${log.format}: ${log.messages.length} typed messages`);
  for (const entry of log.speakers) console.log(`  ${entry.name}${entry.self ? " (the exporter)" : ""}  id ${entry.id}  ${entry.messages} messages`);
  if (who !== undefined) throw new Error(`no speaker "${who}" in the export`);
} else {
  const { train, test } = trainingExamples(log, speaker.id, speaker.name, heldOut);
  const lines = (examples: readonly unknown[]): string => examples.map(example => JSON.stringify(example)).join("\n") + "\n";
  writeFileSync(`${resolve(file)}.train.jsonl`, lines(train));
  writeFileSync(`${resolve(file)}.test.jsonl`, lines(test));
  const tokens = Math.round(train.reduce((sum, example) => sum + example.messages.reduce((n, message) => n + message.content.length, 0), 0) / 1000);
  console.log(`${speaker.name}: ${train.length} training examples (about ${tokens}k characters), ${test.length} kept out for testing`);
  console.log(`written: ${resolve(file)}.train.jsonl\n         ${resolve(file)}.test.jsonl`);
}
