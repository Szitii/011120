/** The process that reads one export (reader.ts): the job comes in on stdin, the answer goes out on stdout, and it is over. */
import { text } from "node:stream/consumers";
import { aiCompanionOf } from "../companion-import/ai-chat.ts";
import { ImportPolicyError } from "../companion-import/errors.ts";
import { parseChatLog } from "./parse.ts";
import type { ExportJob, ExportJobs } from "./reader.ts";
import { twinOf } from "./twin.ts";

const read = (job: ExportJob): ExportJobs[keyof ExportJobs]["answer"] => {
  if (job.kind === "AI_CHAT") return aiCompanionOf(job.input);
  const log = parseChatLog(job.text);
  if (job.kind === "TWIN") return { format: log.format, ...twinOf(log, job.speaker, job.name) };
  return { format: log.format, messages: log.messages.length, speakers: log.speakers };
};

let said: object;
try {
  said = { answer: read(JSON.parse(await text(process.stdin)) as ExportJob) };
} catch (error) {
  // Of a fault of ours: which one and where, for the server's log. Its words are left out, they may be the export's.
  said = error instanceof ImportPolicyError ? { refused: [error.code, error.message] }
    : { fault: error instanceof Error ? `${error.name} ${error.stack?.split("\n").find(line => /^\s+at /.test(line))?.trim() ?? ""}` : typeof error };
}
process.stdout.write(JSON.stringify(said));
