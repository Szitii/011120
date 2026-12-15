import assert from "node:assert/strict";
import { test } from "node:test";
import { DraftCapacityError, MAX_SAVED_DRAFTS, draftRepository, type SavedPostDraft } from "../src/community/draftBox.ts";

const options = {
  readPhotos: (value: unknown) => value as SavedPostDraft["photos"],
  readMentions: () => [], allowedVisibilities: ["PUBLIC"] as const, defaultAccountLabel: "用户",
};
function draft(key: string): SavedPostDraft {
  return { id: key, key, text: key, visibility: "PUBLIC", updatedAt: "2026-01-01", accountLabel: "用户",
    mentions: [], photos: [{ localPath: "shared", ext: "jpg", contentType: "image/jpeg" }] };
}
function setup() {
  const disk = new Map<string, string>();
  let fault = "";
  const fail = (name: string) => { if (fault === name) throw new Error(name); };
  const storage = {
    async getItem(key: string) { fail("read:" + key); return disk.get(key) ?? null; },
    async setItem(key: string, value: string) { fail("write:" + key); disk.set(key, value); },
    async removeItem(key: string) { fail("remove:" + key); disk.delete(key); },
  };
  const open = () => draftRepository(storage, "owner", "box", "legacy");
  return { disk, open, repo: open(), inject: (name: string) => { fault = name; } };
}

test("固定种子 1200 组迁移、读取、删除和图片故障，失败不覆盖旧稿", async () => {
  let seed = 0x25b5d54;
  for (let i = 0; i < 1200; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const { repo, disk, inject } = setup();
    const legacy = JSON.stringify(draft(String(seed)));
    const box = JSON.stringify([draft("old")]);
    disk.set("legacy", legacy);
    disk.set("box", box);
    inject(["write:box", "read:legacy", "remove:legacy", "read:box"][seed >>> 30]);
    await assert.rejects(repo.loadDraftBox(options));
    assert.equal(disk.get("legacy"), legacy);
    inject("read:box");
    const before = disk.get("box");
    let removed = false;
    const remove = async () => { removed = true; };
    await assert.rejects(repo.saveDraftToBox(draft("new")));
    await assert.rejects(repo.deleteDraftFromBox(draft("old"), [], remove));
    await assert.rejects(repo.checkpoint(draft("old"), true, remove));
    await assert.rejects(repo.cleanup(draft("old").photos, remove));
    assert.equal(removed, false);
    assert.equal(disk.get("box"), before);
    inject("");
    assert.equal((await repo.loadDraftBox(options)).length, 2);
    assert.equal(disk.has("legacy"), false);
  }
});

test("并发编辑器串行保存，后台发布不覆盖新 v1 或相同 ID 的新版本", async () => {
  const { repo, open, disk } = setup();
  const other = open();
  const old = draft("old");
  await Promise.all([repo.saveDraftToBox(old), other.saveDraftToBox(draft("second"))]);
  assert.equal((await repo.loadDraftBox(options)).length, 2);
  await other.persist(draft("current"));
  const snapshot = disk.get("legacy");
  const removed: string[] = [];
  const remove = async (path: string) => { removed.push(path); };
  await repo.checkpoint(old, true, remove);
  assert.deepEqual(removed, []);
  assert.equal(disk.get("legacy"), snapshot);
  await other.saveDraftToBox({ ...old, key: "new" });
  assert.equal(await repo.checkpoint(old), false);
  assert.equal(await repo.checkpoint(old, true, remove), false);
  assert.equal(await repo.hasRevision({ ...old, key: "new" }), true);
  assert.deepEqual(removed, []);
});

test("损坏的草稿箱禁止读改写，最后一个引用解除后才清理", async () => {
  const { repo, disk } = setup();
  disk.set("box", "invalid");
  await assert.rejects(repo.saveDraftToBox(draft("b")));
  assert.equal(disk.get("box"), "invalid");
  disk.clear();
  const paths: string[] = [];
  const remove = async (path: string) => { paths.push(path); };
  await repo.saveDraftToBox(draft("a"));
  await repo.saveDraftToBox(draft("b"));
  await repo.deleteDraftFromBox(draft("a"), [], remove);
  assert.deepEqual(paths, []);
  await repo.deleteDraftFromBox(draft("b"), [], remove);
  assert.deepEqual(paths, ["shared"]);
});

test("发布预存失败保留活动稿，旧版本释放不得清除新活动稿", async () => {
  const { repo, disk, inject } = setup();
  const first = draft("first");
  await repo.persist(first);
  inject("write:box");
  await assert.rejects(repo.saveDraftToBox(first, true));
  assert.equal(JSON.parse(disk.get("legacy")!).key, first.key);
  inject("");
  assert.equal(await repo.hasRevision(first), false);
  await repo.persist(draft("new"));
  await repo.saveDraftToBox(first, true);
  assert.equal(await repo.hasRevision(first), true);
  assert.equal(JSON.parse(disk.get("legacy")!).key, "new");
  inject("read:box");
  await assert.rejects(repo.hasRevision(first));
});

test("迁移中途退出再进只生成一篇，清理时 v1 不可读则保留图片", async () => {
  const { repo, disk, inject } = setup();
  await repo.persist(draft("first"));
  inject("remove:legacy");
  await assert.rejects(repo.loadDraftBox(options));
  assert.equal(disk.has("legacy"), true);
  inject("");
  const [a, b] = await Promise.all([repo.loadDraftBox(options), repo.loadDraftBox(options)]);
  assert.equal(a.length, 1);
  assert.deepEqual(a, b);
  inject("read:legacy");
  let deleted = false;
  await repo.deleteDraftFromBox(a[0], [], async () => { deleted = true; });
  assert.equal(deleted, false);
});

test("满箱不覆盖旧稿或活动稿，仍可更新原稿", async () => {
  const { disk, repo } = setup();
  const rows = Array.from({ length: MAX_SAVED_DRAFTS }, (_, i) => draft(String(i)));
  disk.set("box", JSON.stringify(rows));
  await repo.persist(draft("new"));
  await assert.rejects(repo.saveDraftToBox(draft("new"), true), DraftCapacityError);
  assert.equal(disk.get("box"), JSON.stringify(rows));
  assert.equal(JSON.parse(disk.get("legacy")!).key, "new");
  const next = await repo.saveDraftToBox({ ...rows[0], text: "修改" });
  assert.equal(next.length, rows.length);
  assert.equal(next[0].text, "修改");
});

test("确认删除期间同一篇草稿已更新，保留新版本及图片", async () => {
  const { repo, open, disk } = setup();
  const old = draft("first");
  await repo.saveDraftToBox(old);
  const newer = { ...old, text: "新内容", key: "revised" };
  await open().saveDraftToBox(newer);
  const before = disk.get("box");
  const removed: string[] = [];
  const remove = async (path: string) => { removed.push(path); };
  const result = await repo.deleteDraftFromBox(old, [], remove);
  assert.equal(result.deleted, false);
  assert.equal(result.rows[0].text, newer.text);
  assert.equal(disk.get("box"), before);
  assert.deepEqual(removed, []);
  assert.equal((await repo.deleteDraftFromBox(newer, [], remove)).deleted, true);
  assert.deepEqual(removed, ["shared"]);
});
