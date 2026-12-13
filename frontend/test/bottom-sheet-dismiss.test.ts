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
