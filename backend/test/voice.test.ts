import assert from "node:assert/strict";
import { it } from "node:test";
import { handleOwnerRequest } from "../src/http/routes.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { VOICE_SOUNDS, splitVoice, unvoiced, voiced } from "../src/chat/prompt/marks.ts";
import { agentMessages, replyPrompt } from "../src/chat/prompt.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import { devChatModel } from "../src/chat/dev-model.ts";
import type { ChatModel } from "../src/chat/model.ts";
import type { ReplyTrace } from "../src/chat/trace.ts";
import {
  devCloner, devSpeaker, MiniMaxCloner, MiniMaxSpeaker, MiniMaxTranscriber, SpeechError, VoiceCatalog, Voices, type Clip, type Emotion, type Speaker, type VoiceFile,
  outOfMoney,
} from "../src/chat/voices.ts";
import type { ChatClaim, ChatOutcome, ChatPort } from "../src/chat/port.ts";
import type { AuthenticatedOwnerSession } from "../src/base/session.ts";
import type { MvpHttpRequest } from "../src/base/http.ts";
import type { OwnerApiPort } from "../src/owner/port.ts";
import type { SqlExecutor } from "../src/persistence/postgres/types.ts";

const chatId = "00000000-0000-0000-0000-00000000c001";
const companion = "00000000-0000-0000-0000-0000000002a1";
const messageId = "00000000-0000-0000-0000-00000000d001";

const file: VoiceFile = {
  provider: { kind: "minimax", baseUrl: "https://speech.example/", apiKeyEnv: "SPEECH_KEY", model: "speech-x" },
  sampleText: "你好呀",
  voices: [
    { id: "warm", name: "暖暖", gender: "FEMALE", description: "温暖", providerVoice: "Provider_Warm" },
    { id: "calm-boy", name: "阿静", gender: "MALE", description: "安静", providerVoice: "Provider_Calm" },
  ],
};
const catalog = new VoiceCatalog(file, { SPEECH_KEY: " key " });
const clip = (text: string): Clip => ({ bytes: new TextEncoder().encode(text), mime: "audio/mpeg", durationMs: 1000 * Array.from(text).length, characters: 2 });

/** Says the text back as its bytes and records what it was asked. */
function recordingSpeaker(fail: (text: string) => boolean = () => false) {
  const said: [string, string, Emotion | null][] = [];
  const speaker: Speaker = {
    async speak(text, voice, emotion) {
      said.push([text, voice.id, emotion]);
      if (fail(text)) throw new Error("provider down");
      return clip(text);
    },
  };
  return { speaker, said };
}

const settings = (voice: string | null) => ({ groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, voice, revision: 1 }) as const;
const turn = (voice: string | null): ChatClaim => ({
  chatId, replyId: messageId, claimId: "claim", replyTo: "OWNER", optional: false, direct: true,
  companion: { companionId: companion, displayName: "小光", identity: {}, settings: settings(voice) },
  members: [{ companionId: companion, displayName: "小光" }],
  history: [{ companionId: null, body: "我回来了", action: null, mentions: [], sentAt: "2026-11-24T10:00:00Z" }],
});

/** A port for writing replies: claim hands out one turn, finish records what was stored. */
function replyPort(claim: ChatClaim, left = 60) {
  const finished: [ChatOutcome, string[] | null, (Clip | null)[] | undefined][] = [];
  const used: [string, number][] = [];
  const port = {
    voiceUsed: async (kind: string, amount: number) => { if (left === -2) throw new Error("db down"); used.push([kind, amount]); },
    claim: async () => { const next = claimed ? null : claim; claimed = true; return next; },
    finish: async (_reply: string, _claim: string, outcome: ChatOutcome, bodies: string[] | null, clips?: (Clip | null)[]) => {
      finished.push([outcome, bodies, clips]); return true;
    },
    voiceLeft: async () => { if (left < 0) throw new Error("db down"); return { companion: left, owner: 0 }; },
    memories: async () => ({ items: [] }),
  } as unknown as ChatPort;
  let claimed = false;
  return { port, finished, used };
}

const says = (...messages: string[]): ChatModel => ({ reply: async () => ({ messages }) });

it("loads the voice catalog and refuses a broken one", () => {
  const shipped = VoiceCatalog.load({});
  assert.ok(shipped.voices.length >= 6, "the shipped voices.json is valid");
  assert.equal(shipped.apiKey(), undefined);
  assert.equal(catalog.apiKey(), "key");
  assert.equal(catalog.find("warm")?.name, "暖暖");
  assert.equal(catalog.find(null), undefined);
  assert.equal(catalog.sampleText, "你好呀");
  const broken: [string, unknown][] = [
    ["minimax provider", { ...file, provider: { ...file.provider, kind: "other" } }],
    ["minimax provider", { voices: [] }],
    ["https baseUrl", { ...file, provider: { ...file.provider, baseUrl: "http://x" } }],
    ["apiKeyEnv", { ...file, provider: { ...file.provider, apiKeyEnv: "lower" } }],
    ["needs a model", { ...file, provider: { ...file.provider, model: "" } }],
    ["sampleText", { ...file, sampleText: " " }],
    ["needs voices", { ...file, voices: undefined }],
    ["invalid or repeated", { ...file, voices: [file.voices[0], file.voices[0]] }],
    ["invalid or repeated", { ...file, voices: [{ ...file.voices[0], id: "Big" }] }],
    ["gender", { ...file, voices: [{ ...file.voices[0], gender: "X" }] }],
    ["needs providerVoice", { ...file, voices: [{ ...file.voices[0], providerVoice: "" }] }],
  ];
  for (const [message, value] of broken) assert.throws(() => new VoiceCatalog(value as VoiceFile), new RegExp(message));
});

it("asks MiniMax for speech and reads its answer", async () => {
  const requests: [string, RequestInit][] = [];
  const answer = (status: number, payload: unknown) => (async (url: string, init: RequestInit) => {
    requests.push([url, init]);
    return new Response(JSON.stringify(payload), { status });
  }) as typeof fetch;
  const ok = { data: { audio: "fff3" }, extra_info: { audio_length: 1200, usage_characters: 28 }, base_resp: { status_code: 0 } };
  const speaker = new MiniMaxSpeaker(file.provider, "secret", answer(200, ok));
  const signal = new AbortController().signal;
  assert.deepEqual(await speaker.speak("你好", file.voices[0]!, "happy", signal),
    { bytes: Buffer.from([0xff, 0xf3]), mime: "audio/mpeg", durationMs: 1200, characters: 28 });
  const [url, init] = requests[0]!;
  assert.equal(url, "https://speech.example/v1/t2a_v2");
  assert.equal((init.headers as Record<string, string>).authorization, "Bearer secret");
  const sent = JSON.parse(init.body as string);
  assert.equal(sent.model, "speech-x");
  assert.deepEqual(sent.voice_setting, { voice_id: "Provider_Warm", speed: 1, vol: 1, pitch: 0, emotion: "happy" });
  assert.equal(init.signal, signal);
  await speaker.speak("你好", file.voices[0]!, null, signal);
  assert.equal(JSON.parse(requests[1]![1].body as string).voice_setting.emotion, undefined, "no tone: the provider picks one");
  await speaker.speak(voiced("（轻笑）你又来啦"), file.voices[0]!, "disgusted", signal);
  const tagged = JSON.parse(requests[2]![1].body as string);
  assert.equal(tagged.text, "(chuckle)你又来啦", "sounds go to the provider as its own tags");
  assert.equal(tagged.voice_setting.emotion, "disgusted");

  const noUsage = { ...ok, extra_info: { audio_length: 5 } };
  assert.equal((await new MiniMaxSpeaker(file.provider, "k", answer(200, noUsage)).speak("a", file.voices[0]!, null, signal)).characters, 0);
  // Each failure has a code for the log, without the provider's own words.
  const failures: [number, unknown, RegExp, string][] = [
    [500, {}, /HTTP 500/, "HTTP_500"],
    [200, { base_resp: { status_code: 1008, status_msg: "insufficient balance" } }, /1008 insufficient balance/, "REFUSED_1008"],
    [200, {}, /refused: undefined/, "REFUSED"],
    [200, { base_resp: { status_code: 0 }, data: { audio: "xyz" }, extra_info: { audio_length: 1 } }, /unexpected shape/, "BAD_ANSWER"],
    [200, { base_resp: { status_code: 0 }, data: { audio: "fff" }, extra_info: { audio_length: 1 } }, /unexpected shape/, "BAD_ANSWER"],
    [200, { base_resp: { status_code: 0 }, data: { audio: "ff" }, extra_info: { audio_length: 0 } }, /unexpected shape/, "BAD_ANSWER"],
    [200, { base_resp: { status_code: 0 }, data: {}, extra_info: {} }, /unexpected shape/, "BAD_ANSWER"],
  ];
  for (const [status, payload, message, code] of failures) {
    await assert.rejects(new MiniMaxSpeaker(file.provider, "k", answer(status, payload)).speak("a", file.voices[0]!, null, signal),
      (error: unknown) => error instanceof SpeechError && error.code === code && message.test(error.message));
  }
});

