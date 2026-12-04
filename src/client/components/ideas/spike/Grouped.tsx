import type { Person } from "@shared/api";
import { useState } from "react";
import { IdeaCard, type UpNextMenu } from "@/components/ideas/IdeaCard";
import { Reflow } from "@/components/ui/Reflow";
import { Section } from "@/components/ui/Section";
import type { ItemView } from "@/lib/items";
import { useIsDesktop } from "@/lib/use-media-query";
import { groupByWhen } from "./groups";
import { IdeaTile } from "./IdeaTile";

/** Option 2 (spike): the inbox grouped by when ideas came in. This week and last week are full cards; older months are small tiles, folded after a few rows. */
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
  const groups = groupByWhen(items);
  const fold = isDesktop ? 12 : 9;
  return (
    <div className="flex flex-col gap-8 md:gap-10" data-picks-wrap>
      {groups.map((group) => {
        const folded = !group.recent && !open.has(group.key) && group.items.length > fold + 2;
        const shown = folded ? group.items.slice(0, fold) : group.items;
        return (
          <Section
            key={group.key}
            id={`when-${group.key}`}
            title={group.label}
            size="title"
            count={group.items.length}
            className="gap-3 md:gap-4"
          >
            {group.recent ? (
              <ul
                data-picks
                aria-label={group.label}
                className="relative grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-5 xl:grid-cols-4"
              >
                <Reflow>
                  {shown.map((item) => (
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
            ) : (
              <>
                <ul
                  data-picks
                  aria-label={group.label}
                  className="relative grid grid-cols-3 gap-2 md:grid-cols-5 md:gap-4 xl:grid-cols-6"
                >
                  {shown.map((item) => (
                    <IdeaTile key={item.id} item={item} />
                  ))}
                </ul>
                {folded && (
                  <button
                    type="button"
                    onClick={() => setOpen(new Set(open).add(group.key))}
                    className="pressable focus-ring text-small text-ink-soft touch-target decoration-ink-faint relative self-start rounded-full px-1 font-medium underline underline-offset-4"
                  >
                    {group.items.length - fold} more from {group.label}
                  </button>
                )}
              </>
            )}
          </Section>
        );
      })}
    </div>
  );
}
