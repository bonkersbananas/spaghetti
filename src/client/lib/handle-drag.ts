import { DragControls } from "motion/react";
import { type PointerEvent, useState } from "react";

/** What a row's drag feature calls as it goes live: motion leaves `subscribe` out of its types. */
const Controls = DragControls as unknown as new () => DragControls & { subscribe(row: unknown): () => void };

/**
 * Drag controls that keep a press made before motion's drag code is here. Motion fetches that code when a list is
 * first drawn; until then nobody has subscribed and `start` does nothing, so a row grabbed by its handle in that moment
 * (slow signal) would stay put however long it was held. (Motion replays such a press itself only for rows dragged
 * by any part, not by a handle.) Here the row lifts as soon as the code arrives, if the finger is still down.
 */
class HandleDragControls extends Controls {
  private rows = 0;
  private held: PointerEvent | null = null;

  override subscribe(row: unknown) {
    const unsubscribe = super.subscribe(row);
    this.rows += 1;
    const press = this.held;
    this.held = null;
    if (press) super.start(press);
    return () => {
      this.rows -= 1;
      return unsubscribe();
    };
  }

  override start(press: PointerEvent, options?: Parameters<DragControls["start"]>[1]) {
    if (this.rows > 0) return super.start(press, options);
    this.held = press;
    const letGo = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== press.pointerId) return;
      if (this.held === press) this.held = null;
      removeEventListener("pointerup", letGo, true);
      removeEventListener("pointercancel", letGo, true);
    };
    addEventListener("pointerup", letGo, true);
    addEventListener("pointercancel", letGo, true);
  }
}

/** `useDragControls` for a row dragged by a handle (`dragListener={false}`): use it in its place. */
export function useHandleDrag(): DragControls {
  return useState(() => new HandleDragControls())[0];
}
