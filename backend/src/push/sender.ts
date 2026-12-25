/**
 * Sends the notifications the database queued for the Owners' phones (系统推送, migration 0098).
 *
 * Every few seconds a round asks the database what is due (public.push_claim: nothing while the
 * operators' switch PUSH is off), hands it to Expo's push service, and tells the database what
 * went out and which phones the service no longer knows (public.push_done). Expo passes a
 * notification on to Apple or Google; "ok" from Expo means it took the notification. Whether Apple
 * or Google took it too, Expo tells later (a receipt): about 15 minutes after that this asks for it
 * (public.push_receipts_due, public.push_receipts_done; migration 0148) and forgets the phones they
 * no longer know. Not even that says the phone showed it. The console's 系统 page has the counts.
 *
 * What the database handed out and never hears about again (the request failed, this server
 * stopped) it hands out again two minutes later, three times at most. A notification that was
 * sent twice that way carries the same collapse id, so a phone shows it once.
 *
 * Nothing here logs a token or what a notification says.
 */
import type { SqlExecutor } from "../persistence/postgres/types.ts";

/** One notification and the phones to send it to, as push_claim answers. */
export interface PushJob {
  id: string;
  title: string;
  body: string;
  data: unknown;
  devices: { provider: string; token: string; platform: string }[];
}

/** One notification for one phone, as Expo takes it. No Android channel is named: Expo then uses (and creates) the phone's default one. */
interface ExpoMessage {
  to: string; title: string; body: string; data: unknown;
  sound: "default"; priority: "high"; collapseId: string;
}

/** Expo's answer for one message, at once (a ticket, with the number to ask by later) or later (a receipt). */
interface ExpoTicket { status?: unknown; id?: unknown; details?: { error?: unknown } | null }
/** What Expo said to one message, as push_done keeps it: the ticket's number, or why it was refused. */
interface PushResult { token: string; id?: string; error?: string }

/** Expo's word for what went wrong, and nothing longer: the sentence that comes with it can name tokens. */
const wrong = (ticket: ExpoTicket): string => {
  const error = ticket.details?.error;
  return typeof error === "string" && /^[A-Za-z0-9_ ]{1,60}$/.test(error) ? error : "unknown reason";
};

export interface PushSenderOptions {
  /** Runs as the API server itself (PgOwnerExecutor with no subject). */
  server: SqlExecutor;
  /** Expo's "enhanced push security" token, if the Expo project has it turned on. */
  accessToken?: string;
  /** Notifications per round. */
  batch?: number;
  fetch?: typeof fetch;
  log?: (message: string) => void;
}

/** Expo called the request itself wrong: the same request again would be refused again. The message is Expo's code for why. */
class ExpoRefusal extends Error {}

export const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
export const EXPO_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
/** Expo takes at most this many messages in one request. */
const MESSAGES_PER_REQUEST = 100;
/** Expo answers for up to 1000 tickets in one request. */
const RECEIPTS_PER_REQUEST = 300;
const REQUEST_TIMEOUT_MS = 10_000;

export class PushSender {
  readonly #options: PushSenderOptions;
  #running = false;
  #asking = false;

  constructor(options: PushSenderOptions) {
    this.#options = options;
  }

