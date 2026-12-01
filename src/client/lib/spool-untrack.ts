import type { Spool, SpoolResponse, SpoolUsageResponse } from "@shared/api";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { api } from "./api";
import { setSpoolWeight } from "./pantry";

/**
 * "Not tracked": the spool stops counting in grams, and the server drops its weighings with that (they would keep
 * the grams otherwise). Nothing is lost silently: the weighings are read first, and the toast's Undo puts the weight
 * back and every weighing again, with its own id and time.
 */
export async function stopTracking(queryClient: QueryClient, spool: Spool) {
  if (spool.netGrams === null) return;
  const before = spool.netGrams;
  let weighings: SpoolUsageResponse["weighings"] = [];
  try {
    weighings = (await api<SpoolUsageResponse>(`/spools/${spool.id}/usage`)).weighings;
  } catch (error) {
    // A read, not a write: nothing was sent, so the plain words are true. Without the weighings the drop could not be undone.
    toast.error("Couldn't stop counting grams", "The weighings couldn't be read first. Try again in a moment.");
    return;
  }
  await setSpoolWeight(queryClient, spool, { netGrams: null });
  toast.undo("Stopped counting grams", {
    description: [spool.colorName, spool.material].filter(Boolean).join(" "),
    onUndo: async () => {
      await setSpoolWeight(queryClient, spool, { netGrams: before });
      try {
        for (const weighing of weighings) {
          await api<SpoolResponse>(`/spools/${spool.id}/weighings`, {
            method: "POST",
            json: {
              id: weighing.id,
              gramsLeft: weighing.gramsLeft,
              ...(weighing.onScale !== null ? { onScale: weighing.onScale } : {}),
              at: weighing.at,
            },
          });
        }
      } catch (error) {
        couldnt(error, "Couldn't bring the weighings back", "Try again in a moment.");
      }
      void queryClient.invalidateQueries({ queryKey: ["spools"] });
    },
  });
}
