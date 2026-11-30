import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { waitingSpoolPhotos } from "./spool-photo-store";

/**
 * The pantry's screens send what a closed page left waiting, once per page. The spool code (lib/pantry.ts) is loaded
 * only when something is waiting, so no pantry screen's first load carries it for nothing.
 */
let replayed = false;
export function useReplaySpoolPhotos() {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (replayed) return;
    replayed = true;
    void waitingSpoolPhotos()
      .then(async (waiting) => {
        if (waiting.length) await (await import("./pantry")).replaySpoolPhotos(queryClient);
      })
      .catch(() => {
        replayed = false;
      });
  }, [queryClient]);
}
