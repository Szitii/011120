/**
 * Writes src/settings/licences.json: whose software the app is made of, and the words that have to come with every
 * copy of it. Run it after the dependencies have changed (npm run licences); test/licences.test.ts notices when it was
 * not. A licence outside ALLOWED stops it: ADR-0005 wants a person's decision first.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ALLOWED = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "Unlicense", "CC0-1.0", "BlueOak-1.0.0", "Python-2.0", "CC-BY-4.0"]);
/** Used while building only. MPL asks for its own changed files back, and nothing of it is changed. */
const MPL_TOOL = /^lightningcss(?:-|$)/;

export interface Licences {
  /** Every paragraph once. */
  paragraphs: string[];
  /** Packages with the same words. No paragraphs: the package brings no licence file, only the name of the licence. */
  groups: { licence: string; packages: string[]; text: number[] }[];
}
interface Locked { version?: string; license?: string; dev?: boolean; link?: boolean; os?: string[]; cpu?: string[] }

/** "(MIT OR GPL-2.0)" leaves the choice to us, "MIT AND BSD-3-Clause" does not. Both in one is for a person to read. */
export function isAllowed(name: string, licence: string | undefined): boolean {
  if (!licence || (/ OR /.test(licence) && / AND /.test(licence))) return false;
  return licence.replace(/[()]/g, "").split(/ OR /).some(choice => choice.split(/ AND /).every(one =>
    ALLOWED.has(one.trim()) || (one.trim() === "MPL-2.0" && MPL_TOOL.test(name))));
}

/** What is installed besides the tools for developing. Programs for one kind of computer (`os`) only run where the app is built. */
export function lockedPackages(lock: { packages: Record<string, Locked> }) {
  return Object.entries(lock.packages).flatMap(([folder, { version, license, dev, link, os, cpu }]) =>
    !folder || dev || link || os || cpu ? [] : [{ folder, name: folder.slice(folder.lastIndexOf("node_modules/") + 13), version, license }]);
}

function paragraphsOf(folder: string): string[] {
  const files = readdirSync(folder, { withFileTypes: true }).filter(file => file.isFile() && /^(?:licen[cs]e|copying|notice)(?:[-_.]|$)/i.test(file.name));
  return files.map(file => file.name).sort().flatMap(file => readFileSync(`${folder}/${file}`, "utf8").split(/\r?\n[ \t]*\r?\n/))
    // The line breaks of an 80-column file, and its rulers, only get in the way on a phone.
    .map(paragraph => paragraph.replace(/\s+/g, " ").trim()).filter(paragraph => /[\p{L}\p{N}]/u.test(paragraph));
}

/** Where its source lives; packages of one repository share its licence file, and not every one of them brings it along. */
function sourceOf(folder: string): string | undefined {
  const { repository } = JSON.parse(readFileSync(`${folder}/package.json`, "utf8")) as { repository?: string | { url?: string } };
  const url = typeof repository === "string" ? repository : repository?.url;
  return /(?:github\.com[/:]|^)([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[#/].*)?$/.exec(url ?? "")?.[1]?.toLowerCase();
}

function collect(root: string): Licences {
  const found = lockedPackages(JSON.parse(readFileSync(`${root}/package-lock.json`, "utf8"))).map(({ folder, name, version, license }) => {
    if (!isAllowed(name, license)) throw new Error(`${name}: licence ${license ?? "unknown"} is not on the list`);
    if (!existsSync(`${root}/${folder}`)) throw new Error(`${folder} is not installed. Run npm ci first.`);
    return { label: `${name} ${version}`, licence: license!, source: sourceOf(`${root}/${folder}`), words: paragraphsOf(`${root}/${folder}`) };
  });
  const bySource = new Map(found.flatMap(({ source, licence, words }) => source && words.length ? [[`${source} ${licence}`, words] as const] : []));
  const paragraphs = new Map<string, number>();
  const groups = new Map<string, Licences["groups"][number]>();
  for (const { label, licence, source, words } of found) {
    const text = (words.length ? words : bySource.get(`${source} ${licence}`) ?? []).map(paragraph => {
      if (!paragraphs.has(paragraph)) paragraphs.set(paragraph, paragraphs.size);
      return paragraphs.get(paragraph)!;
    });
    const key = JSON.stringify([licence, text]);
    const group = groups.get(key) ?? { licence, packages: [], text };
    groups.set(key, group);
    if (!group.packages.includes(label)) group.packages.push(label);
  }
  const all = [...groups.values()].sort((a, b) => b.packages.length - a.packages.length);
  return { paragraphs: [...paragraphs.keys()], groups: [...all.filter(group => group.text.length), ...all.filter(group => !group.text.length)] };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
  const found = collect(root);
  writeFileSync(`${root}/src/settings/licences.json`, `${JSON.stringify(found, null, 1).replace(/\[\s+([\d,\s]+?)\s+\]/g, (_, list: string) => `[${list.replace(/\s+/g, "")}]`)}\n`);
  console.log(`${found.groups.reduce((sum, group) => sum + group.packages.length, 0)} packages, ${found.groups.length} texts`);
}
