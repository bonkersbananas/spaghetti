import type { boxes } from "./box";
import { type Kept, keepBack, unsettled, updateKept } from "./kept-ids";

type Box = ReturnType<typeof boxes>;

/**
 * Words of a send that couldn't be made go back into the box they were typed in (docs/decisions/0083), but only into
 * a free one (empty, and nobody typing in it): never joined to other words, where one send would make one thing of
 * two. Otherwise they wait in the kept send until `takeWaiting` finds the box free. True when they are in the box now.
 */
export function putBack(box: Box, name: string, id: string, words: string, change: Partial<Kept> = {}): boolean {
  const free = box.free(name);
  keepBack(id, { ...change, words, waiting: !free });
  if (free) box.set(name, words);
  return free;
}

/**
 * Words that wait for their box go into it once it is free: when it opens and when its field is left, never while
 * someone types in it. Only the signed-in person's (`me`): on a shared device the other person's wait for them.
 */
export function takeWaiting(box: Box, name: string, prefix: string, me: string | undefined) {
  if (!me || !box.free(name)) return;
  const [next] = unsettled(prefix)
    .filter((send) => send.waiting && send.words !== undefined && send.by === me)
    .sort((a, b) => a.at - b.at);
  if (next?.words === undefined) return;
  updateKept(next.id, { waiting: false });
  box.set(name, next.words);
}
