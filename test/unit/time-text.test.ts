import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTimeText } from "../../src/client/lib/use-now.ts";
import { relativeTime } from "../../src/shared/time.ts";

/** useTimeText: one minute clock, and a draw only when the words change. */
const listeners = new Set<() => void>();
const time = new Date(2026, 5, 15, 10, 0).getTime();
const drawn: string[] = [];
function Card() {
  drawn.push(useTimeText((now) => relativeTime(time, now)));
  return null;
}
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 5, 15, 12, 0) });
  // Just enough of a page for React to mount a component that draws nothing.
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("HTMLIFrameElement", class {});
  vi.stubGlobal("document", {
    hidden: false,
    // React listens on it too: only the app's "shown again" is kept.
    addEventListener: (type: string, listener: () => void) => type === "visibilitychange" && listeners.add(listener),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a time on a page left open", () => {
  it("is drawn again only when its words change, on a tick and when the app is shown", async () => {
    const container = {
      nodeType: 1,
      nodeName: "DIV",
      tagName: "DIV",
      addEventListener: () => {},
      ownerDocument: globalThis.document,
    };
    const root = createRoot(container as unknown as Element);
    await act(async () => root.render(createElement(Card)));
    expect(drawn).toEqual(["2\u00a0h ago"]);

    // Fifty-nine ticks that say the same.
    await act(async () => void vi.advanceTimersByTime(59 * 60_000));
    expect(drawn).toHaveLength(1);
    await act(async () => void vi.advanceTimersByTime(60_000));
    expect(drawn).toEqual(["2\u00a0h ago", "3\u00a0h ago"]);

    // Shown again two hours on: at once, without waiting for a tick.
    vi.setSystemTime(Date.now() + 2 * 3_600_000);
    await act(async () => {
      for (const listener of listeners) listener();
    });
    expect(drawn.at(-1)).toBe("5\u00a0h ago");
    expect(drawn).toHaveLength(3);
    await act(async () => root.unmount());
  });
});
