/**
 * How the console looks at a reported image (migration 0091, #137) and at the public pictures nobody
 * has looked at yet (migration 0136).
 *
 * No server holds a Storage key, and an operator gets no read access to the bucket. The console
 * signs in to Supabase as a reviewer account (a sign-in that is no Owner's), the database opens one
 * file to that sign-in for 10 minutes (companion_admin.report_image_open for a held image of a report,
 * picture_open for a public picture), and the console fetches it with the reviewer's token and passes
 * it on to the operator's browser.
 */
import { type ReviewerAccess, ServiceSignIn } from "../storage/service-sign-in.ts";

export interface Picture { readonly type: string; readonly bytes: Buffer }

/** The bucket takes these three (migration 0061) and at most 5 MB. */
const TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 6 * 1024 * 1024;
/** A post's picture, in the folder of the identity that posted it, or an avatar. */
const PATH = /^(?:[0-9a-f-]{36}|avatar)\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/;

export class Reviewer {
  readonly #access: ReviewerAccess;
  readonly #fetch: typeof fetch;
  readonly #signIn: ServiceSignIn;

  constructor(access: ReviewerAccess, fetcher: typeof fetch = fetch, now: () => number = Date.now) {
    this.#access = access;
    this.#fetch = fetcher;
    this.#signIn = new ServiceSignIn(access, fetcher, now);
  }

  /** The reviewer's user id, for the database to open an image to. */
  async id(): Promise<string> {
    return (await this.#signIn.session()).id;
  }

  /** One image the database has just opened to the reviewer. */
  async picture(path: string): Promise<Picture> {
    if (!PATH.test(path)) throw new Error("not a post image or an avatar");
    const { token } = await this.#signIn.session();
    const { url, key } = this.#access;
    const response = await this.#fetch(`${url}/storage/v1/object/authenticated/media/${path}`, {
      headers: { apikey: key, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Storage answered ${response.status}`);
    const type = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!TYPES.has(type)) throw new Error(`not an image: ${type}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_BYTES) throw new Error("image too large");
    return { type, bytes };
  }
}
