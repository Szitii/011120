/**
 * The local connector (connectors/openclaw) as the package `npm pack` would make of it, so that an Owner
 * runs it with one command from the App and needs no copy of this repository:
 *   npx --yes --allow-remote=all "<api>/connector-<version>.tgz" "<api>" main
 * (npm 12 takes no package from an address without --allow-remote.) npx keeps what it once fetched from an
 * address and never looks again, so the version is in the address: a new server means a new address. Which
 * version is asked for makes no difference, there is only the one this server was deployed with.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";

export const CONNECTOR_ROUTE = /^\/connector-[\d.]+\.tgz(?:\?|$)/;

const FOLDER = new URL("../../../connectors/openclaw/", import.meta.url);

/** One file of a tar archive (ustar): a head of 512 bytes, then the file, filled up to a multiple of 512. */
function tarred(name: string): Buffer {
  const body = readFileSync(new URL(name, FOLDER)), head = Buffer.alloc(512);
  const octal = (value: number, digits: number) => `${value.toString(8).padStart(digits, "0")}\0`;
  const put = (at: number, text: string) => { head.write(text, at, "latin1"); };
  put(0, `package/${name}`);
  put(100, octal(0o644, 7) + octal(0, 7) + octal(0, 7) + octal(body.length, 11) + octal(0, 11));
  put(148, "        0"); // The checksum counts itself as blanks; then the type, a plain file.
  put(257, "ustar\u000000");
  put(148, octal(head.reduce((sum, byte) => sum + byte, 0), 6));
  return Buffer.concat([head, body, Buffer.alloc(-body.length & 511)]);
}

const { files } = JSON.parse(readFileSync(new URL("package.json", FOLDER), "utf8")) as { files: string[] };
const names = ["package.json", ...files].flatMap(name => !statSync(new URL(name, FOLDER)).isDirectory() ? [name]
  : readdirSync(new URL(name, FOLDER), { recursive: true, encoding: "utf8" }).map(inner => `${name}/${inner.replaceAll("\\", "/")}`)
    .filter(inner => statSync(new URL(inner, FOLDER)).isFile()));

// Read when the server starts: an image without the folder does not start, and CI starts it.
export const CONNECTOR_PACKAGE = gzipSync(Buffer.concat([...names.map(tarred), Buffer.alloc(1024)]));
