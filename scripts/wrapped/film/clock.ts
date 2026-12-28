/** What the clock gives the script that steps it. */
export interface FilmClock {
  /** Moves everything on by `ms`, and is done when the page shows it. */
  step: (ms: number) => Promise<void>;
  /** The slide on show. */
  slide: () => string;
}

/**
 * A clock that stands still until it is told to move, put in the page before anything of it runs: the story's drawings
 * go by requestAnimationFrame and performance.now, its words by CSS animations, and what follows a slide by
 * setTimeout. Every frame can then take as long as it likes to be photographed.
 */
export function stopTheClock() {
  let now = 1000;
  let made = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const timers = new Map<number, { at: number; run: () => void }>();
  const moving = new Map<Animation, { at: number; ms: number }>();
  const channel = new MessageChannel();
  let wake = () => {};
  channel.port1.onmessage = () => wake();
  /** Lets React and the page's promises do what is waiting. */
  const turn = () =>
    new Promise<void>((resolve) => {
      wake = resolve;
      channel.port2.postMessage(0);
    });

  performance.now = () => now;
  window.requestAnimationFrame = (run) => {
    frames.set(++made, run);
    return made;
  };
  window.cancelAnimationFrame = (id) => void frames.delete(id);
  window.setTimeout = ((run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => {
    timers.set(++made, { at: now + ms, run: () => run(...args) });
    return made;
  }) as typeof window.setTimeout;
  window.clearTimeout = (id) => void timers.delete(id as number);

  const words = () => {
    for (const animation of document.getAnimations()) {
      const { target } = animation.effect as KeyframeEffect;
      const paused = !!target && getComputedStyle(target).animationPlayState === "paused";
      let it = moving.get(animation);
      if (!it) {
        animation.pause();
        it = { at: now, ms: 0 };
        moving.set(animation, it);
      }
      if (!paused) it.ms += now - it.at;
      it.at = now;
      animation.currentTime = it.ms;
    }
  };

  const clock: FilmClock = {
    step: async (ms) => {
      now += ms;
      for (const [id, { at, run }] of [...timers])
        if (at <= now) {
          timers.delete(id);
          run();
        }
      const due = [...frames.values()];
      frames.clear();
      for (const run of due) run(now);
      await turn();
      await turn();
      words();
      const late = [...document.images].filter((image) => !image.complete);
      if (late.length) await Promise.all(late.map((image) => image.decode().catch(() => {})));
    },
    slide: () => document.querySelector<HTMLElement>('.wr-page[data-state="showing"]')?.dataset.slide ?? "",
  };
  Object.assign(window, { film: clock });
}
