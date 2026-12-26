/**
 * Try voice cloning directly, outside the app: clones the voice in a recording, says ten test lines
 * in it (one for each tone, and a few hard ones) and writes them next to the recording as mp3 files,
 * to be listened to. Uses the real key from the environment, so it COSTS MONEY: the provider charges
 * a cloned voice once, the first time it speaks (MiniMax: 1.5 USD when this was written), and the
 * characters said (about 300). Nothing is written to the database.
 *
 *   MINIMAX_API_KEY=... npm run voice:try -- ~/Desktop/me.m4a
 *   MINIMAX_API_KEY=... npm run voice:try -- ~/Desktop/me.m4a --keep     keep the voice at the provider and print its id
 *   MINIMAX_API_KEY=... npm run voice:try -- --voice <id> ~/Desktop/out  say the lines in a voice cloned before, into a folder
 *   MINIMAX_API_KEY=... npm run voice:try -- --forget <id>               delete a voice kept before
 *
 * The recording: mp3, m4a or wav, 10 seconds to 5 minutes of one person talking, no music. Without
 * --keep the cloned voice is deleted at the provider when the lines are said (an account holds only
 * so many voices). This is also the first time the cloning code meets the real service: read what
 * it prints.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { MiniMaxCloner, MiniMaxSpeaker, SAMPLE_TYPES, VoiceCatalog, type Emotion, type SampleType } from "../src/chat/voices.ts";

/** What a Companion's voice message is like: short, each in one tone. The last three are the hard ones. */
const LINES: readonly [name: string, tone: Emotion | null, text: string][] = [
  ["01-happy", "happy", "你终于来啦！我等了你一整天。"],
  ["02-sad", "sad", "没事……我只是有点累了。"],
  ["03-shy", null, "你、你别这样看着我啦……"],
  ["04-angry", "angry", "我说过多少次了，不要再骗我！"],
  ["05-surprised", "surprised", "真的假的？你怎么不早点告诉我！"],
  ["06-calm", "calm", "慢慢说，不着急，我在听。"],
  ["07-laugh", "happy", "(laughs) 你怎么又把钥匙忘在家里了。"],
  ["08-sigh", "sad", "(sighs) 算了，明天再说吧。"],
  ["09-numbers", null, "我们约的是三月十二号下午两点半，在长安街一百零八号，重新确认一下。"],
  ["10-long", "calm", "今天下班路上看到一只小猫蹲在便利店门口，我就站在那儿看了它好久，后来它自己走过来蹭了蹭我的鞋，我突然觉得今天也没有那么糟。"],
];

const args = process.argv.slice(2);
const flag = (name: string): string | true | undefined => {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = args[at + 1];
  return value === undefined || value.startsWith("--") ? true : value;
};
const given = args.filter((word, n) => !word.startsWith("--") && !(n > 0 && ["--voice", "--forget"].includes(args[n - 1]!)));
const usage = "usage: voice:try <recording.m4a|mp3|wav> [--keep]\n       voice:try --voice <id> <folder>\n       voice:try --forget <id>";

const catalog = VoiceCatalog.load();
const key = catalog.apiKey();
if (key === undefined) throw new Error(`${catalog.provider.apiKeyEnv} is not set.`);
const cloner = new MiniMaxCloner(catalog.provider, key);
const speaker = new MiniMaxSpeaker(catalog.provider, key);
const soon = (): AbortSignal => AbortSignal.timeout(120_000);

const forget = flag("--forget");
if (typeof forget === "string") {
  await cloner.forget(forget, soon());
  console.log(`deleted at the provider: ${forget}`);
  process.exit(0);
}

let voice = flag("--voice");
let folder: string;
if (typeof voice === "string") {
  if (given[0] === undefined) throw new Error(usage);
  folder = resolve(given[0]);
} else {
  const recording = given[0];
  const type = Object.entries(SAMPLE_TYPES).find(([, ending]) => recording !== undefined && extname(recording).toLowerCase() === `.${ending}`)?.[0] as SampleType | undefined;
  if (recording === undefined || type === undefined) throw new Error(usage);
  const sample = readFileSync(resolve(recording));
  console.log(`cloning ${recording} (${Math.round(sample.length / 1024)} KB) with ${catalog.provider.model} ...`);
  voice = cloner.newId();
  await cloner.clone(sample, type, voice, soon());
  console.log(`cloned: ${voice}`);
  folder = `${resolve(recording)}.clone`;
}

mkdirSync(folder, { recursive: true });
let characters = 0;
try {
  for (const [name, tone, text] of LINES) {
    const clip = await speaker.speak(text, { id: "try", providerVoice: voice }, tone, soon());
    characters += clip.characters;
    writeFileSync(join(folder, `${name}.mp3`), clip.bytes);
    console.log(`${name}.mp3  ${(clip.durationMs / 1000).toFixed(1)} s  ${text}`);
  }
} finally {
  console.log(`\nwritten to ${folder}\nbilled characters: ${characters}`);
  if (flag("--keep") === true || flag("--voice") !== undefined) {
    console.log(`the voice stays at the provider: ${voice}\n  say more in it:  npm run voice:try -- --voice ${voice} <folder>\n  delete it:       npm run voice:try -- --forget ${voice}`);
  } else {
    const id = voice;
    await cloner.forget(id, soon()).then(async () => {
      console.log("the cloned voice was deleted at the provider");
      // The server deletes again what it is not sure of, and must recognise the answer "there is no such voice" (NO_SUCH_VOICE in voices.ts).
      await cloner.forget(id, soon()).then(() => console.log("deleting it a second time is taken as done, as it should be"),
        (error: unknown) => console.log(`deleting it a second time answers ${String(error)}: put that code into NO_SUCH_VOICE in backend/src/chat/voices.ts`));
    }, (error: unknown) => console.log(`the cloned voice could NOT be deleted (${String(error)}): npm run voice:try -- --forget ${id}`));
  }
}
