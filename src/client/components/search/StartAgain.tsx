import type { AttemptHit } from "@shared/api";
import { carryOver } from "@shared/attempts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/Button";
import { PlayIcon } from "@/components/ui/icons";
import { toast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import { dropAttemptDraft } from "@/lib/attempt-draft";
import { logAttempt } from "@/lib/builds";
import { itemKeys } from "@/lib/items";
import { outbox } from "@/lib/outbox";
import { sessionQuery } from "@/lib/queries";

/**
 * "Start again": a new attempt on the same build with the settings of one that worked, in one tap. It is logged
 * as printing (the way the sheet's Start does), the build opens on it, and Undo takes it back.
 */
export function StartAgain({
  hit,
  onStart,
  children = "Start again",
}: {
  hit: AttemptHit;
  onStart?: () => void;
  /** The button's words: "Start again with these" under what fixed a problem. */
  children?: string;
}) {
  const { data: me } = useQuery(sessionQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const title = hit.item.title?.trim() || "this build";
  return (
    <Button
      variant="quiet"
      size="sm"
      icon={PlayIcon}
      // A quiet text button: thirty results are not a table of actions. Its words line up with the result's on a phone.
      className="max-md:-ml-3"
      disabled={!me}
      // Named by its words first, so voice control finds it by what it shows.
      aria-label={`${children}, from the settings of ${title}, attempt ${hit.number}`}
      onClick={() => {
        if (!me) return;
        onStart?.();
        dropAttemptDraft(hit.item.id);
        const id = logAttempt(
          hit.item,
          {
            outcome: null,
            printedAt: Date.now(),
            note: "",
            failureTags: [],
            successNotes: [],
            settings: carryOver(hit.attempt.settings),
            parts: [],
            photos: [],
          },
          me.id,
        );
        toast.undo("Started again", {
          description: `${title}, from attempt ${hit.number}'s settings.`,
          onUndo: () => {
            if (outbox.removeAttempt(id, hit.item.id)) return;
            void api(`/attempts/${id}`, { method: "DELETE" }).finally(() =>
              queryClient.invalidateQueries({ queryKey: itemKeys.detail(hit.item.id) }),
            );
          },
        });
        void navigate({ to: "/builds/$buildId", params: { buildId: hit.item.id }, search: { attempt: id } });
      }}
    >
      {children}
    </Button>
  );
}