it("clones a voice at MiniMax: uploads the recording, names the voice, and deletes it again", async () => {
  const asked: { url: string; auth: string | null; type: string | null; body: unknown }[] = [];
  const answers: [number, unknown][] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    asked.push({ url: String(url), auth: headers.get("authorization"), type: headers.get("content-type"), body: init?.body });
    const [status, payload] = answers.shift()!;
    return new Response(JSON.stringify(payload), { status });
  }) as typeof fetch;
  const fine = { base_resp: { status_code: 0, status_msg: "success" } };
  const cloner = new MiniMaxCloner(file.provider, "secret", fetchImpl, () => "ownabc123");
  const signal = AbortSignal.timeout(5000);

  answers.push([200, { file: { file_id: 281211669533090, purpose: "voice_clone" }, ...fine }], [200, { input_sensitive: false, ...fine }]);
  assert.equal(cloner.newId(), "ownabc123");
  await cloner.clone(new Uint8Array([1, 2, 3]), "audio/mp4", "ownabc123", signal);
  assert.deepEqual(asked.map(call => [call.url, call.auth]), [["https://speech.example/v1/files/upload", "Bearer secret"], ["https://speech.example/v1/voice_clone", "Bearer secret"]]);
  const form = asked[0]!.body as FormData, recording = form.get("file") as File;
  // The form sets its own content type (with the boundary): none is given for it.
  assert.deepEqual([asked[0]!.type, form.get("purpose"), recording.name, recording.type, [...new Uint8Array(await recording.arrayBuffer())]],
    [null, "voice_clone", "sample.m4a", "audio/mp4", [1, 2, 3]]);
  assert.deepEqual([asked[1]!.type, JSON.parse(asked[1]!.body as string)], ["application/json", { file_id: 281211669533090, voice_id: "ownabc123" }]);

  // The id of the uploaded file as a text is taken too; the voice ids are of our own making.
  answers.push([200, { file: { file_id: "f-1" }, ...fine }], [200, fine]);
  await new MiniMaxCloner(file.provider, "k", fetchImpl).clone(new Uint8Array([1]), "audio/wav", "own1", signal);
  assert.match(new MiniMaxCloner(file.provider, "k", fetchImpl).newId(), /^own[0-9a-f]{24}$/);
  assert.equal((JSON.parse(asked.at(-1)!.body as string) as { file_id: unknown }).file_id, "f-1");

  asked.length = 0;
  answers.push([200, fine]);
  await cloner.forget("ownabc123", signal);
  assert.deepEqual([asked[0]!.url, JSON.parse(asked[0]!.body as string)], ["https://speech.example/v1/delete_voice", { voice_type: "voice_cloning", voice_id: "ownabc123" }]);

  // One that is not there (any more) is deleted; any other refusal is not taken for that.
  answers.push([200, { base_resp: { status_code: 2054, status_msg: "voice id not exist" } }], [200, { base_resp: { status_code: 1004 } }]);
  await cloner.forget("ownabc123", signal);
  await assert.rejects(cloner.forget("ownabc123", signal), { code: "REFUSED_1004" });

  // What can go wrong, each with a code that is safe to log.
  const failing: [[number, unknown][], string][] = [
    [[[500, {}]], "HTTP_500"],
    [[[200, { base_resp: { status_code: 2038, status_msg: "no cloning permission" } }]], "REFUSED_2038"],
    [[[200, {}]], "REFUSED"],
    [[[200, null]], "REFUSED"],
    [[[200, { file: {}, ...fine }]], "BAD_ANSWER"],
    [[[200, { file: { file_id: "" }, ...fine }]], "BAD_ANSWER"],
    [[[200, { file: { file_id: 1 }, ...fine }], [200, { base_resp: { status_code: 1043 } }]], "REFUSED_1043"],
  ];
  for (const [replies, code] of failing) {
    answers.length = 0;
    answers.push(...replies);
    await assert.rejects(cloner.clone(new Uint8Array([1]), "audio/mpeg", "own1", signal), (error: unknown) => error instanceof SpeechError && error.code === code, code);
  }
  answers.push([401, {}]);
  await assert.rejects(cloner.forget("x", signal), (error: unknown) => error instanceof SpeechError && error.code === "HTTP_401");
});

it("clones through whatever is configured: a provider, the dev stand-in, or nothing", async () => {
  const signal = AbortSignal.timeout(5000);
  const made: string[] = [];
  const voices = new Voices(catalog, devSpeaker, undefined, {
    newId: () => "provider-voice",
    async clone(sample, type, voice) { made.push(`${type}:${sample.length}:${voice}`); },
    async forget(voice) { made.push(`forget:${voice}`); },
  });
  assert.equal(voices.cloning, true);
  await voices.clone(new Uint8Array(4), "audio/wav", voices.newVoiceId(), signal);
  await voices.forget("provider-voice", signal);
  assert.deepEqual(made, ["audio/wav:4:provider-voice", "forget:provider-voice"]);
  // A cloned voice is said like one of the catalog: by the provider's id of it.
  assert.equal((await voices.speak("你好", { id: "own-1", providerVoice: "provider-voice" }, null, signal)).mime, "audio/wav");

  assert.match(devCloner.newId(), /^dev[0-9a-f]{12}$/);
  await devCloner.clone(new Uint8Array(1), "audio/mp4", "dev1", signal);
  await devCloner.forget("dev1", signal);
  assert.equal(Voices.fromEnvironment("stage1-mobile-dev", {}).cloning, true);
  assert.equal(Voices.fromEnvironment("supabase-auth", { MINIMAX_API_KEY: "k" }).cloning, true);

  // Cloning needs something to say the voice with, too.
  assert.equal(new Voices(catalog, undefined, undefined, devCloner).cloning, false);
  const none = Voices.fromEnvironment("supabase-auth", {});
  assert.equal(none.cloning, false);
  await assert.rejects(none.clone(new Uint8Array(1), "audio/wav", "x", signal), /no voice cloning/);
  assert.throws(() => none.newVoiceId(), /no voice cloning/);
  await assert.rejects(none.forget("x", signal), /no voice cloning/);
});

it("speaks silence on the dev host and nothing on a host without a key", async () => {
  const silence = await devSpeaker.speak("你好", file.voices[0]!, null, new AbortController().signal);
  assert.equal(silence.mime, "audio/wav");
  assert.equal(silence.durationMs, 900);
  assert.equal(Buffer.from(silence.bytes).toString("latin1", 0, 4), "RIFF");
  assert.equal(silence.bytes.length, 44 + 7200);
  assert.equal((await devSpeaker.speak("长".repeat(100), file.voices[0]!, null, new AbortController().signal)).durationMs, 8000);

  const env = { VOICES_FILE: undefined };
  assert.equal(Voices.fromEnvironment("supabase-auth", env).available, false);
  assert.equal(Voices.fromEnvironment("supabase-auth", env).pick("warm-girl"), undefined);
  assert.equal(Voices.fromEnvironment("stage1-mobile-dev", env).pick("warm-girl")?.id, "warm-girl");
  assert.equal(Voices.fromEnvironment("supabase-auth", { MINIMAX_API_KEY: "k" }).available, true);
  await assert.rejects(new Voices(catalog).speak("a", file.voices[0]!, null, new AbortController().signal), /no speech provider/);
});

