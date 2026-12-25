/** The voices an Owner can pick, their own among them. */
import { PostgresPersistenceError } from "../persistence/postgres/types.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../base/http.ts";
import type { VoiceList } from "../../../contracts/chat.ts";
import type { ChatPort } from "./port.ts";
import { OWN_VOICE, SAMPLE_TYPES, SpeechError, type SampleType, type Voices } from "./voices.ts";
import { invalid, notFound, header, body } from "../base/fields.ts";
import type { Call } from "../base/route.ts";

export const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Audio bytes, or the part a Range header asks for (players seek and stream with it). */
export function audio(request: MvpHttpRequest, clip: { mime: string; bytes: Uint8Array }, traceId: string): MvpHttpResponse {
  const total = clip.bytes.length;
  const headers = { "content-type": clip.mime, "accept-ranges": "bytes", "cache-control": "private, max-age=86400", "x-trace-id": traceId };
  const range = /^bytes=(\d*)-(\d*)$/.exec(header(request, "range")?.trim() ?? "");
  if (range === null || (range[1] === "" && range[2] === "")) {
    return { status: 200, headers: { ...headers, "content-length": String(total) }, body: clip.bytes };
  }
  const [start, end] = range[1] === "" ? [Math.max(0, total - Number(range[2])), total - 1]
    : [Number(range[1]), range[2] === "" ? total - 1 : Math.min(Number(range[2]), total - 1)];
  if (start > end || start >= total) {
    return { status: 416, headers: { ...headers, "content-range": `bytes */${total}`, "content-length": "0" }, body: new Uint8Array() };
  }
  return {
    status: 206, body: clip.bytes.subarray(start, end + 1),
    headers: { ...headers, "content-range": `bytes ${start}-${end}/${total}`, "content-length": String(end - start + 1) },
  };
}

/** Whether the Owner can send voice messages now: speech recognition is configured and the operators' switch is on. */
export async function hears(voices: Voices | undefined, port: ChatPort): Promise<boolean> {
  return voices?.listening === true && (await port.features() as { voiceInput?: unknown }).voiceInput === true;
}

async function voiceList(voices: Voices | undefined, port: ChatPort): Promise<VoiceList> {
  // The Owner's own voices; none when they cannot be read (a database not yet migrated) or no voice message can be made.
  const own = voices?.available === true ? await port.ownVoices().catch(() => undefined) : undefined;
  return {
    items: (voices?.catalog.voices ?? []).map(v => ({ id: v.id, name: v.name, gender: v.gender, description: v.description })),
    available: voices?.available === true,
    input: await hears(voices, port),
    own: own?.items ?? [],
    cloning: { available: own?.cloning === true && voices?.cloning === true, limit: own?.limit ?? 0 },
  };
}

/** The recording a voice is cloned from: what the provider takes (mp3, m4a, wav; ten seconds to five minutes), within what one request may carry. */
const MIN_SAMPLE_MS = 10_000;
const MAX_SAMPLE_MS = 5 * 60_000;
const MAX_SAMPLE_BYTES = 700 * 1024;
/** Uploading the recording and making the voice of it: within what a request through the proxy in front of the server may take. */
const CLONE_TIMEOUT_MS = 50_000;

/**
 * POST /v0/voices: { name, audio (base64), mime, durationMs, consent: true }. `consent` is the Owner
 * declaring that they may use the voice in the recording; it has to be said, each time.
 */
function sample(request: MvpHttpRequest): { name: string; mime: SampleType; bytes: Uint8Array } {
  const { name, audio, mime, durationMs, consent } = body(request, ["name", "audio", "mime", "durationMs", "consent"]);
  const called = typeof name === "string" ? name.trim() : "";
  if (consent !== true || Array.from(called).length < 1 || Array.from(called).length > 20 || /[\p{Cc}\u2028\u2029]/u.test(called)
    || typeof audio !== "string" || audio.length === 0 || !BASE64.test(audio) || typeof mime !== "string" || !Object.hasOwn(SAMPLE_TYPES, mime)
    || !Number.isInteger(durationMs) || (durationMs as number) < MIN_SAMPLE_MS || (durationMs as number) > MAX_SAMPLE_MS) return invalid();
  const bytes = Buffer.from(audio, "base64");
  return bytes.length <= MAX_SAMPLE_BYTES ? { name: called, mime: mime as SampleType, bytes } : invalid();
}

/** A voice of the Owner's own, as its provider knows it; none when it is not theirs, or was made by a provider this server does not speak through. */
async function ownVoice(voices: Voices, port: ChatPort, voiceId: string) {
  const own = OWN_VOICE.test(voiceId) ? await port.ownVoice(voiceId) : null;
  return own !== null && own.provider === voices.catalog.provider.kind ? { id: voiceId, providerVoice: own.providerVoice } : undefined;
}

