import { useCallback, useState } from "react";

/** Something chosen or read under one identity: under another one there is none of it. */
export function useViewerState<T>(viewerKey: string) {
  const [held, setHeld] = useState<{ viewerKey: string; value: T | undefined }>();
  const set = useCallback((value: T | undefined) => setHeld({ viewerKey, value }), [viewerKey]);
  return [held?.viewerKey === viewerKey ? held.value : undefined, set] as const;
}
