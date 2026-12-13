import assert from "node:assert/strict";
import test from "node:test";
import { createSheetDismissController } from "../src/components/sheetDismiss.ts";

test("BottomSheet dismiss: ignores duplicate dismiss while closing and consumes callback once on iOS", () => {
  let closed = 0;
  let ran = 0;
  let animateCalls = 0;
  let finishAnim: ((finished: boolean) => void) | undefined;

  const ctrl = createSheetDismissController({
    isIOS: true,
    onClose: () => { closed++; },
    runCloseAnimation: done => {
      animateCalls++;
      finishAnim = done;
    },
  });

  ctrl.dismiss(() => { ran++; });
  ctrl.dismiss(() => { ran += 10; });
  assert.equal(animateCalls, 1);
  assert.equal(ctrl.isClosing(), true);
  assert.equal(closed, 0);

  finishAnim?.(true);
  assert.equal(closed, 1);
  assert.equal(ran, 0);

  ctrl.afterDismiss();
  ctrl.afterDismiss();
  assert.equal(ran, 1);
  assert.equal(ctrl.isClosing(), false);
});

test("BottomSheet dismiss: resets closing state when close animation is interrupted (finished=false)", () => {
  let closed = 0;
  let ran = 0;
  let finishAnim: ((finished: boolean) => void) | undefined;

  const ctrl = createSheetDismissController({
    isIOS: true,
    onClose: () => { closed++; },
    runCloseAnimation: done => { finishAnim = done; },
  });

  ctrl.dismiss(() => { ran++; });
  assert.equal(ctrl.isClosing(), true);
  finishAnim?.(false);
  assert.equal(ctrl.isClosing(), false);
  assert.equal(closed, 0);
  assert.equal(ran, 0);

  // Can dismiss again cleanly after interruption
  ctrl.dismiss(() => { ran++; });
  assert.equal(ctrl.isClosing(), true);
  finishAnim?.(true);
  assert.equal(closed, 1);
  ctrl.afterDismiss();
  assert.equal(ran, 1);
});

test("BottomSheet dismiss: executes callback immediately on non-iOS and does not double-fire onDismiss", () => {
  let closed = 0;
  let ran = 0;

  const ctrl = createSheetDismissController({
    isIOS: false,
    onClose: () => { closed++; },
  });

  ctrl.dismiss(() => { ran++; });
  assert.equal(closed, 1);
  assert.equal(ran, 1);

  ctrl.afterDismiss();
  assert.equal(ran, 1);
});

test("iOS 隐藏清理和连点不会丢失或覆盖待执行动作", () => {
  let runs = 0;
  const sheet = createSheetDismissController({ isIOS: true, onClose() {} });
  sheet.dismiss(() => runs++);
  sheet.cancelAnimation();
  sheet.dismiss(() => runs += 10);
  assert.equal(runs, 0);
  sheet.afterDismiss();
  sheet.afterDismiss();
  assert.equal(runs, 1);
});

test("旧的关闭动画不能完成另一次关闭", () => {
  const ends: ((finished: boolean) => void)[] = [];
  const sheet = createSheetDismissController({ isIOS: true, onClose() {}, runCloseAnimation: done => ends.push(done) });
  sheet.dismiss();
  sheet.reset();
  sheet.dismiss();
  ends[0](true);
  assert.ok(sheet.isClosing());
  ends[1](false);
  assert.ok(!sheet.isClosing());
});

test("固定种子 1000 轮动画打断、重复触发、隐藏清理与原生回执", () => {
  let seed = 241;
  const flip = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return !!(seed & 16384);
  };
  for (let i = 0; i < 1000; i++) {
    let calls = 0;
    const ios = flip();
    const interrupt = flip();
    let finish!: (ok: boolean) => void;
    const controller = createSheetDismissController({
      isIOS: ios, onClose() {}, runCloseAnimation(done) { finish = done; },
    });
    controller.dismiss(() => calls++);
    if (flip()) controller.dismiss(() => calls += 10);
    finish(!interrupt);
    if (flip()) controller.cancelAnimation();
    if (interrupt) {
      assert.equal(calls, 0);
      controller.dismiss(() => calls++);
      finish(true);
    }
    assert.equal(calls, ios ? 0 : 1);
    controller.afterDismiss();
    controller.afterDismiss();
    assert.equal(calls, 1);
  }
});

test("保存期间表单可以拒绝普通关闭，之后仍能退出", () => {
  let busy = true;
  let visible = true;
  const controller = createSheetDismissController({
    isIOS: true,
    onClose() { if (!busy) visible = false; },
  });
  controller.dismiss();
  assert.equal(visible, true);
  busy = false;
  controller.dismiss();
  assert.equal(visible, false);
});
