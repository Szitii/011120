import { fileURLToPath } from "node:url";
import path from "node:path";
import type pg from "pg";
import { platformFault } from "../chat/fault.ts";
import { chatFromEnvironment } from "../chat/setup.ts";
import { AccountPurger, MediaCleaner } from "../accounts/purge.ts";
import { reviewerAccess } from "../storage/service-sign-in.ts";
import { AgentKeyResolver } from "../agent/session.ts";
import { appleFromEnvironment } from "../billing/apple.ts";
import { BillingDoor } from "../billing/http.ts";
import { BackgroundScheduler } from "../chat/background-scheduler.ts";
import { ModelKeys, postgresModelKeys } from "../chat/model-keys.ts";
import type { ChatPort } from "../chat/port.ts";
import { PostgresChatAdapter } from "../chat/postgres.ts";
import { createPgPool, PgOwnerExecutor } from "../persistence/postgres/client.ts";
import { PushSender } from "../push/sender.ts";
import { logFault } from "../errors/fault-log.ts";
import { ServerFaults } from "../errors/faults.ts";
import { databaseHealth } from "./health.ts";
import { createMobileHttpServer } from "./mobile-server.ts";
import { stopperOf } from "./shutdown.ts";
import { SupabaseOwnerSessionResolver } from "./supabase-owner-session.ts";

export const createSupabaseMobileHttpServer = (input: {
  pool: pg.Pool;
  supabaseUrl: string;
  publishableKey: string;
  chat?: Parameters<typeof createMobileHttpServer>[2];
  behindFly?: boolean;
  onFault?: Parameters<typeof createMobileHttpServer>[5];
  billing?: BillingDoor;
}) => createMobileHttpServer(new AgentKeyResolver(input.pool, new SupabaseOwnerSessionResolver(input)), "supabase-auth", input.chat,
  databaseHealth(async () => ({ readOnly: (await input.pool.query("select current_setting('transaction_read_only') as r")).rows[0]?.r === "on" }), Date.now,
    // With the server's own key, so a wrong one shows here too.
    async () => {
      const response = await fetch(new URL("/auth/v1/health", input.supabaseUrl), { headers: { apikey: input.publishableKey }, redirect: "error", signal: AbortSignal.timeout(3_000) });
      await response.body?.cancel();
      if (!response.ok) throw new Error(`The sign-in service answered ${response.status}`);
    }), input.behindFly, input.onFault, input.billing);

