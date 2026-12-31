/**
 * Reads a whole export in a process of its own. Megabytes that somebody else wrote go through hundreds of patterns, and
 * how long that takes and how much memory it needs is up to whoever made the file: in the server everybody else would
 * wait for it, and running out of memory would end the server (a thread that runs out takes it down as well). Here it
 * costs that one import. The process is told nothing but the export: no key, no address of the database.
 */
import { spawn } from "node:child_process";
import { writeFile } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AiChatImportInput } from "../../../contracts/chat.ts";
import type { AiCompanion } from "../companion-import/ai-chat.ts";
import { ImportPolicyError } from "../companion-import/errors.ts";
import { RequestProblem } from "../base/http.ts";
import type { ChatLogFormat, LogSpeaker } from "./parse.ts";
import type { Twin } from "./twin.ts";

export interface ExportJobs {
  SPEAKERS: { job: { text: string }; answer: { format: ChatLogFormat; messages: number; speakers: readonly LogSpeaker[] } };
  TWIN: { job: { text: string; speaker: string; name?: string | undefined }; answer: Twin & { format: ChatLogFormat } };
  AI_CHAT: { job: { input: AiChatImportInput }; answer: AiCompanion };
}
export type ExportJob = { [K in keyof ExportJobs]: { kind: K } & ExportJobs[K]["job"] }[keyof ExportJobs];

const PROCESS = fileURLToPath(new URL("./read-process.ts", import.meta.url));
/** The largest export of ordinary talk takes a second or two on a good machine. */
const WITHIN_MS = 20_000;
/**
 * Its heap, for an export of up to 512 KB and for a longer one. With the small space for what is new (Node would take
 * up to 48 MB) such a process holds 60 to 160 MB for talk as people have it, and about 100 and 200 MB at the most.
 * The machine has 256 MB for everything, so part of that is in its swap (fly.toml).
 */
const HEAP_MB = [64, 128] as const;

/** What is made of an export; refused like any import, and with 413 when reading it takes more than it may. `gone`: the caller hung up. */
export async function readExport<K extends keyof ExportJobs>(kind: K, job: ExportJobs[K]["job"], gone?: AbortSignal, withinMs = WITHIN_MS): Promise<ExportJobs[K]["answer"]> {
  const input = JSON.stringify({ kind, ...job }), late = AbortSignal.timeout(withinMs);
  const child = spawn(process.execPath, [`--max-old-space-size=${HEAP_MB[input.length > 512 * 1024 ? 1 : 0]}`, "--max-semi-space-size=2", "--experimental-strip-types", "--no-warnings", PROCESS],
    { env: {}, stdio: ["pipe", "pipe", "ignore"], signal: gone === undefined ? late : AbortSignal.any([gone, late]), killSignal: "SIGKILL" });
  // Should the machine run out of memory all the same, Linux ends the process that says this, and not the server. (Elsewhere there is no such file.)
  if (child.pid !== undefined) writeFile(`/proc/${child.pid}/oom_score_adj`, "1000", () => undefined);
  const chunks: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => { chunks.push(chunk); });
  // It may be over before it has read everything: what came of it says the rest.
  child.stdin.on("error", () => undefined).end(input);
  const end = await new Promise<Error | number | null>(resolve => { child.once("error", resolve).once("close", resolve); });
  if (gone?.aborted) throw new RequestProblem(400, "INVALID_REQUEST", "The caller hung up.");
  // Stopped, by us or for want of memory. One that ends by itself without an answer has a fault of ours.
  if (late.aborted || end === null) {
    console.error(JSON.stringify({ event: "export_too_much", kind, characters: input.length, of: late.aborted ? "TIME" : "MEMORY" }));
    throw new RequestProblem(413, "REQUEST_TOO_LARGE", "This export takes too much to read.");
  }
  if (end !== 0) throw end instanceof Error ? end : new Error(`Reading an export ended with ${end}.`);
  const { answer, refused, fault } = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { answer?: ExportJobs[K]["answer"]; refused?: [code: string, message: string]; fault?: string };
  if (refused !== undefined) throw new ImportPolicyError(...refused);
  if (fault !== undefined) throw new Error(`Reading an export: ${fault}`);
  return answer!;
}
