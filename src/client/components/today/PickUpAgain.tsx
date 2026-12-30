import { isOutcome, outcomeLabel, tagLabel } from "@shared/attempts";
import { relativeTime } from "@shared/time";
import { Link } from "@tanstack/react-router";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { OutcomeStrip } from "@/components/builds/OutcomeStrip";
import { Button } from "@/components/ui/Button";
import { CoverPicture } from "@/components/ui/CoverPicture";
import { BuildsIcon } from "@/components/ui/icons";
import { MetaList } from "@/components/ui/MetaList";
import { Section } from "@/components/ui/Section";
import { TimeText } from "@/components/ui/TimeText";
import { lastActivity } from "@/lib/builds";
import { cn } from "@/lib/cn";
import { itemName } from "@/lib/item-name";
import type { ItemView } from "@/lib/items";
import { duration, ease, spring } from "@/lib/motion";
import { coverOf } from "@/lib/previews";
import { useTagOptions } from "@/lib/tag-options";

const MOST = 4;

const outcomeInk = { success: "text-basil-ink", partial: "text-semolina-ink", failed: "text-tomato-ink" } as const;

/** Builds in progress with nothing printing, the ones touched most recently first. */
export function pickUpAgain(builds: ItemView[]): ItemView[] {
  return builds
    .filter((build) => build.stage === "building" && !build.attempts.some((attempt) => attempt.outcome === null))
    .sort((a, b) => lastActivity(b) - lastActivity(a));
}

function Row({ item }: { item: ItemView }) {
  const failureOptions = useTagOptions("failure");
  const last = item.attempts.at(-1);
  const name = itemName(item);
  const tag = last?.failureTags[0];
  return (
    <Link
      to="/builds/$buildId"
      params={{ buildId: item.id }}
      className="pressable focus-ring hover:bg-ink/4 -mx-1.5 flex items-start gap-3.5 rounded-lg p-1.5"
    >
      <CoverPicture
        small
        cover={coverOf(item)}
        glyph={<BuildsIcon size={22} aria-hidden />}
        inset="p-0.5"
        className="size-12 shrink-0 rounded-md"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "text-body line-clamp-2 leading-snug text-balance break-words",
            name.titled ? "text-ink font-semibold" : "text-ink-soft font-medium",
          )}
        >
          {name.text}
        </span>
        <MetaList className="text-small text-ink-faint">
          {last && isOutcome(last.outcome) ? (
            <span className={cn("font-semibold", outcomeInk[last.outcome])}>{outcomeLabel(last.outcome)}</span>
          ) : (
            <span>No attempts yet</span>
          )}
          {last && tag && <span>{tagLabel("failure", tag, failureOptions)}</span>}
          {last && (
            <span className="whitespace-nowrap">
              <TimeText time={last.finishedAt ?? last.printedAt} />
            </span>
          )}
        </MetaList>
      </span>
      {item.attempts.length > 0 && (
        <OutcomeStrip
          attempts={item.attempts.map((attempt) => ({
            id: attempt.id,
            number: attempt.number,
            outcome: attempt.outcome,
          }))}
          most={3}
          className="mt-1.5 shrink-0"
        />
      )}
    </Link>
  );
}

/** Where to go on: builds waiting for their next attempt. Nothing is drawn when there are none. */
export function PickUpAgain({ builds }: { builds: ItemView[] }) {
  const reduce = useReducedMotion();
  const waiting = pickUpAgain(builds);
  // Mounted even while empty, so the section that appears when the first build starts waiting fades in too
  // (after the card on the bed has gone); on first load everything is simply there.
  return (
    <AnimatePresence initial={false}>
      {waiting.length > 0 && (
        <m.div
          key="pickup"
          initial={{ opacity: 0 }}
          animate={{
            opacity: 1,
            transition: reduce ? { duration: 0 } : { duration: duration.base, ease: ease.out, delay: duration.base },
          }}
          exit={{ opacity: 0, transition: { duration: reduce ? 0 : duration.fast } }}
        >
          <Section id="today-pickup" title="Pick up again" size="overline">
            {/* A build whose print just got its answer arrives here, and the rows make room for it. */}
            <div className="flex flex-col gap-1">
              <AnimatePresence initial={false} mode="popLayout">
                {waiting.slice(0, MOST).map((item) => (
                  <m.div
                    key={item.id}
                    layout={reduce ? false : "position"}
                    transition={spring.gentle}
                    initial={{ opacity: 0 }}
                    // After the card on the bed has gone, so the build seems to move here rather than show twice.
                    animate={{
                      opacity: 1,
                      transition: reduce
                        ? { duration: 0 }
                        : { duration: duration.base, ease: ease.out, delay: duration.base },
                    }}
                    exit={{ opacity: 0, transition: { duration: reduce ? 0 : duration.fast } }}
                  >
                    <Row item={item} />
                  </m.div>
                ))}
              </AnimatePresence>
            </div>
            {waiting.length > MOST && (
              <Link to="/builds" className="focus-ring self-start rounded-sm">
                <Button variant="quiet" size="sm" tabIndex={-1} className="-ml-3">
                  All builds
                </Button>
              </Link>
            )}
          </Section>
        </m.div>
      )}
    </AnimatePresence>
  );
}
