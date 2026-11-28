import type { QueryClient } from "@tanstack/react-query";
import { followUnreadModels } from "./model-read";
import { followUnresizedPhotos } from "./photo-resize";

/**
 * The quiet work on what an agent added: photos are resized and models sliced (and their pictures drawn) by the first
 * browser that sees them. Loaded once the app is idle (see _app.tsx), since both already wait for an idle moment
 * before they do anything: their code is no part of any screen's first load. Returns the cleanup.
 */
export function followAgentUploads(queryClient: QueryClient) {
  const stops = [followUnresizedPhotos(queryClient), followUnreadModels(queryClient)];
  return () => {
    for (const stop of stops) stop();
  };
}
