/**
 * Who may use whom in backend/src (docs/design/ARCHITECTURE.md): read from the imports. Only what is loaded when the
 * server runs counts (an `import type` is not, while `import { type A }` still loads the file), except where it says otherwise.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { test } from "node:test";

const SRC = new URL("../src/", import.meta.url);
const files = (readdirSync(SRC, { recursive: true }) as string[]).map(name => name.replaceAll("\\", "/")).filter(name => name.endsWith(".ts"));
const graphOf = (imports: RegExp) => new Map(files.map(file => [file, [...readFileSync(new URL(file, SRC), "utf8").matchAll(imports)]
  .map(([, from]) => posix.join(posix.dirname(file), from!)).filter(to => !to.startsWith(".."))]));
const graph = graphOf(/^(?:import|export)\s+(?!type\b)(?:[^;"']*?\s*from\s*)?"(\.[^"]+)";/gm);
/** With the types a file only names: `import type`, and `import("…")` in the middle of one. */
const named = graphOf(/(?:^(?:import|export)\s[^;"']*?|\bimport\()"(\.[^"]+)"/gm);
const moduleOf = (file: string): string => file.includes("/") ? file.split("/")[0]! : "";
const users = (of: string): string[] => [...new Set([...named].filter(([, to]) => to.some(file => moduleOf(file) === of)).map(([file]) => moduleOf(file)))].filter(name => name !== of).sort();

/** The groups whose members all reach each other. */
function rings(edges: ReadonlyMap<string, readonly string[]>): string[][] {
  const reach = (from: string): Set<string> => {
    const seen = new Set<string>(), next = [...edges.get(from) ?? []];
    for (let at = next.pop(); at !== undefined; at = next.pop()) if (!seen.has(at)) { seen.add(at); next.push(...edges.get(at) ?? []); }
    return seen;
  };
  const reached = new Map([...edges.keys()].map(name => [name, reach(name)]));
  const found = [...edges.keys()].filter(name => reached.get(name)!.has(name)).map(name => [...reached.get(name)!].filter(other => reached.get(other)?.has(name)).sort().join(" "));
  return [...new Set(found)].sort().map(ring => ring.split(" "));
}

test("no file of the server needs itself, however far round", () => {
  assert.ok(graph.size > 100 && graph.get("http/mvp-api.ts")!.includes("http/routes.ts"), "the imports were read");
  assert.deepEqual(rings(graph), []);
});

test("the modules use each other one way, but for two small rings", () => {
  const modules = new Map<string, string[]>();
  for (const [file, to] of graph) modules.set(moduleOf(file), [...modules.get(moduleOf(file)) ?? [], ...to.map(moduleOf).filter(name => name !== moduleOf(file))]);
  // An import's routes read chat exports, whose reader uses the import's checks; a toolbox tells the chat which tool was used.
  assert.deepEqual(rings(modules), [["chat", "tools"], ["chat-log", "companion-import", "content"]]);
});

test("base stands under everything; http and admin are on top, and nobody even names a type of theirs", () => {
  assert.deepEqual(files.filter(file => moduleOf(file) === "base").flatMap(file => graph.get(file)!).filter(to => moduleOf(to) !== "base"), []);
  assert.deepEqual(users("http"), ["dev"]);
  assert.deepEqual(users("admin"), []);
});
