import { LazyMotion, Reorder, useDragControls } from "motion/react";
import { Component, createElement as h, type ReactNode, startTransition, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { loadMax } from "../../../src/client/lib/motion-max.ts";

type Max = Awaited<ReturnType<typeof loadMax>>;

/**
 * One draggable row, as the photo strip and the shopping list draw theirs, and motion's other features arriving while
 * React draws it again: `LazyMotion` takes them up as it renders, after the row and before anything is committed. In
 * the app that takes a slow phone and bad luck (see lib/motion-max.ts); here it is every time.
 */
class Tangled extends Component<{ children?: ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    return this.state.error ? `Tangled: ${this.state.error.message}` : this.props.children;
  }
}

function Row({ drawn }: { drawn: number }) {
  const dragControls = useDragControls();
  return h(Reorder.Item, { value: "row", drag: "x", dragListener: false, dragControls }, `Drawn ${drawn}`);
}

function Page() {
  const [max, setMax] = useState<Max>();
  useEffect(() => {
    void loadMax().then((loaded) => startTransition(() => setMax(loaded)));
  }, []);
  return [
    h(Reorder.Group, { key: "rows", values: ["row"], onReorder: () => {} }, h(Row, { drawn: max ? 2 : 1 })),
    max && h(LazyMotion, { key: "max", features: max }, null),
  ];
}

const root = document.getElementById("root");
if (root) createRoot(root).render(h(Tangled, null, h(Page)));
