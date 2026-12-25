/**
 * Are the answers the database suites got what contracts/openapi says they are? The answers are
 * jsonb from SQL functions and pass through the server untyped, so nothing else notices when a
 * migration drops a field, or answers null where the contract has a string.
 *
 *   node --experimental-strip-types backend/scripts/check-answers.ts <openapi.json> <answers.jsonl>
 *
 * mobile-dev-gates.sh runs it. The JSON is contracts/openapi/v0.yaml with everything it refers to
 * (npm run bundle:openapi); the answers are what record-answers.ts wrote.
 */
import { readFileSync } from "node:fs";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Schema = Record<string, any>;
interface Answer { method: string; path: string; status: number; body: Json }

/** The words of a schema this file knows; another one stops it, rather than letting an answer through unchecked. */
const SAID = new Set(["$ref", "allOf", "oneOf", "anyOf", "type", "const", "enum", "required", "properties", "additionalProperties", "items", "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems", "pattern"]);
const FOR_PEOPLE = new Set(["description", "title", "format", "default", "example", "examples", "deprecated", "readOnly", "writeOnly", "discriminator", "uniqueItems", "contentEncoding", "contentMediaType"]);

const kindOf = (value: Json) => value === null ? "null" : Array.isArray(value) ? "array" : Number.isInteger(value) ? "integer" : typeof value;
const at = (root: Schema, ref: string) => ref.split("/").slice(1).reduce((node, key) => node?.[key.replaceAll("~1", "/").replaceAll("~0", "~")], root);

/** What about the value is not as all of the schemas say, a line each. `whole`: a field none of them has is wrong too. */
export function mismatches(root: Schema, schemas: readonly Schema[], value: Json, where = "", whole = true): string[] {
  const wrong: string[] = [], say = (what: string) => wrong.push(`${where || "the answer"} ${what}`), parts: Schema[] = [], rest = [...schemas];
  for (let schema = rest.pop(); schema !== undefined; schema = rest.pop()) {
    for (const word of Object.keys(schema)) if (!SAID.has(word) && !FOR_PEOPLE.has(word) && !word.startsWith("x-")) throw new Error(`check-answers.ts does not know "${word}" (${where})`);
    if (schema.$ref !== undefined) {
      const target = at(root, schema.$ref as string);
      if (target === undefined) throw new Error(`${schema.$ref} leads nowhere`);
      rest.push(target);
    }
    rest.push(...schema.allOf ?? []);
    for (const ways of [schema.oneOf, schema.anyOf] as (Schema[] | undefined)[]) {
      // The one that fits; when none does, the one that is nearest says what is wrong.
      if (ways !== undefined) rest.push(ways.map(way => ({ way, wrong: mismatches(root, [way], value, where, false).length })).sort((a, b) => a.wrong - b.wrong)[0]!.way);
    }
    parts.push(schema);
  }
  const kind = kindOf(value), size = typeof value === "string" ? [...value].length : Array.isArray(value) ? value.length : Number(value);
  for (const part of parts) {
    const kinds = part.type === undefined ? [kind] : [part.type].flat() as string[];
    if (!kinds.includes(kind) && !(kind === "integer" && kinds.includes("number"))) say(`is ${kind}, the contract says ${kinds.join(" or ")}`);
    if (part.const !== undefined && part.const !== value) say(`is ${JSON.stringify(value)}, the contract says ${JSON.stringify(part.const)}`);
    if (part.enum !== undefined && !(part.enum as Json[]).includes(value)) say(`is ${JSON.stringify(value)}, the contract says one of ${JSON.stringify(part.enum)}`);
    const [least, most] = kind === "string" ? [part.minLength, part.maxLength] : kind === "array" ? [part.minItems, part.maxItems] : kind === "integer" || kind === "number" ? [part.minimum, part.maximum] : [];
    if (size < least || size > most) say(`is ${size} (long), the contract says ${least ?? ""}–${most ?? ""}`);
    if (typeof value === "string" && part.pattern !== undefined && !new RegExp(part.pattern as string, "u").test(value)) say(`is ${JSON.stringify(value)}, the contract says ${part.pattern}`);
  }
  if (Array.isArray(value)) {
    const items = parts.flatMap(part => part.items ?? []);
    if (items.length > 0) value.forEach(item => wrong.push(...mismatches(root, items, item, `${where}[]`, whole)));
  } else if (typeof value === "object" && value !== null) {
    for (const name of new Set(parts.flatMap(part => part.required ?? []))) if (!(name in value)) say(`has no ${name}, which the contract requires`);
    const open = parts.filter(part => typeof part.additionalProperties === "object").map(part => part.additionalProperties as Schema);
    const anything = open.length > 0 || parts.some(part => part.additionalProperties === true) || !parts.some(part => part.properties !== undefined);
    for (const [name, field] of Object.entries(value)) {
      const known = parts.flatMap(part => part.properties?.[name] ?? []);
      if (known.length > 0 || open.length > 0) wrong.push(...mismatches(root, known.length > 0 ? known : open, field, `${where}.${name}`, whole));
      else if (whole && !anything) say(`has ${name}, which is not in the contract`);
    }
  }
  return wrong;
}

