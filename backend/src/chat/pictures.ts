/**
 * Fetching a chat picture so a model can look at it.
 *
 * No server holds a Storage key. A picture is read with the Owner's own sign-in, the one of the
 * request that started the Companion's turn, under the same Storage rule as the app (one's own
 * chat pictures, migration 0086). So a turn no request started (a reminder, writing first) fetches
 * nothing: it reads the descriptions that are already there.
 */
import type { Picture } from "./port.ts";

/**
 * Gets a chat picture by its path ("chat/<uuid>.jpg"). null: there is no picture to be had under
 * that name (the file is gone, or it is not a picture a model takes). Rejects when it could not be
 * fetched this time (Storage down or slow, the sign-in no longer good): it may be there next time.
 */
export type Pictures = (path: string) => Promise<Picture | null>;

/**
 * Deletes chat pictures that are on no message any more (a recalled message's), and the avatar of a
 * Companion just deleted, with the Owner's own sign-in, under the Storage rules of 0086 and 0082 (one's
 * own files, on no message and nobody's avatar). Rejects when Storage did not take the request; a file
 * that is already gone is no failure.
 */
export type DropPictures = (paths: readonly string[]) => Promise<void>;

const PATH = /^chat\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](jpg|png|webp)$/;
const DROPPABLE = /^(chat|avatar)\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](jpg|png|webp)$/;
/** The bucket takes files of 1 MB. */
const MAX_BYTES = 1_048_576;
const TIMEOUT_MS = 10_000;

/** What the bytes are, read from the bytes themselves (never from the name or a header). */
export function pictureType(bytes: Uint8Array): Picture["mime"] | null {
  const starts = (at: number, ...head: number[]) => head.every((byte, i) => bytes[at + i] === byte);
  if (starts(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

/** Pictures from the project's Storage, read as the Owner whose sign-in token this is. */
export function storagePictures(project: URL, publishableKey: string, bearerToken: string, get: typeof fetch = fetch): Pictures {
  return async path => {
    if (!PATH.test(path)) return null;
    const response = await get(new URL(`/storage/v1/object/authenticated/media/${path}`, project),
      { headers: { apikey: publishableKey, authorization: `Bearer ${bearerToken}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) {
      // Storage answers 400 for everything it will not serve and says which in the body: "404" is a
      // file that is not there (or not this Owner's). Anything else may pass.
      const said = await response.json().catch(() => undefined) as { statusCode?: unknown } | undefined;
      if (response.status === 404 || String(said?.statusCode) === "404") return null;
      throw new Error(`Storage answered ${response.status}.`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const mime = bytes.length > MAX_BYTES ? null : pictureType(bytes);
    return mime === null ? null : { mime, base64: Buffer.from(bytes).toString("base64") };
  };
}

/** Deletes the Owner's files from the project's Storage (the bulk delete the app's Storage client uses). */
export function storageDropPictures(project: URL, publishableKey: string, bearerToken: string, send: typeof fetch = fetch): DropPictures {
  return async paths => {
    const names = paths.filter(path => DROPPABLE.test(path));
    if (names.length === 0) return;
    const response = await send(new URL("/storage/v1/object/media", project), {
      method: "DELETE",
      headers: { apikey: publishableKey, authorization: `Bearer ${bearerToken}`, "content-type": "application/json" },
      body: JSON.stringify({ prefixes: names }), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Storage answered ${response.status}.`);
  };
}
