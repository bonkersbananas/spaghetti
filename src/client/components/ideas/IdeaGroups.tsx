import type { Person } from "@shared/api";
import { groupIdeas } from "@shared/idea-groups";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { IdeaCard, type UpNextMenu } from "@/components/ideas/IdeaCard";
import { IdeaTile } from "@/components/ideas/IdeaTile";
import { Button } from "@/components/ui/Button";
import { Reflow } from "@/components/ui/Reflow";
import { Section } from "@/components/ui/Section";
import type { ItemView } from "@/lib/items";
import { unreadQuery } from "@/lib/unread-comments";
import { useIsDesktop } from "@/lib/use-media-query";

/** Full cards at most: a phone's three rows of two, a laptop's two rows of four. */
export const MOST_CARDS = { phone: 6, desktop: 8 };
/** Tiles shown before "See all": three rows on a phone (three across), two on a laptop (six across). */
export const MOST_TILES = { phone: 9, desktop: 12 };

interface IdeaGroupsProps {
  items: ItemView[];
  person: (item: ItemView) => Person | undefined;
  via: (item: ItemView) => string | undefined;
  menuFor: (item: ItemView) => UpNextMenu;
  landed: (item: ItemView) => boolean;
  /** The clock the groups are cut by (tests and the styleguide pin it); the real time by default. */
  now?: number;
}

/**
 * The inbox in time (decision 0092): a group for "This week", "Last week" and each earlier month, each a `Section`
 * titled in full ink inside the inbox's. The newest ideas (the last three days, 6 cards on a phone, 8 on a laptop) are
 * full cards; everything else is a square tile, three across on a phone and up to six on a laptop. A group with more
 * than a few rows of tiles folds the rest behind "See all N from …", which opens in place and stays open. Only what is
 * shown is in the page, so J and K walk what is shown. Every list is named "Ideas" and sits in the section its heading names.
 */
export function IdeaGroups({ items, person, via, menuFor, landed, now = Date.now() }: IdeaGroupsProps) {
  const isDesktop = useIsDesktop();
  const unread = useQuery(unreadQuery).data?.threads;
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const groups = groupIdeas(items, now, { cards: isDesktop ? MOST_CARDS.desktop : MOST_CARDS.phone });
  const most = isDesktop ? MOST_TILES.desktop : MOST_TILES.phone;
  return (
    <div className="flex flex-col gap-8 md:gap-10">
      {groups.map((group, index) => {
        // Two spare tiles are not worth a fold: it would cost as much as they do.
        const folded = !open.has(group.key) && group.tiles.length > most + 2;
        const shown = folded ? group.tiles.slice(0, most) : group.tiles;
        return (
          <Section
            key={group.key}
            id={`when-${group.key}`}
            as="h3"
            size="title"
            title={<span className="text-ink">{group.label}</span>}
            count={group.items.length}
            // The browser skips laying out the groups far below the screen (as the Journal's months); the padding keeps tiles' shadows unclipped.
            className={`gap-3 md:gap-4 ${index > 0 ? "render-lazy -mx-2 px-2" : ""}`}
          >
            {group.cards.length > 0 && (
              <ul
                data-picks
                aria-label="Ideas"
                className="relative grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-5 xl:grid-cols-4"
              >
                <Reflow>
                  {group.cards.map((item) => (
                    <IdeaCard
                      key={item.id}
                      item={item}
                      person={person(item)}
                      via={via(item)}
                      landing={landed(item)}
                      headingLevel={3}
                      menu={menuFor(item)}
                    />
                  ))}
                </Reflow>
              </ul>
            )}
            {shown.length > 0 && (
              <ul
                data-picks
                aria-label="Ideas"
                className="relative grid grid-cols-3 gap-2 md:grid-cols-5 md:gap-4 xl:grid-cols-6"
              >
                <Reflow>
                  {shown.map((item) => (
                    <IdeaTile
                      key={item.id}
                      item={item}
                      menu={menuFor(item)}
                      landing={landed(item)}
                      unread={unread?.some((thread) => thread.itemId === item.id)}
                    />
                  ))}
                </Reflow>
              </ul>
            )}
            {folded && (
              <Button
                variant="quiet"
                size="sm"
                className="-ml-3 self-start"
                onClick={() => setOpen(new Set(open).add(group.key))}
              >
                See all {group.tiles.length} {group.cards.length ? "more " : ""}from{" "}
                {group.key.startsWith("m-") ? group.label : group.label.toLowerCase()}
              </Button>
            )}
          </Section>
        );
      })}
    </div>
  );
}
