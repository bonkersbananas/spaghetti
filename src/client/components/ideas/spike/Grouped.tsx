import type { Person } from "@shared/api";
import { useState } from "react";
import { IdeaCard, type UpNextMenu } from "@/components/ideas/IdeaCard";
import { Button } from "@/components/ui/Button";
import { Reflow } from "@/components/ui/Reflow";
import { Section } from "@/components/ui/Section";
import type { ItemView } from "@/lib/items";
import { useIsDesktop } from "@/lib/use-media-query";
import { groupByWhen } from "./groups";
import { IdeaTile } from "./IdeaTile";

const DAY = 86_400_000;

/**
 * Option 2 (spike): the inbox grouped by when ideas came in, each group a Section (h3) in the inbox's section.
 * Full cards only for what is newest: ideas from the last 3 days, at most 6 on a phone and 8 on a laptop. Everything
 * else, the rest of this week and every older group, is a small square tile, folded after 9 (phone) or 12 (laptop).
 */
export function GroupedIdeas({
  items,
  person,
  via,
  menuFor,
  landed,
}: {
  items: ItemView[];
  person: (item: ItemView) => Person | undefined;
  via: (item: ItemView) => string | undefined;
  menuFor: (item: ItemView) => UpNextMenu;
  landed: (item: ItemView) => boolean;
}) {
  const isDesktop = useIsDesktop();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const now = Date.now();
  const cards = isDesktop ? 8 : 6;
  const fold = isDesktop ? 12 : 9;
  let spent = 0;
  return (
    <div className="flex flex-col gap-8 md:gap-10">
      {groupByWhen(items, now).map((group) => {
        const full = group.recent
          ? group.items.filter((item) => now - item.createdAt < 3 * DAY && spent++ < cards)
          : [];
        const tiles = group.items.filter((item) => !full.includes(item));
        const folded = !open.has(group.key) && tiles.length > fold + 2;
        const shown = folded ? tiles.slice(0, fold) : tiles;
        return (
          <Section
            key={group.key}
            id={`when-${group.key}`}
            as="h3"
            size="title"
            title={<span className="text-ink">{group.label}</span>}
            count={group.items.length}
            className="gap-3 md:gap-4"
          >
            {full.length > 0 && (
              <ul
                data-picks
                aria-label={group.label}
                className="relative grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-5 xl:grid-cols-4"
              >
                <Reflow>
                  {full.map((item) => (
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
            {tiles.length > 0 && (
              <ul
                data-picks
                aria-label={`${group.label}, smaller`}
                className="relative grid grid-cols-3 gap-2 md:grid-cols-5 md:gap-4 xl:grid-cols-6"
              >
                {shown.map((item) => (
                  <IdeaTile key={item.id} item={item} />
                ))}
              </ul>
            )}
            {folded && (
              <Button
                variant="quiet"
                size="sm"
                className="self-start"
                onClick={() => setOpen(new Set(open).add(group.key))}
              >
                See all {tiles.length} {full.length ? "more " : ""}from {group.label.toLowerCase()}
              </Button>
            )}
          </Section>
        );
      })}
    </div>
  );
}
