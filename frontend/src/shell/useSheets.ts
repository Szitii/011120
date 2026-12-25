import { useCallback, useState } from "react";

type Sheet = "identity" | "home" | "birthday";

/** The shell's own sheets, one at a time: the next one waits until the one in front is closed. */
export function useSheets() {
  const [queue, setQueue] = useState<Sheet[]>([]);
  const show = useCallback((sheet: Sheet) => {
    setQueue(sheets => sheets.includes(sheet) ? sheets : [...sheets, sheet]);
  }, []);
  const hide = useCallback((sheet: Sheet) => {
    setQueue(sheets => sheets.includes(sheet) ? sheets.filter(item => item !== sheet) : sheets);
  }, []);
  const hideAll = useCallback(() => setQueue([]), []);
  return { front: queue.at(0), show, hide, hideAll };
}
