import { useEffect } from "react";
import { holdInterruptions, noteComposer } from "./interruption.ts";

export function useInterruptionHold(active: boolean) {
  useEffect(() => active ? holdInterruptions() : undefined, [active]);
}

export function useComposerNote(text: string, focused: boolean) {
  useEffect(() => { noteComposer(text, focused); }, [text, focused]);
  useEffect(() => () => noteComposer(), []);
}
