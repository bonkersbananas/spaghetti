import type { Person } from "@shared/api";
import { groupIdeas, ideaDay } from "@shared/idea-groups";
import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IdeaCard, type UpNextMenu } from "@/components/ideas/IdeaCard";
import { IdeaTile } from "@/components/ideas/IdeaTile";
import { FoldButton } from "@/components/ui/FoldButton";
import { Reflow } from "@/components/ui/Reflow";
import { Section } from "@/components/ui/Section";
import { cn } from "@/lib/cn";
import type { ItemView } from "@/lib/items";
import { unreadQuery } from "@/lib/unread-comments";
import { useIsDesktop, useMediaQuery } from "@/lib/use-media-query";
import { useDay } from "@/lib/use-now";

/**
 * A group of this many tiles or fewer is small: from md, small groups that follow one another share rows of the
 * tile grid (5 columns, 6 from xl), each keeping its overline heading and count. A group is exactly as wide as its
 * tiles, and exactly one empty column separates two groups on a row (so 3 + 1 + 1 fit five columns, 1 + 1 + 2 + 1 + 1
 * fit six); a heading wider than its tiles may run on into that empty column and no further.
 */
export const MOST_SMALL = 3;
/** This week's cards say their days only from this many (and over two days or more): an event's evenings, not a quiet week. */
export const BUSY_WEEK = 9;
const isSmall = (tiles: number) => tiles <= MOST_SMALL;
const subColumns = { 1: "md:grid-cols-1", 2: "md:grid-cols-2", 3: "md:grid-cols-3" } as const;
/** Tiles shown before the fold: three rows on a phone (three across), two on a laptop (six across). */
export const MOST_TILES = { phone: 9, desktop: 12 };

// What a history entry remembers about the page, by the entry's key (as useAfterPaint keys what it has shown): which folds
// were open, which idea was opened from it, and that it has been drawn before. Coming back (Back, or the browser's) the
// page draws the same, whole, and puts the idea you left where you can see it.
const openFolds = new Map<string, ReadonlySet<string>>();
const openedFrom = new Map<string, string>();
const drawn = new Set<string>();
const entryKey = (): string => history.state?.__TSR_key ?? location.href;
const hrefOf = (id: string) => `a[href="/ideas/${id}"]`;

interface IdeaGroupsProps {
  items: ItemView[];
  person: (item: ItemView) => Person | undefined;
  via: (item: ItemView) => string | undefined;
  menuFor: (item: ItemView) => UpNextMenu;
  landed: (item: ItemView) => boolean;
  /** The heading level of the time groups: 3 under the inbox's own heading ("The rest"), else 2. Cards and tiles go from there. */
  section: 2 | 3;
  /** Changes when the filter does: every list then draws anew, without its cards sliding to their places. */
  filterKey: string;
  /** An idea that is going to be looked for (it just came back from Up next): its fold opens if it is in one. */
  reveal?: string;
  /** The clock the groups are cut by (the styleguide pins it); the real time by default. */
  now?: number;
}

/**
 * The inbox in time (decision 0092). Every idea from this week (and from the last three days) is a full card with no
 * heading, however many; everything else is a square tile in a group under an overline: "Last week", each earlier
 * month (decision 0099). A group with more than a few rows of tiles folds the rest behind "25 more from November",
 * which opens in place and stays open for this history entry. Only what is shown is in the page, so J and K walk what is
 * shown. Every list is named "Ideas".
 */
