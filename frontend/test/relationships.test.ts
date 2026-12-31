import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommunityProfile } from "../../contracts/community.ts";
import type { CommunityClient } from "../src/community/client.ts";
import { relationships } from "../src/community/detailSnapshot.ts";

const viewer = { kind: "OWNER", id: "me" } as const;
const own = (followersCount: number, followingCount = 0) => ({ id: "me", followersCount, followingCount }) as CommunityProfile;

/** Two people on a page, newest first, as the server gives them. */
function world(lists: { followers: string[]; following?: string[] }) {
  const asked: string[] = [];
  const read = (direction: "followers" | "following") => async (_viewer: unknown, cursor?: string) => {
    asked.push(`${direction} ${cursor ?? "start"}`);
    const all = lists[direction] ?? [], from = Number(cursor ?? 0);
    return { items: all.slice(from, from + 2).map(id => ({ actor: { id }, since: "", following: false })),
      nextCursor: from + 2 < all.length ? String(from + 2) : null };
  };
  const client = { followers: read("followers"), following: read("following") } as unknown as CommunityClient;
  return { asked, client, social: relationships(client, viewer) };
}

test("the followers are read on from where the last question stopped, never from the start again", async () => {
  const { asked, client, social } = world({ followers: ["a", "b", "c", "d", "e", "f"] });
  const among = (...ids: string[]) => social.among(client, viewer, "followers", ids).then(found => [...found]);
  assert.deepEqual(await among("c"), ["c"]);
  assert.deepEqual(asked, ["followers start", "followers 2"]);
  assert.deepEqual(await among("a", "d"), ["a", "d"]);
  assert.equal(asked.length, 2);
  assert.deepEqual(await among("stranger"), []);
  assert.deepEqual(asked.slice(2), ["followers 4"]);
  assert.deepEqual(await among("stranger", "f"), ["f"]);
  assert.equal(asked.length, 3, "the end of the list is known");
});

test("the list is asked for again when the number of followers moved, or on a refresh", async () => {
  const lists = { followers: ["a"] };
  const { asked, client, social } = world(lists);
  social.setOwn(own(1));
  await social.among(client, viewer, "followers", ["b"]);
  lists.followers = ["b", "a"];
  social.setOwn(own(1));
  assert.equal((await social.among(client, viewer, "followers", ["b"])).size, 0);
  social.setOwn(own(2));
  assert.equal((await social.among(client, viewer, "followers", ["b"])).size, 1);
  social.forget();
  await social.among(client, viewer, "followers", ["a"]);
  assert.equal(asked.length, 3);
});

test("a follow from here is known at once and does not send the viewer's own list round again", async () => {
  const { asked, client, social } = world({ followers: [], following: ["a", "b", "c"] });
  social.setOwn(own(0, 3));
  assert.deepEqual([...await social.among(client, viewer, "following", ["c", "x"])], ["c"]);
  social.wrote("x", true);
  social.wrote("a", false);
  social.setOwn(own(0, 3));
  assert.deepEqual([...await social.among(client, viewer, "following", ["a", "c", "x"])], ["c", "x"]);
  assert.equal(asked.length, 2);
  assert.equal(social.author({ id: "nobody", displayName: "" })?.following, false);
});

test("a page asked for before a follow does not undo it", async () => {
  let answer!: (page: unknown) => void;
  let calls = 0;
  const client = { followers: async () => ({ items: [], nextCursor: null }), following: () => ++calls === 1
    ? new Promise(resolve => { answer = resolve; }) : Promise.resolve({ items: [], nextCursor: null }) } as unknown as CommunityClient;
  const social = relationships(client, viewer);
  const question = social.among(client, viewer, "following", ["a", "b"]);
  social.wrote("a", false);
  answer({ items: [{ actor: { id: "a" } }], nextCursor: null });
  assert.equal((await question).size, 0);
  assert.equal(calls, 2);
});

test("a server that says who follows whom is asked for the viewer's own list only", async () => {
  const { asked, client, social } = world({ followers: ["a"], following: ["a"] });
  social.setOwn({ ...own(1, 1), followsYou: false });
  social.warm(client, viewer);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(asked, ["following start"]);
  social.heard({ id: "a", following: true, followsYou: true });
  assert.equal(social.followers.has("a"), true);
  social.heard({ id: "a", following: false, followsYou: false });
  assert.deepEqual([social.author({ id: "a", displayName: "" })?.following, social.followers.has("a")], [false, false]);
  social.heard({ id: "a" });
  assert.equal(social.following.get("a"), false, "an older server says nothing: what is known stands");
});

test("a row that was read before a follow shows it, and one the server said nothing about stays silent", () => {
  const { social } = world({ followers: [] });
  const row = { id: "a", following: false }, silent: { id: string; following?: boolean } = { id: "a" };
  assert.equal(social.latest(row), row);
  social.wrote("a", true);
  assert.deepEqual(social.latest(row), { id: "a", following: true });
  assert.equal(social.latest(silent), silent);
});
