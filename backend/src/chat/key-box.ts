/**
 * Seals a platform model key that an operator types into the admin console, so that only the API
 * server can open it: the console can put a key in, and neither it, the database nor a backup can
 * take one out.
 *
 * The API server's half is made from CONNECTION_SECRET_KEY (no further secret to keep): an X25519
 * key pair whose public half it writes into the database. The console seals with that public half
 * and a key pair made for this one value (ECDH, then HKDF-SHA256, then AES-256-GCM). The key's name
 * goes into the derivation, so a sealed value copied to another name does not open.
 * Format: k1.<sender's public half>.<iv>.<tag>.<ciphertext>, base64url.
 */
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes,
  type KeyObject } from "node:crypto";

/** The fixed DER headers of an X25519 private key (PKCS #8) and public key (SPKI); the 32 key bytes follow. */
const PKCS8 = Buffer.from("302e020100300506032b656e04220420", "hex");
const SPKI = Buffer.from("302a300506032b656e032100", "hex");

const publicKey = (raw: Buffer): KeyObject => createPublicKey({ key: Buffer.concat([SPKI, raw]), format: "der", type: "spki" });
const rawPublic = (key: KeyObject): Buffer => key.export({ format: "der", type: "spki" }).subarray(SPKI.length);
/** The AES key of one sealed value. */
const valueKey = (shared: Buffer, sender: Buffer, receiver: Buffer, name: string): Buffer =>
  Buffer.from(hkdfSync("sha256", shared, Buffer.concat([sender, receiver]), `model-key/v1/${name}`, 32));

/** The console's side: seals `plain` for the API server whose public half is `box`. */
export function sealModelKey(box: string, name: string, plain: string): string {
  const receiver = Buffer.from(box, "base64url");
  if (receiver.length !== 32) throw new Error("Unknown key box.");
  const once = generateKeyPairSync("x25519");
  const sender = rawPublic(once.publicKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm",
    valueKey(diffieHellman({ privateKey: once.privateKey, publicKey: publicKey(receiver) }), sender, receiver, name), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["k1", sender, iv, cipher.getAuthTag(), data].map(part => (typeof part === "string" ? part : part.toString("base64url"))).join(".");
}

/** The API server's side. */
export class KeyBox {
  readonly #private: KeyObject;
  /** What the console seals with. */
  readonly publicKey: string;

  constructor(serverKey: Buffer) {
    if (serverKey.length !== 32) throw new Error("CONNECTION_SECRET_KEY must be 32 bytes in base64.");
    const seed = Buffer.from(hkdfSync("sha256", serverKey, Buffer.alloc(0), "model-key-box/v1", 32));
    this.#private = createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: "der", type: "pkcs8" });
    this.publicKey = rawPublic(createPublicKey(this.#private)).toString("base64url");
  }

  /** The box from CONNECTION_SECRET_KEY; undefined when it is not set (keys then come from the environment only). */
  static fromEnv(env: Readonly<Record<string, string | undefined>> = process.env): KeyBox | undefined {
    const value = env.CONNECTION_SECRET_KEY?.trim();
    return value ? new KeyBox(Buffer.from(value, "base64")) : undefined;
  }

  /** Throws when the value was not sealed for this server under this name. */
  open(sealed: string, name: string): string {
    const [version, sender, iv, tag, data, ...rest] = sealed.split(".").map((part, i) => (i === 0 ? part : Buffer.from(part, "base64url")));
    if (version !== "k1" || !Buffer.isBuffer(sender) || sender.length !== 32 || !Buffer.isBuffer(iv) || !Buffer.isBuffer(tag)
      || !Buffer.isBuffer(data) || rest.length > 0) throw new Error("Unknown sealed key.");
    const receiver = Buffer.from(this.publicKey, "base64url");
    const decipher = createDecipheriv("aes-256-gcm",
      valueKey(diffieHellman({ privateKey: this.#private, publicKey: publicKey(sender) }), sender, receiver, name), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  }
}