export function IdeaGroups({ items, person, via, menuFor, landed, section, filterKey, reveal, now }: IdeaGroupsProps) {
  const isDesktop = useIsDesktop();
  // The tile grid's columns from md: five, six from xl (1280 px).
  const columns = useMediaQuery("(min-width: 80rem)") ? 6 : 5;
  const unread = useQuery(unreadQuery).data?.threads;
  const root = useRef<HTMLDivElement>(null);
  const [key] = useState(entryKey);
  // Back to a page already drawn: no placeholders for the groups far below (their guessed heights would move the
  // restored scroll), the page as long as it was.
  const [returning] = useState(() => drawn.has(key));
  useEffect(() => {
    drawn.add(key);
  }, [key]);
  const [open, setOpenState] = useState<ReadonlySet<string>>(() => openFolds.get(key) ?? new Set());
  const unfold = (group: string) =>
    setOpenState((before) => {
      const next = new Set(before).add(group);
      openFolds.set(key, next);
      return next;
    });
  const most = isDesktop ? MOST_TILES.desktop : MOST_TILES.phone;

  // The groups are worked out from ids and times only, again when one of them or the Stockholm day changes (also with the page left open), not on every
  // tick of an upload's progress; the items themselves are looked up fresh.
  const clockDay = useDay(ideaDay);
  const today = now === undefined ? clockDay : ideaDay(now);
  const stamp = items.map((item) => `${item.id}:${item.createdAt}`).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stamp` stands for `items`, `today` for `now`.
  const grouped = useMemo(
    () =>
      groupIdeas(
        items.map(({ id, createdAt }) => ({ id, createdAt })),
        now ?? Date.now(),
      ),
    [stamp, today],
  );
  const byId = new Map(items.map((item) => [item.id, item]));
  const cards = grouped.cards.flatMap(({ id }) => byId.get(id) ?? []);
  // Three evenings at an event make fifty cards: a busy week (BUSY_WEEK cards or more, over two days or more) says
  // each day's name over its cards, in the overline the older groups use. A quiet week needs none: each card's time
  // already says when.
  const days = grouped.days.length > 1 && cards.length >= BUSY_WEEK ? grouped.days : [];

  // A card's menu put an idea back in the inbox (U on an Up next card): if it lands in a fold, the fold opens for it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new `reveal` asks.
  useEffect(() => {
    if (!reveal) return;
    for (const group of grouped.groups) {
      if (group.tiles.findIndex((tile) => tile.id === reveal) >= most) unfold(group.key);
    }
  }, [reveal]);

  // Opening a fold takes its button out of the page: focus goes to the first tile it added, not to the top of the page.
  const focusNext = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    const link = root.current?.querySelector<HTMLElement>(hrefOf(id));
    if (!link) return;
    focusNext.current = null;
    link.focus({ preventScroll: true });
  });

  // Back from an idea opened out of this page: it is in view (the router restores the scroll, but the page may have
  // drawn at another height), at the middle of the screen when it is not.
  useEffect(() => {
    const id = returning ? openedFrom.get(key) : undefined;
    if (!id) return;
    const put = () => {
      const link = root.current?.querySelector<HTMLElement>(hrefOf(id));
      if (!link) return;
      const box = link.getBoundingClientRect();
      if (box.top < 0 || box.bottom > window.innerHeight)
        link.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
    };
    let frame = requestAnimationFrame(() => {
      put();
      frame = requestAnimationFrame(put);
    });
    const later = window.setTimeout(put, 250);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(later);
    };
  }, [key, returning]);

  // Under day lines the cards' titles go one level down, as tiles go under their group's heading.
  const cardLevel = (days.length ? section + 1 : section) as 2 | 3 | 4;
  const tileLevel = (section + 1) as 3 | 4;
  // Runs of small groups share rows from md (decision 0098: IdeaGroups' `isSmall`); a big group is a block of its own.
  const blocks = grouped.groups.reduce<Array<Array<{ group: (typeof grouped.groups)[number]; index: number }>>>(
    (all, group, index) => {
      const last = all[all.length - 1];
      if (isSmall(group.tiles.length) && last && isSmall(last[0]?.group.tiles.length ?? 99))
        last.push({ group, index });
      else all.push([{ group, index }]);
      return all;
    },
    [],
  );
  // Where each small group starts on its row: after the one before and one empty column, else on the next row.
  const starts = new Map<string, number>();
  for (const block of blocks) {
    let used = 0;
    for (const { group } of block) {
      const k = group.tiles.length;
      const start = used === 0 || used + 1 + k > columns ? 1 : used + 2;
      starts.set(group.key, start);
      used = start - 1 + k;
    }
  }
  const drawGroup = (group: (typeof grouped.groups)[number], index: number, shared = false) => {
    // Two spare tiles are not worth a fold: it would cost as much as they do.
    const folded = !open.has(group.key) && group.tiles.length > most + 2;
    const shown = folded ? group.tiles.slice(0, most) : group.tiles;
    const span = Math.min(group.tiles.length, MOST_SMALL) as 1 | 2 | 3;
    return (
      <Section
        key={group.key}
        id={`when-${group.key}`}
        as={`h${section}`}
        size="overline"
        title={group.label}
        count={group.tiles.length}
        // The browser skips laying out the groups far below the screen (as the Journal's months); the padding keeps tiles' shadows unclipped.
        className={cn(!shared && !returning && (cards.length > 0 || index > 0) && "render-lazy -mx-2 px-2")}
      >
        <ul
          data-picks
          aria-label="Ideas"
          className={cn(
            "relative grid grid-cols-3 gap-2 md:gap-4",
            shared ? subColumns[span] : "md:grid-cols-5 xl:grid-cols-6",
          )}
        >
          <Reflow key={filterKey}>
            {shown.flatMap(({ id }) => {
              const item = byId.get(id);
              return item
                ? [
                    <IdeaTile
                      key={id}
                      item={item}
                      menu={menuFor(item)}
                      landing={landed(item)}
                      headingLevel={tileLevel}
                      unread={unread?.some((thread) => thread.itemId === id)}
                    />,
                  ]
                : [];
            })}
          </Reflow>
        </ul>
        {folded && (
          <FoldButton
            count={group.tiles.length - most}
            from={group.key.startsWith("m-") ? group.label : group.label.toLowerCase()}
            onOpen={() => {
              focusNext.current = group.tiles[most]?.id ?? null;
              unfold(group.key);
            }}
          />
        )}
      </Section>
    );
  };
  const drawCards = (list: ItemView[], clock = false) => (
    <ul
      data-picks
      aria-label="Ideas"
      className="relative grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-5 xl:grid-cols-4"
    >
      <Reflow key={filterKey}>
        {list.map((item) => (
          <IdeaCard
            key={item.id}
            item={item}
            person={person(item)}
            via={via(item)}
            landing={landed(item)}
            headingLevel={cardLevel}
            menu={menuFor(item)}
            clock={clock}
          />
        ))}
      </Reflow>
    </ul>
  );
  return (
    <div
      ref={root}
      className="flex flex-col gap-8 md:gap-10"
      onClickCapture={(event) => {
        const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[href^='/ideas/']");
        const id = link ? new URL(link.href).pathname.split("/")[2] : undefined;
        if (id) openedFrom.set(key, id);
      }}
    >
      {days.length > 0
        ? days.map((day, index) => {
            const dayCards = day.cards.flatMap(({ id }) => byId.get(id) ?? []);
            return (
              dayCards.length > 0 && (
                <Section
                  key={day.key}
                  id={`day-${day.key}`}
                  as={`h${section}`}
                  size="overline"
                  title={day.label}
                  // On a laptop the first day's name sits clearly under the filters, not between them and its cards.
                  className={cn(index === 0 && "md:mt-4")}
                >
                  {/* The day is said above: an earlier day's cards say their time of day, today's how long ago. */}
                  {drawCards(dayCards, day.key !== today)}
                </Section>
              )
            );
          })
        : cards.length > 0 && drawCards(cards)}
      {blocks.map((block) =>
        block.length === 1 && !isSmall(block[0]?.group.tiles.length ?? 0) ? (
          block[0] && drawGroup(block[0].group, block[0].index)
        ) : (
          // Small groups beside each other (from md): a month of two ideas needn't take a row of its own.
          <div
            key={block[0]?.group.key}
            className={cn(
              "flex flex-col gap-8 md:grid md:grid-cols-5 md:gap-x-4 md:gap-y-10 xl:grid-cols-6",
              !returning && (cards.length > 0 || (block[0]?.index ?? 0) > 0) && "render-lazy -mx-2 px-2",
            )}
          >
            {block.map(({ group, index }) => (
              <div
                key={group.key}
                style={{ "--col": `${starts.get(group.key) ?? 1} / span ${group.tiles.length}` } as CSSProperties}
                className={cn(
                  "min-w-0 md:[grid-column:var(--col)]",
                  // A heading may run on into the empty column after its group; the last group of a row has none, so
                  // its heading wraps inside its tiles rather than past the page's edge.
                  (starts.get(group.key) ?? 1) + group.tiles.length - 1 < columns &&
                    "[&_h2]:whitespace-nowrap [&_h3]:whitespace-nowrap",
                )}
              >
                {drawGroup(group, index, true)}
              </div>
            ))}
          </div>
        ),
      )}
    </div>
  );
}