async function main() {
  const {
    DATABASE_URL: connectionString,
    SUPABASE_URL: supabaseUrl,
    SUPABASE_PUBLISHABLE_KEY: publishableKey,
    MOBILE_API_HOST: host = "127.0.0.1",
    MOBILE_API_PORT: rawPort = "8787",
    // How often background diaries are checked; 0 turns them off.
    DIARY_SCHEDULER_MINUTES: diaryMinutes = "5",
    // How often Companions that post on their own are checked; 0 turns that off.
    AUTO_POST_SCHEDULER_MINUTES: postMinutes = "5",
    // How often due reminders are looked for: every minute, so a reminder is about a minute late at most
    // (longer behind a model that does not answer: see atOnce below).
    // 0 stops delivering them while Companions can still set them: to stop reminders, use the operators'
    // switch in the admin console instead.
    REMINDER_SCHEDULER_MINUTES: reminderMinutes = "1",
    // How often Companions that may write first are looked for; 0 turns that off.
    REACH_SCHEDULER_MINUTES: reachMinutes = "5",
    // How often Companions whose day of their own life is to be written are looked for; 0 turns that
    // off. Nothing is due while the operators' switch COMPANION_LIFE is off.
    LIFE_SCHEDULER_MINUTES: lifeMinutes = "10",
    // How often Companions just made whose first word is still to come are looked for (the switch
    // COMPANION_GREETING); 0 leaves it to the moment their chat is opened.
    FIRST_WORD_SCHEDULER_MINUTES: firstWordMinutes = "1",
    // How often talks that have gone quiet are looked for, to note down what is worth remembering; 0
    // leaves it to the replies, which look only every so many messages.
    MEMORY_SCHEDULER_MINUTES: memoryMinutes = "5",
    // How often queued notifications are sent to the Owners' phones; 0 turns sending off. Nothing is
    // queued while the operators' switch PUSH is off, so until then a round is one small question to the database.
    PUSH_SCHEDULER_SECONDS: pushSeconds = "5",
    // How often the closed accounts a person decided to empty are looked for (the console's page 数据处理),
    // and imports nobody approved in 7 days; 0 turns both off.
    ACCOUNT_PURGE_MINUTES: purgeMinutes = "60",
    // The sign-in that deletes the files of those accounts, '{"url","key","email","password"}' like
    // ADMIN_MEDIA_REVIEWER (and it may be the same one); without it the files wait.
    MEDIA_CLEANER: mediaCleaner,
    // Only if the Expo project has "enhanced push security" turned on.
    EXPO_ACCESS_TOKEN: expoAccessToken,
    // Set by Fly on its machines: only there does the proxy in front say where a request is from.
    FLY_APP_NAME: flyApp,
  } = process.env;
  if (!connectionString || !supabaseUrl || !publishableKey) {
    throw new Error("Set DATABASE_URL, SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.");
  }
  const port = Number(rawPort);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error("MOBILE_API_PORT must be a valid TCP port.");
  }
  const pool = createPgPool(connectionString);
  const chat = chatFromEnvironment("supabase-auth", process.env, trace => {
    const fault = platformFault(trace);
    if (fault !== undefined) faults.note("BACKGROUND", fault);
  });
  // The model keys the operators set in the admin console: read before the first request, then every half minute
  // (with what the console is told of them, which asks the model companies and so is not waited for here).
  const modelKeys = chat.keys === undefined ? undefined
    : new ModelKeys(chat.catalog, chat.keys, postgresModelKeys(new PgOwnerExecutor(pool, null)));
  await modelKeys?.load();
  const stopKeys = modelKeys?.start() ?? (() => undefined);
  // Faults are counted for the console, next to what the log says of each.
  const faults = new ServerFaults(new PgOwnerExecutor(pool, null));
  const stopFaults = faults.start(60_000);
  const log = (message: string) => { console.error(message); faults.note("BACKGROUND", message); };
  const server = createSupabaseMobileHttpServer({ pool, supabaseUrl, publishableKey, chat, behindFly: Boolean(flyApp),
    onFault: what => faults.note("API", what), billing: new BillingDoor({ apple: appleFromEnvironment(), server: new PgOwnerExecutor(pool, null) }) });
  const stopServer = stopperOf(server);
  // Diaries and community posts written in the background, each on its own timer.
  // Every one is a little slower than the one before: on the same tick each opened a database connection of its own,
  // where every function is read and planned anew, several times the work of the question itself. Apart they share
  // the one that PushSender keeps in use.
  let apart = 0;
  const background = (due: "diary_due" | "agent_auto_due" | "chat_reminder_due" | "chat_reach_due" | "life_due" | "chat_first_word_due" | "memory_due", what: string, minutes: string,
    write: (companionId: string, port: ChatPort) => Promise<unknown>, many: { batch?: number; atOnce?: number } = {}) => {
    const every = Number(minutes);
    if (chat.background === undefined || !Number.isFinite(every) || every <= 0) return async () => undefined;
    return new BackgroundScheduler({ server: new PgOwnerExecutor(pool, null),
      portFor: subject => new PostgresChatAdapter(new PgOwnerExecutor(pool, subject)),
      due, what, write, platform: chat.background.platform, log, ...many,
    }).start(every * 60_000 + (apart += 1_500));
  };
  // Diaries are due in the evening (diary_due), everybody's at once: like the reminders below.
  const stopDiaries = background("diary_due", "diary", diaryMinutes, (id, port) => chat.replies.writeDiary(id, port), { batch: 100, atOnce: 5 });
  // Three at a time: a round is over within its minutes also when hundreds are due, and no connection is held while a model writes.
  const many = { batch: 50, atOnce: 3 };
  const stopPosts = background("agent_auto_due", "community post", postMinutes, (id, port) => chat.replies.writePost(id, port), many);
  // Many people ask for the same minute (ten in the evening), and each reminder waits for a model: all that are due,
  // five at a time, which leaves the pool's other connections to the people using the app.
  const stopReminders = background("chat_reminder_due", "reminder", reminderMinutes, (id, port) => chat.replies.reachOut(id, port), { batch: 100, atOnce: 5 });
  const stopReach = background("chat_reach_due", "message of its own", reachMinutes, (id, port) => chat.replies.reachOut(id, port), many);
  const stopLife = background("life_due", "day of its own life", lifeMinutes, (id, port) => chat.replies.writeLife(id, port), many);
  const stopFirst = background("chat_first_word_due", "first word", firstWordMinutes, (id, port) => chat.replies.firstWord(id, port));
  const stopMemory = background("memory_due", "memory", memoryMinutes, (id, port) => chat.replies.remember(id, port), many);
  const pushEvery = Number(pushSeconds);
  const stopPush = !Number.isFinite(pushEvery) || pushEvery <= 0 ? async () => undefined
    : new PushSender({ server: new PgOwnerExecutor(pool, null), log, ...(expoAccessToken ? { accessToken: expoAccessToken } : {}) }).start(pushEvery * 1000);
  // A cleaner that cannot be read must not keep the server from starting: the files wait, as without one.
  let files: MediaCleaner | undefined;
  try {
    if (mediaCleaner) files = new MediaCleaner(reviewerAccess(mediaCleaner, "MEDIA_CLEANER"));
  } catch {
    log("MEDIA_CLEANER cannot be read; the files of closed accounts wait. It needs url, key, email and password as JSON.");
  }
  const purgeEvery = Number(purgeMinutes), voices = chat.replies.voices;
  const stopPurge = !Number.isFinite(purgeEvery) || purgeEvery <= 0 ? async () => undefined
    : new AccountPurger({ server: new PgOwnerExecutor(pool, null),
      log: line => {
        console.log(JSON.stringify(line));
        if (String(line.event).endsWith("_failed")) faults.note("BACKGROUND", `${line.event}: ${line.message}`);
      },
      ...(files ? { files } : {}),
      ...(voices?.cloning ? { voices: { provider: voices.catalog.provider.kind, forget: (voice, signal) => voices.forget(voice, signal) } } : {}),
    }).start(purgeEvery * 60_000);
  // Going down (a deploy): nothing new is started or let in, and what was begun is finished first: the requests
  // being answered, the replies for waiting Owners, and what each timer is writing at this moment. fly.toml gives
  // that a minute; a reply still unwritten then is written by the next server, once its two-minute hold is over
  // and the app asks for the chat again.
  let going = false;
  const shutdown = (withinMs?: number) => {
    if (going) return;
    going = true;
    const since = Date.now();
    stopKeys();
    const rounds = [stopDiaries, stopPosts, stopReminders, stopReach, stopLife, stopFirst, stopMemory, stopPush, stopPurge].map(stop => stop());
    void stopServer(() => Promise.all([chat.replies.idle(), ...rounds]), withinMs).then(done => {
      console.log(`Mobile API going down ${done ? "with everything finished" : "before everything was finished"}, after ${Date.now() - since} ms`);
      stopFaults();
      return faults.flush();
    }).then(() => pool.end()).catch(() => undefined).finally(() => process.exit());
  };
  process.once("SIGINT", () => shutdown());
  process.once("SIGTERM", () => shutdown());
  const caught = (what: string) => (error: unknown) => {
    logFault(error, { event: "server_error", status: 500 });
    faults.note("BACKGROUND", `${what}: ${error instanceof Error ? `${error.name}: ${error.message}` : "unknown error"}`);
  };
  // A promise nobody waited for: one thing did not get done, and everybody else goes on.
  process.on("unhandledRejection", caught("Unhandled rejection"));
  // Thrown where nothing catches it: what was left half done nobody knows, so the server is started anew (Fly
  // does, once this one is gone). What others are waiting for gets ten seconds first.
  process.on("uncaughtException", error => {
    caught("Uncaught exception")(error);
    process.exitCode = 1;
    shutdown(10_000);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  console.log(`Supabase-authenticated mobile API listening on ${host}:${port}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Mobile API could not start.");
    process.exitCode = 1;
  });
}
