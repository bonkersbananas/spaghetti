import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api } from "./api";
import { openStore } from "./idb";
import { itemQuery } from "./items";

/**
 * A model or slicer file added to an idea or build, kept on the device until the server has it: it is read, sliced and
 * sent after the pick, and a reload, a killed tab or a failed send in between would lose it (lib/item-files.ts). The
 * page of the idea or build sends what a closed page left (`useReplayItemFiles`). Kept tiny: it is in those pages' first load.
 */
interface WaitingFile {
  /** The id the file is sent under: a resend reuses it, so the server's copy is one row however often it is tried. */
  id: string;
  itemId: string;
  file: File;
  /** Replays made so far: a file the server keeps refusing is not sent for ever. */
  tries: number;
  at: number;
  /** Set when `id` is the file's own id (the first version of this store kept an id apart from it). */
  own?: true;
}

const store = openStore<WaitingFile>("spaghetti-item-files", "files", "id");
const DAY = 24 * 60 * 60 * 1000;
/** Kept by this page and being sent by it: a replay leaves those alone. */
const here = new Set<string>();

export function keepItemFile(itemId: string, file: File): string {
  const id = crypto.randomUUID();
  here.add(id);
  void store.put({ id, itemId, file, tries: 0, at: Date.now(), own: true }).catch(() => undefined);
  return id;
}

export function dropItemFile(id: string) {
  here.delete(id);
  void store.delete(id).catch(() => undefined);
}

/** This page's own try failed: a later visit sends the file again. */
export const settleItemFile = (id: string) => here.delete(id);

const lockName = (id: string) => `spaghetti-item-file-${id}`;

/**
 * Holds a lock named for the file while it is being sent, so another tab of the app that opens the same idea can tell
 * a send still going (a big file takes minutes) from one a closed page left. The lock goes with the tab.
 */
export async function whileSending<T>(id: string, send: () => Promise<T>): Promise<T> {
  return navigator.locks ? await navigator.locks.request(lockName(id), send) : send();
}

async function beingSent(id: string) {
  if (!navigator.locks) return false;
  const { held } = await navigator.locks.query();
  return !!held?.some((lock) => lock.name === lockName(id));
}

/** Sends the files this item's page finds waiting for it, once it has the server's copy of the item. */
export function useReplayItemFiles(itemId: string, gone = false, enabled = true) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void store
      .all()
      .then(async (waiting) => {
        // Whatever the item, nothing waits longer than a day (an item that is gone or never opened again).
        const live = waiting.filter((entry) => {
          if (Date.now() - entry.at <= DAY) return true;
          void store.delete(entry.id).catch(() => undefined);
          return false;
        });
        const mine = live.filter((entry) => entry.itemId === itemId && !here.has(entry.id));
        if (!mine.length || cancelled) return;
        // What the server has, not what this page remembers: a send that landed with its answer lost is not sent twice.
        // An idea whose page answers "gone" (the other person moved it into a build): the server forwards its files, and
        // says whether one landed there.
        const { item } = gone
          ? { item: undefined }
          : await queryClient.fetchQuery({ ...itemQuery(itemId), staleTime: 0 }).then((item) => ({ item }));
        const files = item?.files ?? [];
        const { addItemFile } = await import("./item-files");
        const { withCleanName } = await import("./slicer-files");
        for (const entry of mine) {
          if (cancelled || (await beingSent(entry.id))) continue;
          // The server knows the id (live, or taken off since): nothing to send.
          let moved = false;
          const known = entry.own
            ? await api<{ known: boolean; moved?: boolean }>(`/items/${itemId}/files/${entry.id}/known`).then(
                (answer) => {
                  moved = !!answer.moved;
                  return answer.known;
                },
                () => null,
              )
            : // The first version of this store kept an id of its own: the cleaned name and size are all there is to go by.
              gone
              ? null
              : files.some((f) => f.name === withCleanName(entry.file).name && f.size === entry.file.size);
          if (known === null) continue;
          // A page that is gone: only an idea that was moved into a build is sent to (the server forwards it). One
          // that was deleted keeps its file waiting, and no try is used, for the day its Undo or restore may come.
          if (gone && !known && !moved) continue;
          if (known || entry.tries >= 2) {
            void store.delete(entry.id).catch(() => undefined);
            continue;
          }
          here.add(entry.id);
          await store.put({ ...entry, tries: entry.tries + 1 }).catch(() => undefined);
          await addItemFile(queryClient, itemId, entry.file, entry.id);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [itemId, gone, enabled, queryClient]);
}