it("makes each sample once and tries again after a failure", async () => {
  let calls = 0;
  const voices = new Voices(catalog, { speak: async text => { calls += 1; if (calls === 1) throw new Error("down"); return clip(text); } });
  await assert.rejects(voices.sample(file.voices[0]!), /down/);
  const [a, b] = await Promise.all([voices.sample(file.voices[0]!), voices.sample(file.voices[0]!)]);
  assert.equal(a, b);
  assert.equal(calls, 2);
  assert.equal(new TextDecoder().decode(a.bytes), "你好呀");
});

it("reads voice marks and tells the model about them only when the Companion has a voice", () => {
  assert.deepEqual(splitVoice("[语音]你好"), { text: "你好", voice: null });
  assert.deepEqual(splitVoice("[语音:开心] 你回来啦"), { text: "你回来啦", voice: "happy" });
  assert.deepEqual(splitVoice("[语音：难过]唉"), { text: "唉", voice: "sad" });
  assert.deepEqual(splitVoice("[语音:跳舞]嗯"), { text: "嗯", voice: null }, "an unknown tone is no tone");
  for (const wide of ["【语音】你好", "［语音］你好", "【 语音 】你好"]) assert.deepEqual(splitVoice(wide), { text: "你好", voice: null }, "in the brackets a model writes now and then");
  assert.deepEqual(splitVoice("【语音：开心】你好"), { text: "你好", voice: "happy" });
  assert.deepEqual(splitVoice("嗯［语音:开心］抱抱[语音]"), { text: "嗯抱抱", voice: false }, "one inside a line marks nothing, and is not shown");
  assert.deepEqual(splitVoice("【语音版】在这"), { text: "【语音版】在这", voice: false });
  assert.deepEqual(splitVoice("[语音:厌恶]咦"), { text: "咦", voice: "disgusted" });
  assert.match(replyPrompt(turn("warm")).system, /\[语音:开心\]/);
  assert.doesNotMatch(replyPrompt(turn(null)).system, /语音/);
  assert.match(agentMessages(turn("warm"))[0]!.content, /\[语音\]/);
});

it("turns sound marks into the provider's tags and keeps them out of what the Owner reads", () => {
  assert.equal(voiced("（笑）好呀(叹气)行吧（ 嗯… ）真的(嗯...)"), "(laughs)好呀(sighs)行吧(emm)真的(emm)");
  assert.equal(unvoiced("（笑）好呀(叹气)行吧（ 嗯… ）真的"), "好呀行吧真的");
  assert.equal(unvoiced("ok (laughs) fine （开发环境）"), "ok fine （开发环境）", "a tag in English is a sound too; other words stay");
  assert.equal(voiced("我（小光）在 (Laughs)"), "我（小光）在 (laughs)");
  assert.equal(unvoiced("（叹气）（呼气）"), "");
  for (const [word, tag] of Object.entries(VOICE_SOUNDS)) assert.equal(voiced(`（${word}）`), `(${tag})`);
});

it("says the sounds of a voice message and shows it without them", async () => {
  const { speaker, said } = recordingSpeaker(t => t.includes("坏"));
  const run = async (...lines: string[]) => {
    const { port, finished } = replyPort(turn("warm"));
    await new ChatReplies(says(...lines), undefined, new Voices(catalog, speaker)).drain(chatId, port);
    return finished[0]!;
  };
  assert.deepEqual(await run("[语音]（轻笑）你又来啦", "（笑）这是文字", "[语音]（叹气）"),
    ["SENT", ["你又来啦", "（笑）这是文字"], [clip("(chuckle)你又来啦"), null]], "marks only in voice messages; only marks is nothing");
  assert.deepEqual(said.at(-1), ["(chuckle)你又来啦", "warm", null]);
  assert.deepEqual(await run("[语音]（叹气）坏了"), ["SENT", ["坏了"], undefined], "a clip that failed: clean text");
  assert.deepEqual(await run("[语音]（笑）手机 13800138000"), ["SENT", ["手机 13800138000"], undefined], "a phone number is not given to the speech provider: text, as it was said");
  const thirteen = Array.from({ length: 13 }, (_, idx) => `[语音]（笑）第${idx + 1}条`);
  const [, bodies] = await run(...thirteen);
  assert.deepEqual(bodies!.slice(-2), ["第11条", "第12条\n第13条"], "joined messages are read without marks");
});

it("says the marked messages in the Companion's voice and keeps the rest as text", async () => {
  const { speaker, said } = recordingSpeaker();
  const traces: ReplyTrace[] = [];
  const replies = new ChatReplies(says("[语音:开心]你回来啦", "今天做了什么？", "[语音]抱抱"), undefined, new Voices(catalog, speaker),
    undefined, trace => { if (trace.event === "chat_reply") traces.push(trace); });
  const { port, finished, used } = replyPort(turn("warm"));
  assert.equal(await replies.drain(chatId, port), 1);
  const [{ modelMs, speechMs, ...traced }] = traces as [ReplyTrace];
  assert.deepEqual(traced, { event: "chat_reply", chatId, replyId: messageId, companionId: companion, replyTo: "OWNER", channel: "PLATFORM",
    outcome: "SENT", voice: ["SPOKEN", "NO_MARK", "SPOKEN"], stored: true, web: "OFF" }, "one line per turn, without what was said");
  assert.ok(modelMs >= 0 && speechMs >= 0);
  assert.deepEqual(said, [["你回来啦", "warm", "happy"], ["抱抱", "warm", null]]);
  assert.deepEqual(used, [["SPEAK", 2], ["SPEAK", 2]], "each clip is booked with the characters billed");
  assert.deepEqual(finished, [["SENT", ["你回来啦", "今天做了什么？", "抱抱"], [clip("你回来啦"), null, clip("抱抱")]]]);

  // A voice message without a tone of its own takes the Companion's mood; one with a tone keeps it.
  const moody = recordingSpeaker();
  const sad: ChatClaim = { ...turn("warm"), canFeel: true, mood: { mood: "委屈", strength: 1, cause: null, since: "2026-11-24T09:00:00Z" } };
  await new ChatReplies(says("[语音]哼", "[语音:开心]好吧"), undefined, new Voices(catalog, moody.speaker)).drain(chatId, replyPort(sad).port);
  assert.deepEqual(moody.said, [["哼", "warm", "sad"], ["好吧", "warm", "happy"]]);
  assert.equal(replies.voices?.available, true);
});

