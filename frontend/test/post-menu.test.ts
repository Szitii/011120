import assert from "node:assert/strict";
import test from "node:test";
import { postMenuActions } from "../src/community/post-menu.ts";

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
