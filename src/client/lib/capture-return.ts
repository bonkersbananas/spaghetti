import { isOnline } from "./connection";
import { type OutboxEntry, outbox } from "./outbox";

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

/** Null once it is on the server all the same; else it is out of the queue, and these files go back in the sheet. */
export async function unkept(entry: OutboxEntry, files: Blob[]): Promise<Blob[] | null> {
  if (isOnline() && (await sent(entry))) return null;
  if (entry.create) {
    outbox.remove(entry.itemId);
    return files;
  }
  // Only the photos still here: the others are on the server.
  return files.filter((_, index) => outbox.removePhoto(entry.photos[index]?.id ?? ""));
}
