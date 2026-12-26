import assert from "node:assert/strict";
import { test } from "node:test";
import { readPages } from "../src/community/read-pages.ts";

type Row = { id: string; score: number };
const list = Array.from({ length: 6 }, (_, index) => ({ id: String(index), score: index }));
function server(rows: Row[], size = 2) {
  const asked: (string | undefined)[] = [];
  return { asked, read: async (cursor?: string) => {
    asked.push(cursor);
    const from = Number(cursor ?? 0);
    return { items: rows.slice(from, from + size), nextCursor: from + size < rows.length ? String(from + size) : null };
  } };
}
const best = (rows: Row[]) => [...rows].sort((a, b) => b.score - a.score);

test("a list read again as deep as before has its rows where reading page by page had put them", async () => {
  const { read, asked } = server(list);
  const byPage: Row[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 3; page++) {
    const next = await readPages(read, { cursor, arrange: best });
    byPage.push(...next.items);
    cursor = next.nextCursor ?? undefined;
  }
  const again = await readPages(read, { depth: 3, arrange: best });
  assert.deepEqual(again.items, byPage);
  assert.deepEqual(again.items.map(row => row.id), ["1", "0", "3", "2", "5", "4"]);
  assert.deepEqual([again.pages, again.nextCursor], [3, null]);
  assert.deepEqual(asked, [undefined, "2", "4", undefined, "2", "4"]);
});

test("one page unless told otherwise; it stops at the end, when nobody waits any more, and at a cursor that comes round again", async () => {
  const one = server(list);
  assert.deepEqual(await readPages(one.read), { items: list.slice(0, 2), nextCursor: "2", pages: 1 });
  const short = server(list.slice(0, 3));
  assert.equal((await readPages(short.read, { depth: 9 })).pages, 2);
  const left = server(list);
  assert.equal((await readPages(left.read, { depth: 3, current: () => false })).pages, 1);
  let calls = 0;
  const circle = await readPages(async () => ({ items: [{ id: String(calls++) }], nextCursor: "same" }), { depth: 9 });
  assert.deepEqual([circle.pages, circle.nextCursor], [2, null]);
});
