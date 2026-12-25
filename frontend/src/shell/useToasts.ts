import { useCallback, useLayoutEffect, useRef, useState } from "react";

interface Toast { scope: string; message: string; id: number }

/** What is waiting already is not said twice, and what was meant for another identity is dropped. */
export function withToast(queue: readonly Toast[], toast: Toast): readonly Toast[] {
  return queue.some(({ scope, message }) => scope === toast.scope && message === toast.message) ? queue
    : [...queue.filter(({ scope }) => scope === toast.scope), toast];
}

/** Short messages, one after another. `scope`: the active identity, the only one whose messages are shown. */
export function useToasts(scope: string) {
  const [queue, setQueue] = useState<readonly Toast[]>([]);
  const sequence = useRef(0);
  const say = useCallback((message: string) => {
    const toast = { scope, message, id: ++sequence.current };
    setQueue(current => withToast(current, toast));
  }, [scope]);
  /** The first words under the identity that is just taking over. */
  const greet = useCallback((nextScope: string, message: string) => {
    setQueue([{ scope: nextScope, message, id: ++sequence.current }]);
  }, []);
  const next = useCallback(() => setQueue(list => list.slice(1)), []);
  useLayoutEffect(() => setQueue(list => list.filter(toast => toast.scope === scope)), [scope]);
  const front = queue.at(0);
  return { current: front?.scope === scope ? front : undefined, say, greet, next };
}
