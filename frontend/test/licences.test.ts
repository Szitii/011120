import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isAllowed, lockedPackages, type Licences } from "../scripts/licences.ts";

const read = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));

test("the licence page lists what is installed: after a change of dependencies run `npm run licences`", () => {
  const { groups, paragraphs } = read("src/settings/licences.json") as Licences;
  const installed = lockedPackages(read("package-lock.json"));
  assert.ok(installed.length > 100);
  assert.deepEqual([...new Set(groups.flatMap(group => group.packages))].sort(), [...new Set(installed.map(({ name, version }) => `${name} ${version}`))].sort());
  assert.deepEqual(installed.filter(({ name, license }) => !isAllowed(name, license)), []);
  for (const { text } of groups) for (const index of text) assert.ok(paragraphs[index]);
});

test("a licence outside the list of ADR-0005 is refused; of two offered, one is enough", () => {
  for (const licence of ["MIT", "(MIT OR CC0-1.0)", "(BSD-3-Clause OR GPL-2.0)", "(MIT AND Apache-2.0)"]) assert.equal(isAllowed("any", licence), true, licence);
  for (const licence of ["GPL-3.0", "AGPL-3.0-only", "BUSL-1.1", "(MIT AND GPL-2.0)", "(GPL-3.0 AND (MIT OR ISC))", "SEE LICENSE IN LICENSE.md", undefined]) assert.equal(isAllowed("any", licence), false, licence);
  assert.equal(isAllowed("lightningcss-darwin-arm64", "MPL-2.0"), true);
  assert.equal(isAllowed("any", "MPL-2.0"), false);
});

test("tools for developing and programs for the computer that builds the app are left out", () => {
  assert.deepEqual(lockedPackages({ packages: { "": {}, "node_modules/a": { version: "1.0.0", license: "MIT" }, "node_modules/b": { version: "1.0.0", dev: true },
    "node_modules/c": { version: "1.0.0", os: ["linux"] }, "node_modules/a/node_modules/@x/d": { version: "2.0.0", license: "ISC" } } }).map(({ name }) => name), ["a", "@x/d"]);
});
