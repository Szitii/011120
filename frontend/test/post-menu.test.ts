import assert from "node:assert/strict";
import test from "node:test";
import { commentDangerActions, postMenuActions, savedImagesMessage } from "../src/community/post-menu.ts";

const available = {
  canShare: true, hasBody: true, canSaveImage: true, canShowLikers: true,
  canReport: true, canDelete: false,
};

test("own post menu separates deletion and enables saving only when images exist", () => {
  assert.deepEqual(postMenuActions({ ...available, isOwn: true, canDelete: true }), {
    main: ["share", "copy", "save", "likers"], danger: ["delete"],
  });
  assert.deepEqual(postMenuActions({
    ...available, isOwn: true, canDelete: true, canSaveImage: false, canShowLikers: false,
  }), { main: ["share", "copy"], danger: ["delete"] });
});

test("other post keeps follow outside and includes report, with unavailable actions excluded", () => {
  assert.deepEqual(postMenuActions({ ...available, isOwn: false }), {
    main: ["share", "copy", "likers"], danger: ["report"],
  });
  assert.deepEqual(postMenuActions({
    ...available, isOwn: false, canShare: false, hasBody: false, canReport: false,
  }), { main: ["likers"], danger: [] });
});

test("the author of a post can remove somebody's comment and still report it; one's own is only deleted", () => {
  const others = { canDelete: false, canReport: true };
  assert.deepEqual(commentDangerActions({ ...others, canRemove: true }), ["remove", "report"]);
  assert.deepEqual(commentDangerActions(others), ["report"], "a server before 0.11.0");
  assert.deepEqual(commentDangerActions({ ...others, canDelete: true, canRemove: true }), ["delete"]);
  assert.deepEqual(commentDangerActions({ canDelete: false, canReport: false }), []);
});

test("存图片：存了几张就说几张，一张都没有存下时让人去看相册权限", () => {
  assert.equal(savedImagesMessage(3, 3), "图片已保存到相册");
  assert.equal(savedImagesMessage(1, 3), "已保存 1 张图片，其余图片可稍后重试。");
  assert.match(savedImagesMessage(0, 3), /相册权限/);
});