it("falls back to text when a voice message cannot be made", async () => {
  const run = async (model: ChatModel, claim: ChatClaim, speaker: Speaker | undefined, left = 60, timeoutMs?: number) => {
    const { port, finished } = replyPort(claim, left);
    const voices = speaker === undefined ? undefined : new Voices(catalog, speaker);
    await new ChatReplies(model, undefined, voices, timeoutMs, trace => { if (trace.event === "chat_reply") why = trace.voice; }).drain(chatId, port);
    return finished[0]!;
  };
  // Why each message of the last reply was or was not a voice message, as the trace says it.
  let why: ReplyTrace["voice"] = [];
  const text = (...bodies: string[]) => ["SENT", bodies, undefined];
  const { speaker, said } = recordingSpeaker(t => t === "坏");
  assert.deepEqual(await run(says("[语音]好", "[语音]坏"), turn("warm"), speaker), ["SENT", ["好", "坏"], [clip("好"), null]],
    "a failed clip is text");
  assert.deepEqual(why, ["SPOKEN", "SPEECH_FAILED"]);
  assert.deepEqual(await run(says("[语音]坏"), turn("warm"), speaker), text("坏"), "all failed: plain text");
  assert.deepEqual(await run(says("[语音]一", "[语音]二"), turn("warm"), speaker, 1), ["SENT", ["一", "二"], [clip("一"), null]],
    "only as many as today's voice messages left");
  assert.deepEqual(why, ["SPOKEN", "OVER_LIMIT"]);
  assert.deepEqual(await run(says("[语音]一"), turn("warm"), speaker, -1), text("一"), "the count could not be read");
  assert.deepEqual(why, ["LIMIT_UNKNOWN"]);
  const capped = replyPort(turn("warm"));
  (capped.port as unknown as { voiceLeft: () => Promise<unknown> }).voiceLeft = async () => ({ companion: 0, owner: 4, capped: "SPEAK" });
  said.length = 0;
  await new ChatReplies(says("[语音]好"), undefined, new Voices(catalog, speaker), undefined, trace => { if (trace.event === "chat_reply") why = trace.voice; }).drain(chatId, capped.port);
  assert.deepEqual([capped.finished[0], why, said.length], [text("好"), ["PLATFORM_LIMIT"], 0], "no room under the platform's cap: it types, and the provider is not asked");
  const unbooked = replyPort(turn("warm"), -2);
  (unbooked.port as unknown as { voiceLeft: () => Promise<unknown> }).voiceLeft = async () => ({ companion: 5, owner: 0 });
  await new ChatReplies(says("[语音]好"), undefined, new Voices(catalog, speaker)).drain(chatId, unbooked.port);
  assert.deepEqual(unbooked.finished[0], ["SENT", ["好"], [clip("好")]], "a booking that fails does not cost the message");
  assert.deepEqual(await run(says(`[语音]${"长".repeat(121)}`), turn("warm"), speaker), text("长".repeat(121)), "too long to say");
  assert.deepEqual(why, ["TOO_LONG"]);
  assert.deepEqual(await run(says("[语音]一", "二", "[语音]三", "[语音]四"), turn("warm"), speaker),
    ["SENT", ["一", "二", "三", "四"], [clip("一"), null, clip("三"), clip("四")]], "up to 12 natural bubbles keep their clips");
  assert.deepEqual(why, ["SPOKEN", "NO_MARK", "SPOKEN", "SPOKEN"]);
  const thirteen = Array.from({ length: 13 }, (_, idx) => (idx === 1 ? "二" : `[语音]第${idx + 1}条`));
  assert.deepEqual(await run(says(...thirteen), turn("warm"), speaker),
    ["SENT", [...thirteen.slice(0, 11).map((line, idx) => (idx === 1 ? line : line.slice(4))), "第12条\n第13条"],
      [...thirteen.slice(0, 11).map((line, idx) => (idx === 1 ? null : clip(line.slice(4)))), null]],
    "joined messages beyond 12 are text");
  assert.deepEqual(why, ["SPOKEN", "NO_MARK", ...Array(9).fill("SPOKEN"), "MERGED"]);
  assert.deepEqual(await run(says("[语音:开心]你好"), turn(null), speaker), text("你好"), "no voice chosen: the mark is dropped");
  assert.deepEqual(why, ["NO_VOICE"]);
  assert.deepEqual(await run(says("[语音]", "嗯"), turn("warm"), speaker), text("嗯"), "a mark alone is nothing");
  assert.deepEqual(await run(says("[语音]手机 13800138000", "[语音]记一下"), turn("warm"), speaker),
    ["SENT", ["手机 13800138000", "记一下"], [null, clip("记一下")]], "a message with a phone number in it is text");
  assert.deepEqual(why, ["REDACTED", "SPOKEN"]);
  const hanging: Speaker = { speak: (_t, _v, _e, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))) };
  assert.deepEqual(await run(says("[语音]嗯"), turn("warm"), hanging, 60, 5), text("嗯"), "too slow: text");
  assert.deepEqual(why, ["SPEECH_TIMEOUT"]);
  const refusing: Speaker = { speak: async () => { throw new SpeechError("REFUSED_1008", "insufficient balance"); } };
  assert.deepEqual(await run(says("[语音]嗯"), turn("warm"), refusing), text("嗯"));
  assert.deepEqual(why, ["SPEECH_FAILED_REFUSED_1008"], "the provider's status, not its words");
  const unpaid: string[] = [], broke = replyPort(turn("warm"));
  (broke.port as unknown as { providerUnpaid: (provider: string) => Promise<void> }).providerUnpaid = async provider => { unpaid.push(provider); throw new Error("db down"); };
  await new ChatReplies(says("[语音]好"), undefined, new Voices(catalog, refusing)).drain(chatId, broke.port);
  assert.deepEqual([unpaid, broke.finished[0]], [["minimax"], text("好")], "the operators are told that the account is empty, and the reply goes out as text");
  assert.equal(said.filter(([t]) => t === "二").length, 0);

  let seen: ChatClaim | undefined;
  const watcher: ChatModel = { reply: async claim => { seen = claim; return { messages: ["[语音]嗯"] }; } };
  assert.deepEqual(await run(watcher, turn("warm"), undefined), text("嗯"), "no voices on this server");
  assert.deepEqual(why, ["VOICE_UNAVAILABLE"]);
  assert.equal(seen?.companion.settings.voice, null, "the model is not told to speak when it cannot");
  assert.deepEqual(await run(watcher, turn("gone"), speaker), text("嗯"), "a voice no longer in the catalog");
  assert.equal(seen?.companion.settings.voice, null);
  assert.deepEqual(await run(devChatModel, turn("warm"), devSpeaker), ["SENT", ["（开发环境假回复）我是小光", "收到：「我回来了」"],
    [await devSpeaker.speak("（开发环境假回复）我是小光", file.voices[0]!, null, new AbortController().signal), null]]);

  // A reply that was not saved, or not written at all, leaves its line too.
  const traces: ReplyTrace[] = [];
  const lost = async (finish: () => Promise<boolean>, model?: ChatModel) => {
    const { port } = replyPort(turn("warm"));
    (port as unknown as { finish: () => Promise<boolean> }).finish = finish;
    await new ChatReplies(model, undefined, new Voices(catalog, speaker), undefined, trace => { if (trace.event === "chat_reply") traces.push(trace); }).drain(chatId, port).catch(() => undefined);
    const { outcome, voice, stored } = traces.at(-1)!;
    return [outcome, voice, stored];
  };
  assert.deepEqual(await lost(async () => false, says("[语音]好")), ["SENT", ["SPOKEN"], false], "spoken, but the turn had moved on");
  assert.deepEqual(await lost(async () => { throw new Error("db down"); }, says("[语音]好")), ["SENT", ["SPOKEN"], false], "spoken, but not saved");
  assert.deepEqual(await lost(async () => true), ["UNAVAILABLE", [], true], "no model: nothing to say");
  assert.equal(traces.length, 3);
});

const session = (port: ChatPort): AuthenticatedOwnerSession =>
  ({ ownerId: "00000000-0000-0000-0000-0000000001a1", owner: {} as OwnerApiPort, chat: port });