/** POST /v0/voices: the provider makes a voice of the recording; the database keeps whose it is. The recording is not kept. */
async function cloneVoice(call: Call): Promise<MvpHttpResponse> {
  const { request, port, replies, response } = call;
  const voices = replies.voices;
  const { name, mime, bytes } = sample(request);
  const own = voices?.cloning === true ? await port.ownVoices() : undefined;
  if (voices === undefined || own === undefined || !own.cloning) return response(503, { code: "VOICE_CLONE_UNAVAILABLE" });
  if (own.items.length >= own.limit) return response(409, { code: "OWN_VOICE_LIMIT" });
  // A new voice is paid for when it first speaks: none is made while the platform's daily cap is reached (as with a sample).
  if ((await port.voiceLeft()).capped !== undefined) return response(503, { code: "VOICE_CLONE_UNAVAILABLE" });
  // The place is taken first (the database decides, also between two requests at once): only then is the provider asked, and paid.
  const provider = voices.catalog.provider.kind, providerVoice = voices.newVoiceId();
  const { id: voiceId } = await port.voiceCloneBegin(name, true, provider, providerVoice);
  try {
    await voices.clone(bytes, mime, providerVoice, AbortSignal.timeout(CLONE_TIMEOUT_MS));
  } catch (error) {
    // The provider said no: nothing was made. No answer, or one that cannot be read: it may have been, and is deleted there later.
    const refused = error instanceof SpeechError && /^(?:REFUSED_|HTTP_4)/.test(error.code);
    await port.voiceCloneFail(voiceId, !refused).catch(() => undefined);
    // Why, for the log: a status of the provider's, never its words or the recording.
    console.error(JSON.stringify({ event: "voice_clone", outcome: "FAILED", reason: error instanceof SpeechError ? error.code : "ERROR" }));
    return response(503, { code: "VOICE_CLONE_FAILED" });
  }
  try {
    return response(201, await port.voiceCloneFinish(voiceId, provider, providerVoice));
  } catch (error) {
    // Made but not kept: nobody could ever use or delete it, so it is taken back at the provider, now or later.
    const left = await voices.forget(providerVoice, AbortSignal.timeout(30_000)).then(() => false, () => true);
    await port.voiceCloneFail(voiceId, left).catch(() => undefined);
    throw error;
  }
}

/** DELETE /v0/voices/{id}: gone for the Owner at once; then deleted at the provider, and when that worked, here too. */
async function deleteVoice(call: Call, voiceId: string): Promise<MvpHttpResponse> {
  const { port, replies, response } = call;
  if (!OWN_VOICE.test(voiceId)) return notFound();
  const gone = await port.ownVoiceRemove(voiceId);
  const voices = replies.voices;
  voices?.dropSample(voiceId);
  if (voices?.cloning === true && gone.provider === voices.catalog.provider.kind) {
    // A voice the provider could not be told to delete stays marked in the database: AccountPurger asks again (closed_voices).
    await voices.forget(gone.providerVoice, AbortSignal.timeout(30_000)).then(() => port.ownVoiceForgotten(voiceId)).catch(() => undefined);
  }
  return response(200, { id: voiceId, deleted: true });
}

export async function voicesRoute(call: Call): Promise<MvpHttpResponse> {
  const { request, port, path, method, traceId, replies, response } = call;
  if (path.length === 2 && method === "POST") return cloneVoice(call);
  if (path.length === 3 && method === "DELETE") return deleteVoice(call, path[2]!);
  if (method !== "GET") return notFound();
  if (path.length === 2) return response(200, await voiceList(replies.voices, port));
  if (path.length !== 4) return notFound();
  const voice = !replies.voices?.available ? undefined : replies.voices.catalog.find(path[2]!) ?? await ownVoice(replies.voices, port, path[2]!);
  if (voice === undefined) return notFound();
  // A sample made now (not one kept from before) uses MiniMax points: made while the platform's daily cap has room, and booked like a voice message.
  if (!replies.voices!.hasSample(voice.id) && (await port.voiceLeft()).capped !== undefined) {
    throw new PostgresPersistenceError("DATABASE_UNAVAILABLE", "No voice sample is made while the platform's daily cap is reached.");
  }
  let made: number | undefined;
  const clip = await replies.voices!.sample(voice, c => { made = c.characters; }).catch(() => {
    throw new PostgresPersistenceError("DATABASE_UNAVAILABLE", "The voice sample could not be made.");
  });
  if (made !== undefined) await port.voiceUsed("SPEAK", made, true).catch(() => undefined);
  return audio(request, clip, traceId);
}