  /** One round; returns how many notifications were taken up. Never throws. */
  async round(): Promise<number> {
    if (this.#running) return 0;
    this.#running = true;
    const { server, batch = 50, log = console.error } = this.#options;
    try {
      const claimed = await server.query<{ payload: PushJob[] }>("select public.push_claim($1) as payload", [batch]);
      const jobs = claimed.rows[0]?.payload ?? [];
      if (jobs.length === 0) return 0;
      // One message per phone, so Expo's answers line up with them one to one.
      const messages = jobs.flatMap(job => job.devices.filter(device => device.provider === "EXPO").map(device => ({
        job: job.id,
        message: { to: device.token, title: job.title, body: job.body, data: job.data,
          sound: "default", priority: "high", collapseId: job.id } satisfies ExpoMessage,
      })));
      const unsent = new Set<string>(), dead: string[] = [], results: PushResult[] = [];
      for (let from = 0; from < messages.length; from += MESSAGES_PER_REQUEST) {
        const part = messages.slice(from, from + MESSAGES_PER_REQUEST);
        const tickets = await this.#deliver(part.map(one => one.message));
        tickets.forEach((ticket, index) => {
          // No answer: the notification stays with the database, which hands it out again later.
          if (ticket === null) {
            unsent.add(part[index]!.job);
            return;
          }
          const token = part[index]!.message.to;
          if (ticket.status === "ok") {
            results.push({ token, ...(typeof ticket.id === "string" ? { id: ticket.id } : {}) });
            return;
          }
          const error = wrong(ticket);
          results.push({ token, error });
          // The phone is gone (the app was removed, or notifications were turned off for good): forget it.
          // Anything else Expo says about one message will not get better by sending it again.
          if (error === "DeviceNotRegistered") dead.push(token);
          else log(`Push refused by Expo: ${error}`);
        });
      }
      await server.query("select public.push_done($1::uuid[],$2::text[],$3::jsonb) as payload",
        [jobs.filter(job => !unsent.has(job.id)).map(job => job.id), dead, JSON.stringify(results)]);
      return jobs.length;
    } catch (error) {
      log(`Push round failed: ${error instanceof Error ? error.message : "unknown error"}`);
      return 0;
    } finally {
      this.#running = false;
    }
  }

  /**
   * Asks Expo what became of what it took a while ago; returns how many it knew the end of. Never throws.
   * What it cannot tell yet, or did not get asked because the request failed, the database hands out again.
   */
  async receipts(): Promise<number> {
    if (this.#asking) return 0;
    this.#asking = true;
    const { server, log = console.error } = this.#options;
    try {
      const due = await server.query<{ payload: string[] }>("select public.push_receipts_due($1) as payload", [RECEIPTS_PER_REQUEST]);
      const ids = due.rows[0]?.payload ?? [];
      if (ids.length === 0) return 0;
      const response = await this.#post(EXPO_RECEIPTS_URL, { ids });
      if (response.status !== 200) throw new Error(`Expo answered ${response.status}`);
      const { data } = await response.json() as { data?: Record<string, ExpoTicket | null> | null };
      if (data === null || typeof data !== "object") throw new Error("Expo's answer has no receipts");
      const receipts: { id: string; error?: string }[] = [], failed = new Map<string, number>();
      for (const id of ids) {
        const receipt = Object.hasOwn(data, id) ? data[id] : undefined;
        if (receipt?.status === "ok") receipts.push({ id });
        else if (receipt?.status === "error") {
          const error = wrong(receipt);
          receipts.push({ id, error });
          if (error !== "DeviceNotRegistered") failed.set(error, (failed.get(error) ?? 0) + 1);
        }
      }
      for (const [error, count] of failed) log(`Push not delivered: ${error} (${count})`);
      if (receipts.length > 0) await server.query("select public.push_receipts_done($1::jsonb) as payload", [JSON.stringify(receipts)]);
      return receipts.length;
    } catch (error) {
      log(`Push receipts failed: ${error instanceof Error ? error.message : "unknown error"}`);
      return 0;
    } finally {
      this.#asking = false;
    }
  }

  /** One request to Expo; given up after a while. */
  #post(url: string, body: unknown): Promise<Response> {
    const { accessToken, fetch: post = fetch } = this.#options;
    return post(url, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json",
        ...(accessToken === undefined ? {} : { authorization: `Bearer ${accessToken}` }) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }

  /**
   * Expo's answer for each message, in their order; null for a message that got no answer.
   * Expo refuses a whole request for what is wrong with one message in it (a token of another Expo
   * project among them is enough). Such a request is sent again one message at a time, so one
   * Owner's phone cannot cost the others their notifications; a message refused on its own is
   * refused for good.
   */
  async #deliver(messages: readonly ExpoMessage[]): Promise<(ExpoTicket | null)[]> {
    const { log = console.error } = this.#options;
    try {
      return await this.#send(messages);
    } catch (error) {
      if (!(error instanceof ExpoRefusal)) {
        log(`Push request failed: ${error instanceof Error ? error.message : "unknown error"}`);
        return messages.map(() => null);
      }
      if (messages.length === 1) return [{ status: "error", details: { error: error.message } }];
      const tickets: (ExpoTicket | null)[] = [];
      // Once Expo stops answering, the rest waits too: no use in timing out on each of them.
      let down = false;
      for (const message of messages) {
        const ticket: ExpoTicket | null = down ? null : (await this.#deliver([message]))[0]!;
        down ||= ticket === null;
        tickets.push(ticket);
      }
      return tickets;
    }
  }

  /**
   * Expo's answers, one per message and in their order. Rejects with an ExpoRefusal when Expo calls
   * the request itself wrong (400), and with another error when there was no usable answer.
   */
  async #send(messages: readonly ExpoMessage[]): Promise<ExpoTicket[]> {
    const response = await this.#post(EXPO_PUSH_URL, messages);
    if (response.status === 400) {
      const answer = await response.json().catch(() => null) as { errors?: { code?: unknown }[] } | null;
      const code = answer?.errors?.[0]?.code;
      // Only Expo's short code is kept: the words that come with it can name tokens.
      throw new ExpoRefusal(typeof code === "string" && /^[A-Z_]{1,60}$/.test(code) ? code : "HTTP 400");
    }
    if (response.status !== 200) throw new Error(`Expo answered ${response.status}`);
    const { data } = await response.json() as { data?: unknown };
    // For a request of one message Expo may answer with the ticket itself instead of a list.
    const tickets = Array.isArray(data) ? data : [data];
    if (tickets.length !== messages.length || tickets.some(ticket => ticket === null || typeof ticket !== "object")) {
      throw new Error("Expo's answer does not match the request");
    }
    return tickets as ExpoTicket[];
  }

  /**
   * Runs a round every `everyMs`, and asks for receipts every minute. Returns a function that stops both; its
   * promise resolves once what is under way is done: a round cut off after Expo's answer would be sent again.
   */
  start(everyMs: number, receiptsEveryMs = 60_000): () => Promise<unknown> {
    let sending: Promise<unknown> = Promise.resolve(), asking: Promise<unknown> = Promise.resolve();
    const timers = [setInterval(() => { if (!this.#running) sending = this.round(); }, everyMs),
      setInterval(() => { if (!this.#asking) asking = this.receipts(); }, receiptsEveryMs)];
    for (const timer of timers) timer.unref();
    return () => { for (const timer of timers) clearInterval(timer); return Promise.all([sending, asking]); };
  }
}
