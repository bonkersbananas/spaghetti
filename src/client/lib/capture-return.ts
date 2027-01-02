import type { SheetTarget } from "./capture";
import { isOnline } from "./connection";
import { type OutboxEntry, outbox } from "./outbox";
import { itemName } from "./recent";

/**
 * A capture that this device couldn't keep (its storage is full). Loaded with the capture sheet, so that it is here
 * without a signal too, and not with every screen.
 */

/**
 * Whether what was added got sent, straight from memory. Waits for its tries, a passing failure's too, until the queue
 * has stood still for ten seconds in all.
 */
async function sent({ itemId, create, photos }: OutboxEntry) {
  const left = () => {
    const entry = outbox.entry(itemId);
    return !!entry && (!!(create && entry.create) || entry.photos.some((p) => photos.some((own) => own.id === p.id)));
  };
  for (let still = 0; left() && still < 40; still += outbox.running ? 0 : 1)
    await new Promise((resolve) => setTimeout(resolve, 250));
  return !left();
}

/** What goes back in the sheet, and where it was going. */
export interface Returned {
  target: SheetTarget;
  files: Blob[];
  text?: string;
  tags?: string[];
}

/** Null once it is on the server all the same; else it is out of the queue, and this goes back in the sheet. */
export async function unkept(entry: OutboxEntry, back: Returned): Promise<Returned | null> {
  const { itemId, create, photos } = entry;
  if (isOnline() && (await sent(entry))) return null;
  if (outbox.isPending(itemId) && create) {
    outbox.remove(itemId);
    return back;
  }
  // Only the photos still here: the others are on the server.
  const files = back.files.filter((_, index) => outbox.removePhoto(photos[index]?.id ?? ""));
  if (!files.length) return null;
  // And so is a new idea by now: it stays, and they are for it.
  if (!create) return { ...back, files };
  const name = create.title || create.note ? itemName(create, "idea") : "this idea";
  return { files, target: { kind: "item", itemId, name, isBuild: false } };
}
