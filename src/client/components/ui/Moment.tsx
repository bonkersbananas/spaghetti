import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useRef } from "react";
import { duration, spring } from "@/lib/motion";

/** How long a moment shows: a little over a second, and less when it only sits still (reduced motion). */
export const MOMENT_MS = 1300;
export const MOMENT_STILL_MS = 900;

/**
 * One of the app's rare moments of delight (a picture and a few words, over the screen for about a second), for
 * something worth a small smile that is not worth a toast: the last waiting print answered. It takes no tap and
 * blocks nothing: the page below stays pressable (a press or key anywhere lets it go at once, and the press goes on
 * to whatever it was for), it leaves by itself, and with reduced motion it shows still and a little shorter. Mount it
 * from code that is itself loaded on demand, never from a screen's first load; `open` turns it on, `onDone` is asked
 * when it ends or is dismissed (set `open` false then).
 */
export function Moment({
  open,
  onDone,
  picture,
  children,
}: {
  open: boolean;
  onDone: () => void;
  /** The drawing, aria-hidden: the words say it. */
  picture: ReactNode;
  /** The words: short, in the app's voice. */
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  // The caller's closure changes every render; the timer must not restart with it.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => done.current(), reduced ? MOMENT_STILL_MS : MOMENT_MS);
    // A press or key lets it go at once; a key held down from the answer (auto-repeat) does not count.
    const dismiss = (event: Event) => {
      if (event instanceof KeyboardEvent && event.repeat) return;
      done.current();
    };
    window.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("keydown", dismiss, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("keydown", dismiss, true);
    };
  }, [open, reduced]);
  return (
    <AnimatePresence>
      {open && (
        <div className="pointer-events-none fixed inset-0 z-[90] grid place-items-center px-6 pb-[var(--sg-tabbar-height)]">
          <m.div
            role="status"
            data-moment
            className="bg-lifted shadow-float flex flex-col items-center gap-1 rounded-xl px-10 pt-6 pb-7"
            initial={{ opacity: 0, scale: reduced ? 1 : 0.92, y: reduced ? 0 : 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: reduced ? 0 : duration.base } }}
            transition={reduced ? { duration: 0 } : spring.gentle}
          >
            <span aria-hidden className="contents">
              {picture}
            </span>
            <p className="text-headline text-ink">{children}</p>
          </m.div>
        </div>
      )}
    </AnimatePresence>
  );
}
