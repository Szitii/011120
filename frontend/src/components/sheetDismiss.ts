export interface SheetDismissController {
  isClosing(): boolean;
  dismiss(after?: () => void): void;
  afterDismiss(): void;
  cancelAnimation(): void;
  reset(): void;
}

export function createSheetDismissController({
  isIOS,
  onClose,
  runCloseAnimation,
}: {
  isIOS: boolean;
  onClose: () => void;
  runCloseAnimation?: (done: (finished: boolean) => void) => void;
}): SheetDismissController {
  let closing = false;
  let generation = 0;
  let awaitingDismiss = false;
  let pending: (() => void) | undefined;

  function afterDismiss() {
    awaitingDismiss = false;
    const action = pending;
    pending = undefined;
    action?.();
  }

  function finish(after?: () => void) {
    closing = false;
    // A busy form can decline a plain close and stay mounted without onDismiss.
    awaitingDismiss = isIOS && after !== undefined;
    pending = after;
    onClose();
    if (!isIOS) afterDismiss();
  }

  function dismiss(after?: () => void) {
    if (closing || awaitingDismiss) return;
    const ticket = ++generation;
    if (!runCloseAnimation) {
      finish(after);
      return;
    }
    closing = true;
    runCloseAnimation(finished => {
      if (!closing || ticket !== generation) return;
      closing = false;
      if (finished) {
        finish(after);
      }
    });
  }

  function cancelAnimation() {
    generation++;
    closing = false;
  }

  function reset() {
    cancelAnimation();
    awaitingDismiss = false;
    pending = undefined;
  }

  return {
    isClosing: () => closing || awaitingDismiss,
    cancelAnimation,
    dismiss,
    afterDismiss,
    reset,
  };
}
