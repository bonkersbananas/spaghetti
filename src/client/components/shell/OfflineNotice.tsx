import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { useOnline } from "@/lib/connection";
import { registerStickyBar, setStripOutOfSight, useStickyBars, useStripOutOfSight } from "@/lib/offline-strip";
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
  const open = !online && !!loaded;
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  useStripWatch(strip, open);
  return (
    <div
      ref={setStrip}
      role="status"
      className={cn(
        "duration-base grid transition-[grid-template-rows,opacity] ease-out",
        // Open only once the words are here, so opening offline eases the page down a beat after its first draw
        // instead of snapping it 88 px in one frame.
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
      )}
    >
      <div className="overflow-hidden">
        {open && (
          <loaded.OfflineBanner waiting={waiting} finishes={finishes} seenAt={seenAt} className="mt-3 md:mt-6" />
        )}
      </div>
    </div>
  );
}

/**
 * Says whether the strip is out of sight, from the strip itself (not from how far the page is scrolled): what a sticky
 * bar covers at the top does not count as seen, so the compact form takes over exactly as the strip goes.
 */
function useStripWatch(strip: HTMLElement | null, open: boolean) {
  const bars = useStickyBars();
  useEffect(() => {
    if (!strip || !open) {
      setStripOutOfSight(false);
      return;
    }
    const bar = bars > 0 ? document.querySelector<HTMLElement>("[data-sticky-bar]") : null;
    const covered =
      bar && getComputedStyle(bar).position === "sticky"
        ? (Number.parseFloat(getComputedStyle(bar).top) || 0) + bar.offsetHeight
        : 0;
    const observer = new IntersectionObserver(([entry]) => setStripOutOfSight(!!entry && !entry.isIntersecting), {
      rootMargin: `-${Math.round(covered)}px 0px 0px 0px`,
    });
    observer.observe(strip);
    return () => {
      observer.disconnect();
      setStripOutOfSight(false);
    };
  }, [strip, open, bars]);
}

/**
 * The compact form in a sticky detail bar (DetailBar), shown exactly while the strip is out of sight. Phones only:
 * a desktop bar is not sticky, so there the sidebar carries it (OfflineNoticeInSidebar).
 */
export function OfflineNoticeCompact() {
  const loaded = banner.use();
  const online = useOnline();
  const outOfSight = useStripOutOfSight();
  useEffect(registerStickyBar, []);
  if (online || !loaded || !outOfSight) return null;
  return <loaded.OfflineCompact className="border-ink/10 mr-1 h-5 border-r pr-3 md:hidden" />;
}

/**
 * The compact form at the sidebar's top, beside the wordmark: on desktop the sidebar is always in view and covers
 * nothing, so this is where the page says it is offline once the strip has scrolled away.
 */
export function OfflineNoticeInSidebar() {
  const loaded = banner.use();
  const online = useOnline();
  const outOfSight = useStripOutOfSight();
  if (online || !loaded || !outOfSight) return null;
  return <loaded.OfflineCompact className="shrink-0" />;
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
