import { fileURLToPath } from "node:url";
import path from "node:path";
import type pg from "pg";
import { ApiAuthenticationError } from "../base/http.ts";
import type { AuthenticatedOwnerSession, OwnerSessionResolver } from "../base/session.ts";
import { AgentKeyResolver } from "../agent/session.ts";
import type { BillingDoor } from "../billing/http.ts";
import { PostgresBillingAdapter } from "../billing/postgres.ts";
import { createMobileHttpServer } from "../http/mobile-server.ts";
import { stopperOf } from "../http/shutdown.ts";
import { BackgroundScheduler } from "../chat/background-scheduler.ts";
import { PostgresChatAdapter } from "../chat/postgres.ts";
import { chatFromEnvironment } from "../chat/setup.ts";
import { PostgresCommunityAdapter } from "../community/postgres.ts";
import { createPgPool, PgOwnerExecutor } from "../persistence/postgres/index.ts";
import { PostgresOwnerAdapter } from "../owner/postgres.ts";

class DevOwnerSessionResolver implements OwnerSessionResolver {
  readonly #token: string;
  readonly #ownerId: string;
  readonly #owner: PostgresOwnerAdapter;
  readonly #community: PostgresCommunityAdapter;
  readonly #chat: PostgresChatAdapter;
  readonly #billing: PostgresBillingAdapter;

  constructor(input: {
    readonly pool: pg.Pool;
    readonly bearerToken: string;
    readonly ownerSubject: string;
    readonly ownerId: string;
  }) {
    this.#token = input.bearerToken;
    this.#ownerId = input.ownerId;
    const executor = new PgOwnerExecutor(input.pool, input.ownerSubject);
    this.#owner = new PostgresOwnerAdapter(executor);
    this.#community = new PostgresCommunityAdapter(executor);
    this.#chat = new PostgresChatAdapter(executor);
    this.#billing = new PostgresBillingAdapter(executor);
  }

  async resolve(bearerToken: string): Promise<AuthenticatedOwnerSession> {
    if (bearerToken !== this.#token) {
      throw new ApiAuthenticationError("INVALID_TOKEN");
    }
    return { ownerId: this.#ownerId, owner: this.#owner, community: this.#community, chat: this.#chat, billing: this.#billing };
  }
}

export const createMobileDevHttpServer = (input: {
  readonly pool: pg.Pool;
  readonly bearerToken: string;
  readonly ownerSubject: string;
  readonly ownerId: string;
  /** Default: the fixed fake reply and no catalog (what tests use). */
  readonly chat?: Parameters<typeof createMobileHttpServer>[2];
  /** Buying; closed without one. */
  readonly billing?: BillingDoor;
}) => createMobileHttpServer(new AgentKeyResolver(input.pool, new DevOwnerSessionResolver(input)), "stage1-mobile-dev", input.chat, undefined, false, undefined, input.billing);

const main = async (): Promise<void> => {
  if (process.env.NODE_ENV === "production" || process.env.SUPABASE_URL || process.env.SUPABASE_PUBLISHABLE_KEY) {
    throw new Error("Use the Supabase-authenticated mobile API in this environment.");
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") {
    throw new Error(
      "Set DATABASE_URL and COMPANION_SOCIAL_DEV_DATABASE=1 before starting the Stage 1 mobile dev server.",
    );
  }

  const host = process.env.MOBILE_DEV_HOST ?? "0.0.0.0";
  const port = Number(process.env.MOBILE_DEV_PORT ?? 8787);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error("MOBILE_DEV_PORT must be a valid TCP port.");
  }
  const bearerToken = process.env.MOBILE_DEV_OWNER_TOKEN ?? "companion-social-stage1-owner";

  const pool = createPgPool(connectionString);
  const chat = chatFromEnvironment("stage1-mobile-dev");
  const server = createMobileDevHttpServer({
    pool,
    bearerToken,
    ownerSubject: process.env.MOBILE_DEV_OWNER_SUBJECT ?? "00000000-0000-0000-0000-0000000000a1",
    ownerId: process.env.MOBILE_DEV_OWNER_ID ?? "00000000-0000-0000-0000-0000000001a1",
    chat,
  });
  const stopServer = stopperOf(server);
  // Reminders, Companions that write first and the first word of a new one, checked every 20 seconds so
  // the app can be built against them: a message that says 提醒 sets a reminder for one to two minutes later (the fake replies).
  const reach = (due: "chat_reminder_due" | "chat_reach_due" | "chat_first_word_due", what: string) => new BackgroundScheduler({
    server: new PgOwnerExecutor(pool, null),
    portFor: subject => new PostgresChatAdapter(new PgOwnerExecutor(pool, subject)),
    due, what, platform: true,
    write: (companionId, port) => due === "chat_first_word_due" ? chat.replies.firstWord(companionId, port) : chat.replies.reachOut(companionId, port),
  }).start(20_000);
  const stops = [reach("chat_reminder_due", "reminder"), reach("chat_reach_due", "message of its own"), reach("chat_first_word_due", "first word")];

  // Close the pool only after the last request, the replies and the timers' rounds have finished.
  const shutdown = (): void => {
    const rounds = stops.map(stop => stop());
    void stopServer(() => Promise.all([chat.replies.idle(), ...rounds])).then(() => pool.end()).catch(() => undefined);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });

  process.stdout.write(
    [
      `Stage 1 mobile dev API listening on http://${host}:${port}`,
      `Bearer token: ${bearerToken}`,
      "SampleCompanion Companion: 00000000-0000-0000-0000-0000000002a1",
      "This host is development-only.",
      "",
    ].join("\n"),
  );
};

const argvPath = process.argv[1];
if (argvPath !== undefined && path.resolve(argvPath) === path.resolve(fileURLToPath(import.meta.url))) {
  void main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
