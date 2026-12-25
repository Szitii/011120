import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";

const at = (file: string) => new URL("../" + file, import.meta.url);
const text = (file: string) => readFileSync(at(file), "utf8");

/** Where the parts of a page go when it is cut up: files, or folders with everything in them. Those not there yet are left out. */
const PARTS: Record<string, readonly string[]> = {
  "src/auth/AccountGate.tsx": ["src/auth/AccountScreen.tsx", "src/auth/BrandMark.tsx"],
  "src/chat/ChatScreen.tsx": ["src/chat/screen"],
};

/** A page and its parts as one text: what a test says about the page holds wherever its lines live. */
export function screen(file: string): string {
  return [file, ...(PARTS[file] ?? []).filter(part => existsSync(at(part)))].map(part => statSync(at(part)).isDirectory()
    ? readdirSync(at(part), { recursive: true, encoding: "utf8" }).filter(name => /\.tsx?$/.test(name)).sort().map(name => text(`${part}/${name}`)).join("\n")
    : text(part)).join("\n");
}
