import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { openStore } from "./idb";
import { itemQuery } from "./items";

/**
 * A model or slicer file added to an idea or build, kept on the device until the server has it: it is read, sliced and
 * sent after the pick, and a reload, a killed tab or a failed send in between would lose it (lib/item-files.ts). The
 * page of the idea or build sends what a closed page left (`useReplayItemFiles`). Kept tiny: it is in those pages' first load.
 */
interface WaitingFile {
  id: string;
  itemId: string;
  file: File;
  /** Replays made so far: a file the server keeps refusing is not sent for ever. */
  tries: number;
  at: number;
}

const store = openStore<WaitingFile>("spaghetti-item-files", "files", "id");
const DAY = 24 * 60 * 60 * 1000;
/** Kept by this page and being sent by it: a replay leaves those alone. */
const here = new Set<string>();

export function keepItemFile(itemId: string, file: File): string {
  const id = crypto.randomUUID();
  here.add(id);
  void store.put({ id, itemId, file, tries: 0, at: Date.now() }).catch(() => undefined);
  return id;
}

export function dropItemFile(id: string) {
  here.delete(id);
  void store.delete(id).catch(() => undefined);
}

/** This page's own try failed: a later visit sends the file again. */
export const settleItemFile = (id: string) => here.delete(id);

/** Sends the files this item's page finds waiting for it, once it has the server's copy of the item. */
export function useReplayItemFiles(itemId: string) {
  const queryClient = useQueryClient();
  useEffect(() => {
    let cancelled = false;
    void store
      .all()
      .then(async (waiting) => {
        const mine = waiting.filter((entry) => entry.itemId === itemId && !here.has(entry.id));
        if (!mine.length || cancelled) return;
        // What the server has, not what this page remembers: a send that landed with its answer lost is not sent twice.
        const { item } = await queryClient
          .fetchQuery({ ...itemQuery(itemId), staleTime: 0 })
          .then((item) => ({ item }));
        const files = item?.files ?? [];
        const { addItemFile } = await import("./item-files");
        for (const entry of mine) {
          // The send did land (the answer was lost with the page): nothing to do.
          const landed = files.some((f) => f.name === entry.file.name && f.size === entry.file.size);
          if (landed || entry.tries >= 2 || Date.now() - entry.at > DAY) {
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
  }, [itemId, queryClient]);
}
