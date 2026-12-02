import type { AttemptFile } from "@shared/api";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { addItemFile } from "@/lib/item-files";
import { modelAccept } from "@/lib/model-pick";
import { scrollBehavior } from "@/lib/motion";
import { canEdit } from "@/lib/read-only";
import { takeModels } from "@/lib/take-models";

const TAKING_OVER = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

/**
 * The new card is in view, but the cards above it can still grow (the slicer's answer for the file before it fills in
 * its row): for a few seconds, when the list grows and the card has slipped out of view altogether, bring it back, unless the
 * person has taken over the scrolling.
 */
function keepInView(card: HTMLElement) {
  const list = card.parentElement;
  if (!list) return;
  const stop = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    for (const type of TAKING_OVER) removeEventListener(type, stop, true);
  };
  // The observer reports once as it starts: that is no growth, and must not cut the centring scroll short.
  let height = list.getBoundingClientRect().height;
  const observer = new ResizeObserver(() => {
    if (!card.isConnected) return stop();
    const grown = list.getBoundingClientRect().height;
    if (grown === height) return;
    height = grown;
    const { top, bottom } = card.getBoundingClientRect();
    if (top >= window.innerHeight || bottom <= 0) card.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
  });
  observer.observe(list);
  const timer = window.setTimeout(stop, 5000);
  for (const type of TAKING_OVER) addEventListener(type, stop, { capture: true, passive: true });
}

/**
 * Adding a model or slicer file to an item (an idea, or a build): the hidden picker (no accept filter on iOS, the type
 * is checked after the pick), the optimistic row with its Undo (lib/item-files), and bringing the new card into view
 * once it is there. `keepFile` takes a file from anywhere (a drop); `open` opens the picker.
 */
export function useItemFilePicker(item: { id: string; pending?: boolean }, files: readonly AttemptFile[]) {
  const queryClient = useQueryClient();
  const picker = useRef<HTMLInputElement>(null);
  const wantsNewFile = useRef<number | null>(null);
  // How many cards the list had when the file was taken: the new one is the card beyond them.
  const cardsBefore = useRef(0);
  const cardsOf = () => document.querySelectorAll<HTMLElement>(`section[aria-labelledby="files-${item.id}"] > ul > li`);
  const keepFile = (file: File) => {
    if (!canEdit(item.pending)) return;
    // The new card can come in below the fold: bring it into view once it is there. Only a longer list counts, and
    // only for a while: a file that can't be read adds nothing, and a later removal or sync must not scroll the page.
    wantsNewFile.current = files.length;
    cardsBefore.current = cardsOf().length;
    window.setTimeout(() => {
      wantsNewFile.current = null;
    }, 10_000);
    void addItemFile(queryClient, item.id, file);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per added file.
  useEffect(() => {
    if (wantsNewFile.current === null || files.length <= wantsNewFile.current) return;
    wantsNewFile.current = null;
    let frames = 0;
    // The file list loads lazily, and its new card is drawn a beat after the file is in the list: look for a card
    // beyond those it had, for a few frames, rather than scroll to the old last one with the new below the fold.
    const look = () => {
      const cards = cardsOf();
      const last = cards[cards.length - 1];
      if (last && cards.length > cardsBefore.current) {
        last.scrollIntoView({ block: "center", behavior: scrollBehavior() });
        keepInView(last);
      } else if (frames++ < 30) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, [files.length]);
  const input = (
    <input
      ref={picker}
      type="file"
      accept={modelAccept()}
      multiple
      hidden
      data-testid="idea-file-input"
      onChange={(event) => {
        void takeModels([...(event.target.files ?? [])], keepFile);
        event.target.value = "";
      }}
    />
  );
  return { input, open: () => picker.current?.click(), keepFile };
}
