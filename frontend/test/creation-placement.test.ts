import test from "node:test";
import assert from "node:assert/strict";
import { appearanceHint, isAppearanceWork, singleColumnPlaza } from "../src/community/creation.ts";
import type { PostMedia } from "../../contracts/community.ts";

test("广场只收公开、含封面且话题匹配的外观，帖子话题以服务端为准", () => {
  const post = { visibility: "PUBLIC" as const, media: [{ path: "cover" } as PostMedia], body: "#外观分享" };
  assert.ok(isAppearanceWork(post));
  for (const visibility of ["FOLLOWERS", "PRIVATE"] as const) {
    assert.equal(isAppearanceWork({ ...post, visibility }), false);
    assert.match(appearanceHint(post.body, visibility, 1, true)!, /不进入/);
  }
  for (const topic of ["晒小家", "小家求助", "小家教程", "外观分享求助"]) {
    assert.equal(isAppearanceWork({ ...post, topics: [topic] }), false);
  }
  assert.equal(isAppearanceWork({ ...post, media: [] }), false);
  assert.equal(isAppearanceWork({ ...post, topics: [] }), false);
});

test("发帖提示覆盖移除标签、纯文字、超出五个话题和公开封面", () => {
  assert.equal(appearanceHint("日常", "PUBLIC", 1, false), undefined);
  assert.match(appearanceHint("日常", "PUBLIC", 1, true)!, /普通动态/);
  assert.match(appearanceHint("#外观分享", "PUBLIC", 0, true)!, /有图/);
  assert.match(appearanceHint("#甲 #乙 #丙 #丁 #戊 #外观分享", "PUBLIC", 1, true)!, /前移/);
  assert.match(appearanceHint("#外观分享", "PUBLIC", 1, true)!, /封面/);
});

test("外观分页跳过纯文字页、更新重复作品并拒绝循环游标", async () => {
  const { mergePlazaPage } = await import("../src/community/creation.ts");
  const empty = mergePlazaPage<{ id: string; title: string }>(undefined, { items: [], nextCursor: "1" });
  const first = mergePlazaPage(empty, { items: [{ id: "a", title: "旧" }], nextCursor: "2" });
  assert.throws(() => mergePlazaPage(first, { items: [], nextCursor: "1" }));
  const end = mergePlazaPage(first, { items: [{ id: "a", title: "新" }], nextCursor: null });
  assert.deepEqual(end.items, [{ id: "a", title: "新" }]);
  assert.equal(end.nextCursor, undefined);
  assert.equal(first.items[0].title, "旧");
});

test("固定种子 1000 次分页混排，封面可见范围和去重结果始终一致", async () => {
  const { mergePlazaPage } = await import("../src/community/creation.ts");
  type Work = { id: string; body: string; visibility: "PUBLIC" | "FOLLOWERS" | "PRIVATE"; media: PostMedia[] };
  let seed = 20261213;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (let round = 0; round < 1000; round++) {
    const expected = new Set<string>();
    let result: import("../src/community/creation.ts").PlazaResults<Work> | undefined;
    for (let page = 0; page < 4; page++) {
      const items = Array.from({ length: 8 }, () => {
        const id = String(random() % 13);
        const visibility = (["PRIVATE", "FOLLOWERS", "PUBLIC"] as const)[random() % 3];
        const body = random() % 5 ? "#外观分享" : "#晒小家";
        const media = random() % 7 ? [{ path: "cover" } as PostMedia] : [];
        if (visibility === "PUBLIC" && body === "#外观分享" && media.length) expected.add(id);
        else expected.delete(id);
        return { id, visibility, body, media };
      });
      result = mergePlazaPage<Work>(result, { items, nextCursor: String(page) }, isAppearanceWork);
      assert.deepEqual(result.items.map(item => item.id), [...expected]);
    }
  }
});

test("后页收回同一作品的公开权限时立即移除旧封面", async () => {
  const { mergePlazaPage } = await import("../src/community/creation.ts");
  const work = { id: "a", body: "#外观分享", visibility: "PUBLIC" as const, media: [{ path: "cover" } as PostMedia] };
  const first = mergePlazaPage(undefined, { items: [work] }, isAppearanceWork);
  const second = mergePlazaPage<typeof work | (Omit<typeof work, "visibility"> & { visibility: "PRIVATE" })>(
    first, { items: [{ ...work, visibility: "PRIVATE" }] }, isAppearanceWork);
  assert.equal(first.items.length, 1);
  assert.equal(second.items.length, 0);
});

test("创作广场与独立技能页在窄屏和大字号下使用同一单列阈值", () => {
  assert.equal(singleColumnPlaza(320, 1), true);
  assert.equal(singleColumnPlaza(390, 1.3), true);
  assert.equal(singleColumnPlaza(345, 1), false);
  assert.equal(singleColumnPlaza(430, 1), false);
});
