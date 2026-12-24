#!/usr/bin/env node
/**
 * The local connector (openclaw/) runs without the rest of the repository, but it checks what an
 * Agent says with the platform's own rules. So it carries a copy of them: backend/src/chat/safety.ts
 * and whatever that file needs, as plain JavaScript under openclaw/platform/.
 *
 * Run this after a change to those files: node connectors/copy-platform.mjs
 * (backend/test/connector-copy.test.ts fails while the copy is not the same.)
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, "../backend/src");
export const target = join(here, "openclaw/platform");

/** Path under platform/ → text of the file, for safety.ts and everything it imports. */
export function copies() {
  const files = new Map();
  const add = path => {
    const name = relative(source, path).replaceAll("\\", "/");
    if (files.has(name)) return;
    if (name.startsWith("..")) throw new Error(`${path} is outside backend/src: the connector cannot carry it.`);
    files.set(name, "");
    const code = stripTypeScriptTypes(readFileSync(path, "utf8")).replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trimStart();
    for (const [, specifier] of code.matchAll(/\bfrom "(\.[^"]+\.ts)"/g)) add(resolve(dirname(path), specifier));
    files.set(name, `// Copied from backend/src/${name} by connectors/copy-platform.mjs. Change it there.\n${code.replace(/(\bfrom "\.[^"]+)\.ts"/g, '$1.mjs"')}`);
  };
  add(join(source, "chat/safety.ts"));
  return new Map([...files].map(([name, text]) => [name.replace(/\.ts$/, ".mjs"), text]));
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  rmSync(target, { recursive: true, force: true });
  for (const [name, text] of copies()) {
    mkdirSync(dirname(join(target, name)), { recursive: true });
    writeFileSync(join(target, name), text);
  }
}