const get = (path: string, headers: Record<string, string> = {}, method = "GET", body?: unknown): MvpHttpRequest =>
  ({ method, url: `/v0/${path}`, headers: { "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body }) });

it("lists voices, plays samples and serves voice messages with ranges", async () => {
  const saved: unknown[] = [], booked: unknown[][] = [];
  const port = {
    audio: async (chat: string, message: string) => {
      if (message !== messageId || chat !== chatId) throw new Error("not this one");
      return { mime: "audio/mpeg", bytes: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) };
    },
    settings: async () => ({ voice: "warm" }),
    saveSettings: async (_id: string, value: unknown) => { saved.push(value); return value; },
    voiceUsed: async (...args: unknown[]) => { booked.push(args); },
    voiceLeft: async () => ({ companion: 0, owner: 0, ...(capped ? { capped: "SPEAK" } : {}) }),
    ownVoices: async () => ({ items: [], limit: 2, cloning: false }),
  } as unknown as ChatPort;
  let capped = false;
  let failSample = false;
  const voices = new Voices(catalog, { speak: async text => { if (failSample) throw new Error("down"); return clip(text); } });
  const replies = new ChatReplies(undefined, undefined, voices);
  const call = (req: MvpHttpRequest, using = replies) => handleOwnerRequest(req, session(port), "trace", using);

  assert.deepEqual((await call(get("voices")))!.body, { available: true, input: false, items: [
    { id: "warm", name: "暖暖", gender: "FEMALE", description: "温暖" }, { id: "calm-boy", name: "阿静", gender: "MALE", description: "安静" },
  ], own: [], cloning: { available: false, limit: 2 } });
  assert.deepEqual((await call(get("voices"), new ChatReplies()))!.body, { available: false, input: false, items: [], own: [], cloning: { available: false, limit: 0 } });
  const sample = (await call(get("voices/warm/sample")))!;
  assert.equal(sample.status, 200);
  assert.equal(sample.headers["content-type"], "audio/mpeg");
  assert.equal(new TextDecoder().decode(sample.body as Uint8Array), "你好呀");
  await call(get("voices/warm/sample"));
  assert.deepEqual(booked, [["SPEAK", 2, true]], "a sample made is paid for and booked once, as a sample; a kept one is free");
  await assert.rejects(call(get("voices/ghost/sample")), { code: "RESOURCE_NOT_FOUND" });
  await assert.rejects(call(get("voices/warm/sample"), new ChatReplies(undefined, undefined, new Voices(catalog))), { code: "RESOURCE_NOT_FOUND" });
  await assert.rejects(call(get("voices", {}, "PUT")), { code: "RESOURCE_NOT_FOUND" });
  await assert.rejects(call(get("voices/warm")), { code: "RESOURCE_NOT_FOUND" });
  capped = true;
  assert.equal((await call(get("voices/warm/sample")))!.status, 200, "a kept sample costs nothing");
  await assert.rejects(call(get("voices/calm-boy/sample")), { code: "DATABASE_UNAVAILABLE" }, "none is made once the platform's cap is reached");
  assert.equal(booked.length, 1);
  capped = false;
  failSample = true;
  await assert.rejects(call(get("voices/calm-boy/sample")), { code: "DATABASE_UNAVAILABLE" });

  const path = `chats/${chatId}/messages/${messageId}/audio`;
  const whole = (await call(get(path)))!;
  assert.deepEqual([whole.status, whole.headers["content-length"], whole.headers["accept-ranges"]], [200, "10", "bytes"]);
  const ranges: [string, number, string | undefined, number[]][] = [
    ["bytes=2-4", 206, "bytes 2-4/10", [2, 3, 4]],
    ["bytes=8-", 206, "bytes 8-9/10", [8, 9]],
    ["bytes=-3", 206, "bytes 7-9/10", [7, 8, 9]],
    ["bytes=5-99", 206, "bytes 5-9/10", [5, 6, 7, 8, 9]],
    ["bytes=-", 200, undefined, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
    ["items=1-2", 200, undefined, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
    ["bytes=12-", 416, "bytes */10", []],
    ["bytes=4-2", 416, "bytes */10", []],
  ];
  for (const [range, status, contentRange, bytes] of ranges) {
    const answer = (await call(get(path, { Range: range })))!;
    assert.equal(answer.status, status, range);
    assert.equal(answer.headers["content-range"], contentRange, range);
    assert.deepEqual([...(answer.body as Uint8Array)], bytes, range);
  }
  await assert.rejects(call(get(`chats/${chatId}/messages/not-an-id/audio`)), { code: "INVALID_REQUEST" });
  await assert.rejects(call(get(path, {}, "POST")), { code: "RESOURCE_NOT_FOUND" });

  const put = { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, revision: 3 };
  const settingsPath = `companions/${companion}/chat-settings`;
  await call(get(settingsPath, {}, "PUT", { ...put, voice: "calm-boy" }));
  await call(get(settingsPath, {}, "PUT", { ...put, voice: null }));
  await call(get(settingsPath, {}, "PUT", put));
  assert.deepEqual(saved, [{ ...put, voice: "calm-boy" }, { ...put, voice: null }, { ...put, voice: "warm" }]);
  await assert.rejects(call(get(settingsPath, {}, "PUT", { ...put, voice: "ghost" })), { code: "INVALID_REQUEST" });
  await assert.rejects(call(get(settingsPath, {}, "PUT", { ...put, voice: "warm" }), new ChatReplies()), { code: "INVALID_REQUEST" });
});

it("gives an Owner voices of their own: cloned from a recording, listed, heard, spoken, deleted", async () => {
  const mine = "own-0123456789ab", theirs = "own-ffffffffffff", elsewhere = "own-aaaaaaaaaaaa";
  const calls: unknown[][] = [], booked: unknown[][] = [], saved: unknown[] = [];
  const state = { cloning: true, limit: 2, items: [] as { id: string; name: string; createdAt: string }[], finish: true, capped: false };
  const port = {
    ownVoices: async () => ({ items: state.items, limit: state.limit, cloning: state.cloning }),
    voiceCloneBegin: async (...args: unknown[]) => { calls.push(["begin", ...args]); return { id: mine }; },
    voiceCloneFinish: async (id: string, provider: string, providerVoice: string) => {
      calls.push(["finish", id, provider, providerVoice]);
      if (!state.finish) throw new Error("db down");
      return { id, name: "我的声音", createdAt: "2026-12-14T00:00:00Z" };
    },
    voiceCloneFail: async (...args: unknown[]) => { calls.push(["fail", ...args]); },
    ownVoice: async (id: string) => (id === mine ? { provider: "minimax", providerVoice: "pv-1" } : id === elsewhere ? { provider: "other", providerVoice: "pv-2" } : null),
    ownVoiceRemove: async (id: string) => {
      calls.push(["remove", id]);
      if (id === theirs) throw Object.assign(new Error("voice not found"), { code: "NOT_FOUND" });
      return { provider: id === elsewhere ? "other" : "minimax", providerVoice: "pv-1" };
    },
    ownVoiceForgotten: async (...args: unknown[]) => { calls.push(["forgotten", ...args]); },
    voiceLeft: async () => ({ companion: 5, owner: 5, ...(state.capped ? { capped: "SPEAK" } : {}) }),
    voiceUsed: async (...args: unknown[]) => { booked.push(args); },
    settings: async () => ({ voice: "warm" }),
    saveSettings: async (_id: string, value: unknown) => { saved.push(value); return value; },
  } as unknown as ChatPort;
  const provider = { fail: false };
  const said: [string, string][] = [];
  const speaker: Speaker = { speak: async (text, voice) => { said.push([text, voice.providerVoice]); return clip(text); } };
  const cloner = {
    newId: () => "pv-1",
    clone: async (bytes: Uint8Array, type: string, voice: string) => { calls.push(["clone", bytes.length, type, voice]); if (provider.fail) throw new SpeechError("REFUSED_2038", "no"); },
    forget: async (voice: string) => { calls.push(["forget", voice]); if (provider.fail) throw new Error("down"); },
  };
  const replies = new ChatReplies(undefined, undefined, new Voices(catalog, speaker, undefined, cloner));
  const call = (req: MvpHttpRequest, using = replies) => handleOwnerRequest(req, session(port), "trace", using);
  const recording = { name: " 我的声音 ", audio: Buffer.from([1, 2, 3, 4]).toString("base64"), mime: "audio/mp4", durationMs: 30_000, consent: true };
  const logged: string[] = [], log = console.error;

  // The list says whether a voice can be made now: the operators' switch, and a provider that clones.
  assert.deepEqual(((await call(get("voices")))!.body as { own: unknown; cloning: unknown }), { ...(await call(get("voices")))!.body as object, own: [], cloning: { available: true, limit: 2 } });
  assert.deepEqual((((await call(get("voices"), new ChatReplies(undefined, undefined, new Voices(catalog, speaker))))!.body) as { cloning: unknown }).cloning, { available: false, limit: 2 });
  const features = async (using = replies) => ((await handleOwnerRequest(get("features"), session({ ...port, features: async () => ({ voiceClone: true }) } as unknown as ChatPort), "trace", using))!.body as { voiceClone: boolean }).voiceClone;
  assert.deepEqual([await features(), await features(new ChatReplies())], [true, false]);

  // Made: the place is taken, the provider clones, the database keeps which voice it is. The recording goes nowhere else.
  const made = (await call(get("voices", {}, "POST", recording)))!;
  assert.deepEqual([made.status, made.body], [201, { id: mine, name: "我的声音", createdAt: "2026-12-14T00:00:00Z" }]);
  assert.deepEqual(calls, [["begin", "我的声音", true, "minimax", "pv-1"], ["clone", 4, "audio/mp4", "pv-1"], ["finish", mine, "minimax", "pv-1"]]);

  // What is refused before anything is asked of the database or the provider.
  calls.length = 0;
  for (const bad of [{ ...recording, consent: false }, { ...recording, consent: undefined }, { ...recording, name: "  " }, { ...recording, name: "名".repeat(21) },
    { ...recording, name: "a\nb" }, { ...recording, mime: "audio/ogg" }, { ...recording, durationMs: 9_999 }, { ...recording, durationMs: 300_001 },
    { ...recording, durationMs: 30.5 }, { ...recording, audio: "" }, { ...recording, audio: "not base64!" }, { ...recording, audio: 7 },
    { ...recording, audio: Buffer.alloc(700 * 1024 + 1).toString("base64") }, { ...recording, extra: 1 }]) {
    await assert.rejects(call(get("voices", {}, "POST", bad)), { code: "INVALID_REQUEST" }, JSON.stringify(bad).slice(0, 80));
  }
  assert.deepEqual(calls, []);

  // Switched off, no provider that clones, or as many voices as allowed: nothing is made.
  state.cloning = false;
  assert.deepEqual([(await call(get("voices", {}, "POST", recording)))!.status, (await call(get("voices", {}, "POST", recording)))!.body], [503, { code: "VOICE_CLONE_UNAVAILABLE" }]);
  state.cloning = true;
  assert.deepEqual((await call(get("voices", {}, "POST", recording), new ChatReplies(undefined, undefined, new Voices(catalog, speaker))))!.body, { code: "VOICE_CLONE_UNAVAILABLE" });
  assert.deepEqual((await call(get("voices", {}, "POST", recording), new ChatReplies()))!.body, { code: "VOICE_CLONE_UNAVAILABLE" });
  state.items = [{ id: mine, name: "a", createdAt: "x" }, { id: elsewhere, name: "b", createdAt: "y" }];
  const full = (await call(get("voices", {}, "POST", recording)))!;
  assert.deepEqual([full.status, full.body], [409, { code: "OWN_VOICE_LIMIT" }]);
  state.items = [];
  // Nor while the platform's daily cap is reached: the first words of a new voice are what it costs.
  state.capped = true;
  assert.deepEqual((await call(get("voices", {}, "POST", recording)))!.body, { code: "VOICE_CLONE_UNAVAILABLE" });
  state.capped = false;
  assert.deepEqual(calls, []);

  // The provider will not: the place is given back, and the log says why without the provider's words. One that gave no
  // answer may have made it: said so, and it is deleted there later.
  provider.fail = true;
  console.error = (line: string) => { logged.push(line); };
  try {
    const failed = (await call(get("voices", {}, "POST", recording)))!;
    assert.deepEqual([failed.status, failed.body], [503, { code: "VOICE_CLONE_FAILED" }]);
    cloner.clone = async () => { throw new Error("socket hang up"); };
    assert.equal((await call(get("voices", {}, "POST", recording)))!.status, 503);
  } finally {
    console.error = log;
  }
  assert.deepEqual(calls, [["begin", "我的声音", true, "minimax", "pv-1"], ["clone", 4, "audio/mp4", "pv-1"], ["fail", mine, false],
    ["begin", "我的声音", true, "minimax", "pv-1"], ["fail", mine, true]]);
  assert.deepEqual(logged.map(line => JSON.parse(line) as unknown), [{ event: "voice_clone", outcome: "FAILED", reason: "REFUSED_2038" }, { event: "voice_clone", outcome: "FAILED", reason: "ERROR" }]);

  // Made at the provider but not kept here: it is taken back there, since nobody could use or delete it.
  provider.fail = false;
  cloner.clone = async () => undefined;
  state.finish = false;
  calls.length = 0;
  await assert.rejects(call(get("voices", {}, "POST", recording)), /db down/);
  const kept = [["begin", "我的声音", true, "minimax", "pv-1"], ["finish", mine, "minimax", "pv-1"], ["forget", "pv-1"]];
  assert.deepEqual(calls, [...kept, ["fail", mine, false]]);
  calls.length = 0;
  provider.fail = true;
  await assert.rejects(call(get("voices", {}, "POST", recording)), /db down/);
  assert.deepEqual(calls, [...kept, ["fail", mine, true]], "or later, when it cannot be told now");
  provider.fail = false;
  state.finish = true;

  // Heard like a voice of the catalog, in the provider's voice; somebody else's, or one of another provider, is not there.
  const heard = (await call(get(`voices/${mine}/sample`)))!;
  assert.deepEqual([heard.status, said.at(-1), booked], [200, ["你好呀", "pv-1"], [["SPEAK", 2, true]]]);
  await assert.rejects(call(get(`voices/${theirs}/sample`)), { code: "RESOURCE_NOT_FOUND" });
  await assert.rejects(call(get(`voices/${elsewhere}/sample`)), { code: "RESOURCE_NOT_FOUND" });

  // Picked for a Companion like any voice.
  const put = { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, revision: 3 };
  await call(get(`companions/${companion}/chat-settings`, {}, "PUT", { ...put, voice: mine }));
  assert.deepEqual(saved, [{ ...put, voice: mine }]);
  await assert.rejects(call(get(`companions/${companion}/chat-settings`, {}, "PUT", { ...put, voice: "own-xyz" })), { code: "INVALID_REQUEST" });

  // Spoken by the Companion: the Owner's voice by the provider's id; one that is gone, somebody else's, or unreadable is text.
  const speaks = async (voice: string, using: ChatPort["ownVoice"] = port.ownVoice) => {
    const { port: turnPort, finished } = replyPort(turn(voice));
    (turnPort as unknown as { ownVoice: ChatPort["ownVoice"] }).ownVoice = using;
    said.length = 0;
    await new ChatReplies(says("[语音]在呢"), undefined, new Voices(catalog, speaker)).drain(chatId, turnPort);
    return [said.map(([, providerVoice]) => providerVoice), finished[0]![2]?.[0] === null || finished[0]![2] === undefined ? "text" : "voice"];
  };
  assert.deepEqual(await speaks(mine), [["pv-1"], "voice"]);
  assert.deepEqual(await speaks(theirs), [[], "text"]);
  assert.deepEqual(await speaks(elsewhere), [[], "text"]);
  assert.deepEqual(await speaks(mine, async () => { throw new Error("db down"); }), [[], "text"]);
  // No speech provider at all: nothing is asked.
  const quiet = replyPort(turn(mine));
  await new ChatReplies(says("在呢"), undefined, new Voices(catalog)).drain(chatId, quiet.port);
  assert.deepEqual(quiet.finished[0]![1], ["在呢"]);

  // Deleted: gone for the Owner, then at the provider, then here. When the provider cannot be told, it stays marked.
  calls.length = 0;
  const deleted = (await call(get(`voices/${mine}`, {}, "DELETE")))!;
  assert.deepEqual([deleted.status, deleted.body, calls], [200, { id: mine, deleted: true }, [["remove", mine], ["forget", "pv-1"], ["forgotten", mine]]]);
  calls.length = 0;
  provider.fail = true;
  assert.equal((await call(get(`voices/${mine}`, {}, "DELETE")))!.status, 200);
  assert.deepEqual(calls, [["remove", mine], ["forget", "pv-1"]]);
  // A voice another provider made, or a server without cloning: marked, for later.
  calls.length = 0;
  assert.equal((await call(get(`voices/${elsewhere}`, {}, "DELETE")))!.status, 200);
  assert.equal((await call(get(`voices/${mine}`, {}, "DELETE"), new ChatReplies()))!.status, 200);
  assert.deepEqual(calls, [["remove", elsewhere], ["remove", mine]]);
  await assert.rejects(call(get(`voices/${theirs}`, {}, "DELETE")), { code: "NOT_FOUND" });
  await assert.rejects(call(get("voices/warm", {}, "DELETE")), { code: "RESOURCE_NOT_FOUND" });
});

it("keeps and reads an Owner's own voices through the database", async () => {
  const seen: [string, readonly unknown[]][] = [];
  let rows: Record<string, unknown>[] = [];
  const executor: SqlExecutor = { query: async (sql, values) => { seen.push([sql, values]); return { rows } as never; } };
  const adapter = new PostgresChatAdapter(executor);
  const asked = () => seen.at(-1)!;

  rows = [{ payload: { items: [{ id: "own-0123456789ab", name: "我的声音", createdAt: "2026-12-14T00:00:00Z" }], limit: 2, cloning: true } }];
  assert.deepEqual(await adapter.ownVoices(), { items: [{ id: "own-0123456789ab", name: "我的声音", createdAt: "2026-12-14T00:00:00Z" }], limit: 2, cloning: true });
  assert.deepEqual(asked(), ["select public.own_voices() as payload", []]);
  // A database that answers less than expected: no voices, none allowed, cloning off.
  rows = [{ payload: {} }];
  assert.deepEqual(await adapter.ownVoices(), { items: [], limit: 0, cloning: false });

  rows = [{ payload: { id: "own-0123456789ab" } }];
  assert.deepEqual(await adapter.voiceCloneBegin("我的声音", true, "minimax", "pv-1"), { id: "own-0123456789ab" });
  assert.deepEqual(asked(), ["select public.voice_clone_begin($1,$2,$3,$4) as payload", ["我的声音", true, "minimax", "pv-1"]]);
  rows = [{ payload: { id: "own-0123456789ab", name: "我的声音", createdAt: "x" } }];
  assert.deepEqual(await adapter.voiceCloneFinish("own-0123456789ab", "minimax", "pv-1"), { id: "own-0123456789ab", name: "我的声音", createdAt: "x" });
  assert.deepEqual(asked(), ["select public.voice_clone_finish($1,$2,$3) as payload", ["own-0123456789ab", "minimax", "pv-1"]]);

  rows = [{ payload: { provider: "minimax", providerVoice: "pv-1" } }];
  assert.deepEqual(await adapter.ownVoice("own-0123456789ab"), { provider: "minimax", providerVoice: "pv-1" });
  assert.deepEqual(asked(), ["select public.own_voice($1) as payload", ["own-0123456789ab"]]);
  assert.deepEqual(await adapter.ownVoiceRemove("own-0123456789ab"), { provider: "minimax", providerVoice: "pv-1" });
  assert.deepEqual(asked(), ["select public.own_voice_remove($1) as payload", ["own-0123456789ab"]]);

  // Not theirs, or gone: no voice. The three that answer nothing.
  rows = [{ payload: null }];
  assert.equal(await adapter.ownVoice("own-ffffffffffff"), null);
  await adapter.voiceCloneFail("own-0123456789ab", true);
  assert.deepEqual(asked(), ["select public.voice_clone_fail($1,$2) as payload", ["own-0123456789ab", true]]);
  await adapter.ownVoiceForgotten("own-0123456789ab");
  assert.deepEqual(asked(), ["select public.own_voice_forgotten($1) as payload", ["own-0123456789ab"]]);
});

it("stores clips with the reply and reads audio back through the database", async () => {
  const seen: [string, readonly unknown[]][] = [];
  let rows: Record<string, unknown>[] = [{ payload: { accepted: true } }];
  const executor: SqlExecutor = { query: async (sql, values) => { seen.push([sql, values]); return { rows } as never; } };
  const adapter = new PostgresChatAdapter(executor);
  assert.equal(await adapter.finish(messageId, "c", "SENT", ["嗯", "好"], [clip("嗯"), null]), true);
  assert.deepEqual(JSON.parse(seen.at(-1)![1][4] as string),
    [{ mime: "audio/mpeg", durationMs: 1000, characters: 2, data: Buffer.from("嗯").toString("base64") }, null]);
  await adapter.finish(messageId, "c", "SENT", ["嗯"], [null]);
  assert.equal(seen.at(-1)![1][4], null, "all text: no audio sent");
  await adapter.finish(messageId, "c", "ERROR", null);
  assert.equal(seen.at(-1)![1][4], null);
  rows = [{ payload: { left: 7, ownerLeft: 3 } }];
  assert.deepEqual(await adapter.voiceLeft(), { companion: 7, owner: 3 });
  rows = [{ payload: { left: 0, ownerLeft: 3, capped: "SPEAK" } }];
  assert.deepEqual(await adapter.voiceLeft(), { companion: 0, owner: 3, capped: "SPEAK" });
  rows = [{ payload: null }];
  await adapter.providerUnpaid("minimax");
  assert.deepEqual(seen.at(-1), ["select public.provider_unpaid($1) as payload", ["minimax"]]);
  await adapter.voiceUsed("HEAR", 2300.4);
  await adapter.voiceUsed("SPEAK", -3);
  assert.deepEqual(seen.slice(-2).map(([, values]) => values), [["HEAR", 2300, false], ["SPEAK", 0, false]], "the function returns nothing, and that is fine");
  await adapter.voiceUsed("SPEAK", 12, true);
  assert.deepEqual(seen.at(-1), ["select public.voice_usage_add($1,$2,$3) as payload", ["SPEAK", 12, true]], "a voice's sample is marked as one");
  assert.equal(await adapter.voiceSent(chatId, "k"), null, "nothing sent with this key yet");
  assert.deepEqual(seen.at(-1), ["select public.chat_voice_sent($1,$2) as payload", [chatId, "k"]]);
  rows = [{ payload: { message: { id: "m" } } }];
  assert.deepEqual(await adapter.voiceSent(chatId, "k"), { message: { id: "m" } });
  rows = [{ payload: {} }];
  assert.deepEqual(await adapter.voiceLeft(), { companion: 0, owner: 0 });
  rows = [{ payload: { message: { id: "m" } } }];
  await adapter.sendVoice(chatId, "你好", { mime: "audio/mp4", durationMs: 1500, bytes: new Uint8Array([7, 8]) }, "k");
  assert.equal(seen.at(-1)![0], "select public.chat_send_voice($1,$2,$3,$4::jsonb) as payload");
  assert.deepEqual(seen.at(-1)![1].slice(0, 3), [chatId, "你好", "k"]);
  assert.deepEqual(JSON.parse(seen.at(-1)![1][3] as string), { mime: "audio/mp4", durationMs: 1500, data: Buffer.from([7, 8]).toString("base64") });
  rows = [{ payload: { mime: "audio/wav", durationMs: 5, data: Buffer.from([1, 2]).toString("base64") } }];
  assert.deepEqual(await adapter.audio(chatId, messageId), { mime: "audio/wav", bytes: Buffer.from([1, 2]) });
  assert.deepEqual(seen.at(-1)![1], [chatId, messageId]);
  rows = [{ payload: { mime: "audio/wav" } }];
  await assert.rejects(adapter.audio(chatId, messageId), { code: "DATABASE_ERROR" });
});

it("hears the Owner's recordings through MiniMax", async () => {
  const sent: [string, RequestInit][] = [];
  const answer = (status: number, payload: unknown) => (async (url: string, init: RequestInit) => {
    sent.push([url, init]);
    return new Response(JSON.stringify(payload), { status });
  }) as typeof fetch;
  const signal = new AbortController().signal;
  const heard = await new MiniMaxTranscriber(file.provider, "secret", answer(200, { text: "我回来了", duration: 1.25 }))
    .transcribe(new Uint8Array([1, 2, 3]), "audio/mp4", signal);
  assert.deepEqual(heard, { text: "我回来了", durationMs: 1250 });
  const [url, init] = sent[0]!;
  assert.equal(url, "https://speech.example/v1/speech_to_text");
  assert.equal((init.headers as Record<string, string>).authorization, "Bearer secret");
  const form = init.body as FormData;
  assert.deepEqual([form.get("model"), form.get("response_format")], ["asr-1.0", "json"]);
  const upload = form.get("file") as File;
  assert.deepEqual([upload.name, upload.type, upload.size], ["voice.m4a", "audio/mp4", 3]);
  assert.equal(init.signal, signal);
  assert.deepEqual(await new MiniMaxTranscriber(file.provider, "k", answer(200, { text: "" })).transcribe(new Uint8Array([1]), "audio/aac", signal),
    { text: "", durationMs: 0 });
  await assert.rejects(new MiniMaxTranscriber(file.provider, "k", answer(402, { type: "error" })).transcribe(new Uint8Array([1]), "audio/wav", signal), /HTTP 402/);
  await assert.rejects(new MiniMaxTranscriber(file.provider, "k", answer(200, { words: [] })).transcribe(new Uint8Array([1]), "audio/ogg", signal), /unexpected shape/);
  // Out of money: a code of its own in an answer of 200, or HTTP 402.
  const refusal = async (status: number, payload: unknown) =>
    new MiniMaxTranscriber(file.provider, "k", answer(status, payload)).transcribe(new Uint8Array([1]), "audio/wav", signal).catch((error: unknown) => error);
  assert.deepEqual([outOfMoney(await refusal(200, { base_resp: { status_code: 1008 } })), outOfMoney(await refusal(402, {})), outOfMoney(await refusal(200, { base_resp: { status_code: 1004 } })),
    outOfMoney(new Error("down"))], [true, true, false, false]);

  assert.equal(Voices.fromEnvironment("supabase-auth", {}).listening, false);
  assert.equal(Voices.fromEnvironment("supabase-auth", { MINIMAX_API_KEY: "k" }).listening, true);
  const dev = Voices.fromEnvironment("stage1-mobile-dev", {});
  assert.match((await dev.transcribe(new Uint8Array([1]), "audio/mp4", signal)).text, /开发环境假转写/);
  await assert.rejects(new Voices(catalog).transcribe(new Uint8Array([1]), "audio/mp4", signal), /no speech recognition/);
});

it("marks voice messages in what the model reads", () => {
  assert.deepEqual(splitVoice("[语音:constructor]在吗"), { text: "在吗", voice: null }, "only a tone of ours");
  const spoken = { ...turn("warm"), history: [
    { companionId: null, body: "我回来了", action: null, mentions: [], sentAt: "t1", voice: true },
    { companionId: companion, body: "欢迎回来", action: null, mentions: [], sentAt: "t2", voice: false },
  ] };
  assert.match(replyPrompt(spoken).user, /【主人】（语音）我回来了\n【小光】欢迎回来/);
  assert.deepEqual(agentMessages(spoken).slice(1, 3).map(m => m.content), ["（语音）我回来了", "欢迎回来"]);
});

it("takes the Owner's voice message: recognise, store, then reply", async () => {
  const calls: unknown[][] = [];
  const used: unknown[][] = [];
  let ownerLeft = 5;
  let switchedOn = true;
  let sentBefore: unknown = null;
  let capped: "SPEAK" | "BOTH" | undefined;
  const unpaid: string[] = [];
  const port = {
    features: async () => ({ voiceInput: switchedOn }),
    voiceLeft: async () => ({ companion: 0, owner: ownerLeft, ...(capped === undefined ? {} : { capped }) }),
    providerUnpaid: async (provider: string) => { unpaid.push(provider); },
    voiceSent: async () => sentBefore,
    voiceUsed: async (...args: unknown[]) => { used.push(args); if (used.length === 3) throw new Error("db down"); },
    sendVoice: async (...args: unknown[]) => { calls.push(args); return { message: { id: "m" }, typing: [], replying: true }; },
  } as unknown as ChatPort;
  let heard: string | Error = "  我 回来\n了 ", length = 9;
  const transcriber = { transcribe: async () => { if (heard instanceof Error) throw heard; return { text: heard, durationMs: length }; } };
  const kicked: string[] = [];
  const replies = new ChatReplies(undefined, undefined, new Voices(catalog, undefined, transcriber));
  (replies as unknown as { kick: (id: string) => void }).kick = id => { kicked.push(id); };
  const recording = Buffer.from("m4a-bytes").toString("base64");
  const post = (input: unknown, using = replies, headers: Record<string, string> = { "idempotency-key": "voice-key-0000000001" }) =>
    handleOwnerRequest(get(`chats/${chatId}/voice`, headers, "POST", input), session(port), "trace", using);
  const ok = { audio: recording, mime: "audio/mp4", durationMs: 2300 };

  const sent = (await post(ok))!;
  assert.equal(sent.status, 201);
  assert.deepEqual(kicked, [chatId], "replies start");
  const [chat, words, said, key] = calls[0] as [string, string, { mime: string; durationMs: number; bytes: Uint8Array }, string];
  assert.deepEqual([chat, words, said.mime, said.durationMs, Buffer.from(said.bytes).toString()], [chatId, "我 回来 了", "audio/mp4", 2300, "m4a-bytes"]);
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.equal((await post(ok, replies, {}).catch((error: { code: string }) => error.code)), "INVALID_REQUEST", "needs an Idempotency-Key");

  for (const bad of [{ ...ok, audio: "" }, { ...ok, audio: "a=b" }, { ...ok, mime: "audio/webm" }, { ...ok, mime: "toString" },
    { ...ok, durationMs: 0 }, { ...ok, durationMs: 60_001 }, { ...ok, durationMs: 1.5 }, { ...ok, extra: 1 },
    { ...ok, audio: Buffer.alloc(700 * 1024 + 1).toString("base64") }]) {
    await assert.rejects(post(bad), { code: "INVALID_REQUEST" }, JSON.stringify(bad).slice(0, 80));
  }
  assert.deepEqual((await post(ok, new ChatReplies()))!.body, { code: "VOICE_UNAVAILABLE" });
  // The operators' switch: off, the app is told so (it hides the button) and nothing is recognised or paid for.
  const listed = async () => ((await handleOwnerRequest(get("voices"), session(port), "trace", replies))!.body as { input: boolean }).input;
  const offered = async () => ((await handleOwnerRequest(get("features"), session(port), "trace", replies))!.body as { voiceInput: boolean }).voiceInput;
  assert.deepEqual([await listed(), await offered()], [true, true]);
  switchedOn = false;
  assert.deepEqual([await listed(), await offered(), (await post(ok))!.status, (await post(ok))!.body], [false, false, 503, { code: "VOICE_UNAVAILABLE" }]);
  switchedOn = true;
  assert.deepEqual((await post(ok, new ChatReplies(undefined, undefined, new Voices(catalog))))!.body, { code: "VOICE_UNAVAILABLE" });
  assert.deepEqual(used, [["HEAR", 9]], "recognition is booked by length");
  length = 0;
  await post(ok);
  await post(ok);
  assert.deepEqual(used.slice(1), [["HEAR", 2300], ["HEAR", 2300]], "without a length from the provider, the recording's");
  assert.equal(calls.length, 3, "a booking that fails does not lose the message");
  calls.length = 1; used.length = 0;
  heard = new Error("402");
  assert.deepEqual([(await post(ok))!.status, (await post(ok))!.body], [503, { code: "VOICE_UNAVAILABLE" }]);
  assert.deepEqual(unpaid, []);
  heard = new SpeechError("REFUSED_1008", "insufficient balance");
  assert.deepEqual([(await post(ok))!.status, unpaid], [503, ["minimax"]], "the operators are told that the account is empty");
  heard = " \n ";
  assert.deepEqual([(await post(ok))!.status, (await post(ok))!.body], [422, { code: "VOICE_NOT_UNDERSTOOD" }]);
  assert.deepEqual(used, [["HEAR", 2300], ["HEAR", 2300]], "a failed call is not booked; one not understood is (it was billed)");
  heard = "长".repeat(2100);
  await post(ok);
  assert.equal(Array.from((calls.at(-1) as string[])[1]!).length, 2000, "cut to what a message holds");
  // The platform's daily cap: Companions stop speaking first, and the Owner is heard until it is reached.
  const booked = used.length;
  capped = "SPEAK";
  assert.equal((await post(ok))!.status, 201);
  capped = "BOTH";
  assert.deepEqual([(await post(ok))!.status, (await post(ok))!.body, used.length], [503, { code: "VOICE_UNAVAILABLE" }, booked + 1], "not the Owner's own limit");
  capped = undefined;
  calls.length = 2;
  ownerLeft = 0;
  assert.deepEqual([(await post(ok))!.status, (await post(ok))!.body], [429, { code: "VOICE_LIMIT" }]);
  assert.equal(calls.length, 2, "nothing stored without a recognised message");
  // The app asks again with the same key (it missed the answer): the stored message, also with nothing left today.
  sentBefore = { message: { id: "m" }, typing: [], replying: true };
  used.length = 0; kicked.length = 0;
  const again = (await post(ok))!;
  assert.deepEqual([again.status, (again.body as { message: { id: string } }).message.id, used, calls.length, kicked],
    [201, "m", [], 2, [chatId]], "not recognised, booked or stored a second time; the reply still starts");
});
