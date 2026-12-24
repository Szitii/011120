/**
 * The words in the composer, kept outside React state: a keystroke redraws the input, not every
 * message above it. The screen only follows what changes its layout (is there text, is it long).
 */
export function createDraftText(initial: string) {
  let text = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => text,
    set(next: string) {
      if (next === text) return;
      text = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export type DraftText = ReturnType<typeof createDraftText>;
