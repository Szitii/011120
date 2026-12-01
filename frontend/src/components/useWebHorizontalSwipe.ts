import { useCallback, useLayoutEffect, useRef, type ComponentRef } from "react";
import { Platform, View } from "react-native";

const DRAG_SLOP = 10;

export function useWebHorizontalSwipe(options: {
  distance: number;
  canStart: (event: PointerEvent, node: HTMLElement) => boolean;
  onSwipe: (direction: "left" | "right") => void;
  onArrow?: (direction: "left" | "right") => void;
  rightOnly?: boolean;
}) {
  const latest = useRef(options);
  const release = useRef<() => void>(undefined);
  useLayoutEffect(() => { latest.current = options; }, [options]);

  return useCallback((view: ComponentRef<typeof View> | null) => {
    release.current?.();
    release.current = undefined;
    if (Platform.OS !== "web" || !(view instanceof HTMLElement)) return;
    const node = view;
    const document = node.ownerDocument;
    let start: { id: number; x: number; y: number; horizontal: boolean } | undefined;

    function down(event: PointerEvent) {
      start = undefined;
      if (!event.isPrimary || event.button !== 0 || !latest.current.canStart(event, node)) return;
      start = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false };
    }

    function move(event: PointerEvent) {
      if (!start || start.id !== event.pointerId || start.horizontal) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if ((Math.abs(dy) >= DRAG_SLOP && Math.abs(dy) >= Math.abs(dx)) || (latest.current.rightOnly && dx <= -DRAG_SLOP)) {
        start = undefined;
        return;
      }
      if (Math.abs(dx) < DRAG_SLOP || Math.abs(dx) < Math.abs(dy) * 1.35) return;
      start.horizontal = true;
    }

    function up(event: PointerEvent) {
      if (!start || start.id !== event.pointerId) return;
      const drag = start;
      start = undefined;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      const { distance, onSwipe, rightOnly } = latest.current;
      if (drag.horizontal && Math.abs(dx) >= distance && Math.abs(dx) >= Math.abs(dy) * 1.35 && (!rightOnly || dx > 0)) {
        onSwipe(dx > 0 ? "right" : "left");
      }
    }

    function cancel(event: PointerEvent) {
      if (start?.id === event.pointerId) start = undefined;
    }

    function keydown(event: KeyboardEvent) {
      const onArrow = latest.current.onArrow;
      if (!onArrow || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
      event.preventDefault();
      onArrow(event.key === "ArrowRight" ? "right" : "left");
    }

    // Track the pointer beyond the starting element without transferring touch capture from its scroll view.
    node.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", cancel, true);
    node.addEventListener("keydown", keydown);
    release.current = () => {
      node.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", cancel, true);
      node.removeEventListener("keydown", keydown);
    };
  }, []);
}
