export interface SheetDismissController {
  isClosing(): boolean;
  dismiss(after?: () => void): void;
  afterDismiss(): void;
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
  let pending: (() => void) | undefined;

  function afterDismiss() {
    const action = pending;
    pending = undefined;
    action?.();
  }

  function finish(after?: () => void) {
    closing = false;
    pending = after;
    onClose();
    if (!isIOS) afterDismiss();
  }

  function dismiss(after?: () => void) {
    if (closing) return;
    if (!runCloseAnimation) {
      finish(after);
      return;
    }
    closing = true;
    runCloseAnimation(finished => {
      if (!closing) return;
      closing = false;
      if (finished) {
        finish(after);
      }
    });
  }

  function reset() {
    closing = false;
    pending = undefined;
  }

  return {
    isClosing: () => closing,
    dismiss,
    afterDismiss,
    reset,
  };
}