export function check(root: Schema, answers: readonly Answer[]): { problems: string[]; asked: Set<string>; operations: string[] } {
  const problems = new Map<string, number>(), asked = new Set<string>();
  // A path may say that it is not under /v0 (servers).
  const paths = Object.keys(root.paths).map(path => ({ path, is: new RegExp(`^${((root.paths[path].servers ?? root.servers)[0].url as string).replace(/\/$/, "")}${path.replace(/[.:]/g, "\\$&").replace(/\{[^}]+\}/g, "[^/]+")}/?$`), names: path.split("{").length }))
    .sort((a, b) => a.names - b.names);
  for (const { method, path, status, body } of answers) {
    if (status >= 300) continue;
    const found = paths.find(p => p.is.test(path) && root.paths[p.path][method.toLowerCase()] !== undefined);
    const name = `${method} ${found?.path ?? path.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "{id}")}`, note = (what: string) => problems.set(`${name}: ${what}`, (problems.get(`${name}: ${what}`) ?? 0) + 1);
    if (found === undefined) { note("is not in contracts/openapi/v0.yaml"); continue; }
    asked.add(name);
    const described = root.paths[found.path][method.toLowerCase()].responses[status], response = described?.$ref === undefined ? described : at(root, described.$ref as string);
    const schema = response?.content?.["application/json"]?.schema as Schema | undefined;
    if (schema === undefined) { note(`answers ${status} with a body the contract does not describe`); continue; }
    for (const wrong of new Set(mismatches(root, [schema], body))) note(wrong);
  }
  const operations = Object.entries(root.paths as Record<string, Schema>).flatMap(([path, item]) => Object.keys(item).filter(m => /^(get|put|post|patch|delete)$/.test(m)).map(m => `${m.toUpperCase()} ${path}`));
  return { problems: [...problems].map(([what, times]) => `${what} (${times})`).sort(), asked, operations };
}

if (import.meta.main) {
  const [contract, recorded] = process.argv.slice(2);
  if (contract === undefined || recorded === undefined) throw new Error("check-answers.ts <openapi.json> <answers.jsonl>");
  const answers = readFileSync(recorded, "utf8").trim().split("\n").map(line => JSON.parse(line) as Answer);
  const { problems, asked, operations } = check(JSON.parse(readFileSync(contract, "utf8")) as Schema, answers);
  if (problems.length > 0) {
    console.error(`服务器的回答和 contracts/openapi 对不上，${problems.length} 处。是接口改了就改约定，是数据库函数漏了就改函数：\n${problems.map(p => `  ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`Contract check: ${answers.length} answers of ${asked.size} of ${operations.length} operations are as contracts/openapi says`);
  const silent = operations.filter(operation => !asked.has(operation));
  if (silent.length > 0) console.log(`No suite got an answer from: ${silent.join(", ")}`);
}
