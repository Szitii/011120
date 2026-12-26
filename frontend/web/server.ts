/**
 * Serves the web version (npm run export:web:ci) and nothing else: no dependencies, no state, no secrets.
 *   node --experimental-strip-types web/server.ts <folder>
 * PORT (8080) and HOST (0.0.0.0) say where; WEB_CONNECT names the origins the app talks to, its API and
 * its Supabase project, separated by spaces: the page may call no others (contentPolicy).
 * With --compress it only writes a .br file next to every file worth it, for the image to be built with.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".ttf": "font/ttf",
};
const COMPRESSED = new Set([".html", ".js", ".css", ".json", ".webmanifest", ".ttf"]);

/**
 * What the page may load and call. Scripts come from here only, none written into the page: text somebody
 * posts can never run, and whatever runs can talk to nobody but the app's own servers. Styles written into
 * the page stay allowed, React Native for the web makes them as it draws; so do a frame and a base address
 * of its own, which the pictures of a chat and of the home are drawn from.
 */
export function contentPolicy(connect: readonly string[]): string {
  const origins = connect.map(address => new URL(address).origin).join(" ");
  return [
    "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self' data:",
    `img-src 'self' data: blob: ${origins}`, "media-src 'self' data: blob:", `connect-src 'self' data: blob: ${origins}`,
    "manifest-src 'self'", "frame-src 'self'", "base-uri 'self'", "form-action 'none'", "frame-ancestors 'none'",
  ].join("; ");
}

export function createWebServer(folder: string, connect: readonly string[]): Server {
  const always = {
    "content-security-policy": contentPolicy(connect),
    "strict-transport-security": "max-age=31536000",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "x-robots-tag": "noindex, nofollow, noarchive",
    "referrer-policy": "no-referrer",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "permissions-policy": "camera=(self), microphone=(self), clipboard-read=(self), clipboard-write=(self), geolocation=(), payment=(), usb=()",
  };
  // Everything there is, read once: a request can only name one of these, never a path on the disk.
  const files = new Map(readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => path.join(entry.parentPath, entry.name)).map(file => {
      const body = readFileSync(file), name = `/${path.relative(folder, file).split(path.sep).join("/")}`;
      return [name, { body, type: TYPES[path.extname(name)], etag: `"${createHash("sha256").update(body).digest("base64url").slice(0, 22)}"` }] as const;
    }));
  const page = files.get("/index.html");
  if (page === undefined) throw new Error(`No index.html in ${folder}: export the web version first.`);

  // Longer than the proxy in front keeps a connection it may use again: it must never send a request into one just closed.
  return createServer({ keepAliveTimeout: 120_000 }, (request, response) => {
    const send = (status: number, headers: Record<string, string | number>, body: string | Buffer = "") => {
      response.writeHead(status, { ...always, ...(status === 304 ? {} : { "content-length": Buffer.byteLength(body) }), ...headers });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    if (request.method !== "GET" && request.method !== "HEAD") return send(405, { allow: "GET, HEAD" });
    let name: string;
    try { name = decodeURIComponent((request.url ?? "/").split(/[?#]/, 1)[0]!); }
    catch { return send(400, {}); }
    if (name === "/healthz") return send(200, { "content-type": "text/plain", "cache-control": "no-store" }, "ok");
    // The app has one page; an address without a file name (an old bookmark, a typo) opens it.
    const found = files.get(name) ?? (path.extname(name) === "" ? page : undefined);
    if (found === undefined || found.type === undefined) return send(404, { "content-type": "text/plain", "cache-control": "no-store" }, "Not found");
    const headers = {
      "content-type": found.type, etag: found.etag, vary: "accept-encoding",
      // Exported files carry a hash of what is in them; the rest may be another one after the next deploy.
      "cache-control": /^\/(?:_expo\/static|assets)\//.test(name) ? "public, max-age=31536000, immutable" : "no-cache",
    };
    if (request.headers["if-none-match"] === found.etag) return send(304, headers);
    const compressed = /\bbr\b/.test(String(request.headers["accept-encoding"])) ? files.get(`${found === page ? "/index.html" : name}.br`) : undefined;
    return compressed ? send(200, { ...headers, "content-encoding": "br" }, compressed.body) : send(200, headers, found.body);
  });
}

function compress(folder: string) {
  for (const name of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
    if (!COMPRESSED.has(path.extname(name))) continue;
    const body = readFileSync(path.join(folder, name));
    writeFileSync(path.join(folder, `${name}.br`), brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: body.length } }));
  }
}

const script = process.argv[1];
if (script !== undefined && path.resolve(script) === fileURLToPath(import.meta.url)) {
  const [folder] = process.argv.slice(2).filter(argument => !argument.startsWith("--"));
  if (folder === undefined) throw new Error("Usage: node --experimental-strip-types web/server.ts <folder> [--compress]");
  if (process.argv.includes("--compress")) compress(folder);
  else {
    const connect = (process.env.WEB_CONNECT ?? "").split(/\s+/).filter(Boolean);
    if (connect.length === 0) throw new Error("Set WEB_CONNECT to the addresses of the API and Supabase.");
    const server = createWebServer(folder, connect);
    server.listen(Number(process.env.PORT ?? 8080), process.env.HOST ?? "0.0.0.0");
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { server.close(); server.closeAllConnections(); });
  }
}
