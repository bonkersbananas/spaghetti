import type { Spool } from "@shared/api";
import { spoolName } from "@shared/spools";
import { daysAgo } from "@shared/time";
import { Link } from "@tanstack/react-router";
import { Chip } from "@/components/ui/Chip";
import { DriedIcon } from "@/components/ui/icons";
import { RemainingMeter } from "@/components/ui/RemainingMeter";
import { SpoolDisc } from "@/components/ui/SpoolDisc";
import { TimeText } from "@/components/ui/TimeText";
import { cn } from "@/lib/cn";
import { justAddedProps } from "@/lib/just-added";
import { preloaded } from "@/lib/preloaded";
import { spoolDragProps } from "./Ams";
import type { SpoolNameProps } from "./SpoolName";

const cut = preloaded(() => import("./SpoolName"));

/** A `SpoolName`, which comes after the rows: the cards most visits show, and a phone's, don't load it. */
function Name(props: SpoolNameProps) {
  const SpoolName = cut.use()?.SpoolName;
  if (SpoolName) return <SpoolName {...props} />;
  void cut.start();
  return <span className={cn("block truncate", props.className)}>{props.children}</span>;
}

/**
 * A spool as one row of the desktop list: the disc, its name, how much is
 * left, where it is loaded and when it was dried. No header row: each column
 * says what it is with a word or an icon. Drag it onto an AMS slot like a
 * card. Rows sit in one surface and are told apart by a hairline, the one
 * place the design language draws a line.
 */
export function SpoolRow({
  spool,
  draggable = true,
  marked,
}: {
  spool: Spool;
  draggable?: boolean;
  /** Just added: it glows for a moment. */
  marked?: boolean;
}) {
  const name = spoolName(spool);
  const empty = spool.remaining === "empty";
  return (
    <li
      data-spool={spool.id}
      {...justAddedProps(marked)}
      className="after:bg-hairline relative h-16 list-none [contain:size_layout] after:absolute after:inset-x-4 after:bottom-0 after:h-px last:after:hidden"
    >
      <Link
        to="/pantry/$spoolId"
        params={{ spoolId: spool.id }}
        {...(draggable ? spoolDragProps(spool.id, spool.slot) : {})}
        className="focus-ring-inset hover:bg-ink/4 duration-fast flex h-16 items-center gap-4 px-4 transition-colors"
      >
        {/* An empty spool steps back: its disc dims (text stays at full contrast; "Empty" says it in words). */}
        <SpoolDisc color={spool.colorHex} colors={spool.colors} size="md" className={cn(empty && "opacity-60")} />
        <span className="min-w-0 flex-1">
          <Name className={cn("text-body font-semibold", empty ? "text-ink-soft" : "text-ink")} spool={spool}>
            {name.title}
          </Name>
          {name.detail ? (
            <Name className="text-small text-ink-faint" spool={spool}>
              {name.detail}
            </Name>
          ) : (
            <span className="sr-only">{spool.material}</span>
          )}
        </span>
        <span className="w-24 shrink-0 max-lg:order-last">
          <RemainingMeter remaining={spool.remaining} gramsLeft={spool.gramsLeft} showLabel />
        </span>
        {/* On a tablet before what is left, so a spool that isn't loaded gives this room to its name and the meters still line up. */}
        <span className="w-10 shrink-0 max-lg:empty:hidden lg:w-20">
          {spool.slot && (
            <Chip tone="semolina" className="on-just-added tabular">
              {spool.slot === "Ext" ? "Ext" : spool.slot}
            </Chip>
          )}
        </span>
        {/* On a tablet the name needs the room; when it was dried is on the spool's page. */}
        <span className="text-small text-ink-faint tabular hidden w-28 shrink-0 lg:block">
          {spool.driedAt && (
            <span className="inline-flex items-center gap-1.5">
              <DriedIcon size={14} aria-hidden />
              <span className="sr-only">Dried </span>
              <TimeText time={spool.driedAt} as={daysAgo} />
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}
