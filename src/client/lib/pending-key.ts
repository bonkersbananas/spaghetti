import { wasAnswered } from "./api";
import { keepUnsent, unsent } from "./unsent";

/**
 * The idempotency key of one change waiting to be saved (an autosaving field's words): the same for every retry of
 * that change and for its send after a reload (when the words come back from lib/unsent.ts), a new one once the
 * server has answered it, or once the change is another. So a retry of a send that landed is answered from memory
 * instead of putting the old words back over newer ones, while a new edit is always a new request.
 *
 * `name` keeps it on the device beside the unsent words (the same name), for the send after a reload.
 */
export function pendingKey(name?: string) {
  let current: { change: string; key: string } | undefined;
  const stored = name ? `key:${name}` : undefined;
  return {
    /** The key to send `change` under. */
    for(change: unknown): string {
      const text = JSON.stringify(change);
      if (current?.change !== text) {
        const kept = stored ? unsent<{ change: string; key: string }>(stored) : undefined;
        current = kept?.change === text ? kept : { change: text, key: crypto.randomUUID() };
        if (stored) keepUnsent(stored, current);
      }
      return current.key;
    },
    /** The server answered the change: the next one is new. */
    done() {
      // Only its own: another instance of the same name may have a change waiting under its key.
      if (stored && current && unsent<{ key: string }>(stored)?.key === current.key) keepUnsent(stored, undefined);
      current = undefined;
    },
  };
}

/**
 * Sends `change` under its pending key and forgets the key once the server has answered: done, or refused (a 4xx,
 * which the server keeps, so the same key would only get the same refusal back). A lost answer or a server error
 * keeps it for the retry.
 */
export async function sendPending<T>(
  keys: ReturnType<typeof pendingKey>,
  change: unknown,
  send: (key: string) => Promise<T>,
): Promise<T> {
  try {
    const answer = await send(keys.for(change));
    keys.done();
    return answer;
  } catch (error) {
    if (wasAnswered(error)) keys.done();
    throw error;
  }
}
