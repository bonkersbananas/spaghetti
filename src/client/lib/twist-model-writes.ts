/**
 * The model writes of each twist (kept, replaced, taken off, brought back: lib/twist-model.ts) still on their way to
 * the server. A twist's PATCH answer names the model the server had when it read the change: asked while one of
 * these was on its way, or answered after one started, that model may be the one before, so it mustn't replace the
 * model the page shows (lib/twists.ts updateTwist).
 */

const busy = new Map<string, number>();
const generation = new Map<string, number>();
const step = (twistId: string) => generation.set(twistId, (generation.get(twistId) ?? 0) + 1);

/** Marks a model write of a twist as on its way until `done` settles; returns `done`. */
export function modelWrite<T>(twistId: string, done: Promise<T>): Promise<T> {
  busy.set(twistId, (busy.get(twistId) ?? 0) + 1);
  step(twistId);
  const over = () => {
    const left = (busy.get(twistId) ?? 1) - 1;
    if (left) busy.set(twistId, left);
    else busy.delete(twistId);
    step(twistId);
  };
  done.then(over, over);
  return done;
}

/** Taken as a change is asked: `trusted()` tells, once it has answered, whether its answer's model can be shown. */
export function modelAsked(twistId: string): { trusted: () => boolean } {
  const quiet = !busy.get(twistId);
  const at = generation.get(twistId) ?? 0;
  return { trusted: () => quiet && (generation.get(twistId) ?? 0) === at };
}
