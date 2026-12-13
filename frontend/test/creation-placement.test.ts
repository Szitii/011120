import test from "node:test";
import assert from "node:assert/strict";
import { appearanceHint, isAppearanceWork } from "../src/community/creation.ts";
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
