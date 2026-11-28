import { cn } from "@/lib/cn";
import { useOnline } from "@/lib/connection";
import { useOutbox } from "@/lib/outbox";
import { useLastSeen } from "@/lib/persist";
import { preloaded } from "@/lib/preloaded";
import { useWarmSoon } from "@/lib/warm-soon";

// The strip's words and icon are not part of any first load: they come just after the first screen (or the moment the
// connection drops) and render straight from the loaded module (lib/preloaded.ts), so the strip never waits on React.lazy.
const banner = preloaded(() => import("./OfflineBanner"));
const warmBanner = () => banner.start();

/**
 * The one place the app says there is no connection: a quiet strip at the
 * top of the page. Everything else keeps working (captures wait on this
 * device), so nothing else needs to complain. When the screen shows what was
 * last fetched, the strip says how old that is and that it is read-only.
 * The live region stays mounted so screen readers hear it appear.
 */
export function OfflineNotice() {
  const online = useOnline();
  useWarmSoon(warmBanner);
  const loaded = banner.use();
  if (!online && !loaded) void warmBanner();
  const { waiting, finishes } = useWaiting();
  const seenAt = useLastSeen();
  return (
    <div
      role="status"
      className={cn(
        "duration-base grid transition-[grid-template-rows,opacity] ease-out",
        // Open only once the words are here, so opening offline eases the page down a beat after its first draw
        // instead of snapping it 88 px in one frame.
        online || !loaded ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
      )}
    >
      <div className="overflow-hidden">
        {!online && loaded && (
          <loaded.OfflineBanner waiting={waiting} finishes={finishes} seenAt={seenAt} className="mt-3 md:mt-6" />
        )}
      </div>
    </div>
  );
}

/** What the outbox holds: captures (anything but a finish and the photos that go with it) and finished prints. */
function useWaiting() {
  const { entries } = useOutbox();
  let finishes = 0;
  let waiting = 0;
  for (const entry of entries) {
    const finishing = new Set((entry.finishes ?? []).map((finish) => finish.attemptId));
    finishes += finishing.size;
    const capture =
      entry.create || entry.attempts?.length || entry.photos.some((photo) => !finishing.has(photo.attemptId ?? ""));
    if (capture) waiting += 1;
  }
  return { waiting, finishes };
}
