import { joinNames, type NameUse, nameKey, namesIn, nameUses, peopleFirst } from "@shared/for-names";
import { JOINER } from "@shared/people";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { type ItemView, itemKeys } from "@/lib/items";
import { peopleQuery, sessionQuery } from "@/lib/queries";
import { ToggleChip } from "./Chip";
import { foldOffers, OfferRow, type useChipPick } from "./offers";

const FOLD = 5;
/** What a "for" line holds, as the server takes it. */
export const MAX_FOR = 80;

/** Under the sticky bar at the top: the line itself is never scrolled higher than this. */
const TOP = 72;

/** Scrolls until the chips are above the keyboard and a phone's bars at the bottom, the line staying in sight. */
function clearOfBars(chips: HTMLElement) {
  const view = window.visualViewport;
  let bottom = view ? view.offsetTop + view.height : window.innerHeight;
  for (const bar of document.querySelectorAll("[data-action-bar], nav[aria-label=Sections]")) {
    const box = bar.getBoundingClientRect();
    if (box.height && box.top > window.innerHeight / 3) bottom = Math.min(bottom, box.top);
  }
  const over = chips.getBoundingClientRect().bottom + 8 - bottom;
  const room = (chips.previousElementSibling?.getBoundingClientRect().top ?? 0) - TOP;
  if (over > 0 && room > 0) window.scrollBy({ top: Math.min(over, room), behavior: "instant" });
}

interface ForNamesProps {
  /** The line as it stands. */
  line: string;
  /** The line as it was when it took the focus. */
  opened: string;
  /** Typed in since it was opened or a name was picked: the last name narrows the chips, and a tap completes it. */
  typed: boolean;
  /** The idea or build the line is on: its own names don't count, so the chips keep their places while it changes. */
  itemId: string;
  chips: Pick<ReturnType<typeof useChipPick>, "pick" | "end">;
  /** A chip was tapped: the line as it now reads, and whether that took a name off. */
  onPick: (line: string, tookOff: boolean) => void;
  /** "N more" was tapped: the focus goes back to the line. */
  onMore: () => void;
}

/**
 * The names used before, as chips under the "for" line being edited (`ForField`), in `TagField`'s manners. A tap names
 * them; with someone named it adds the other ("Sam & Mila"), and a tap on one who is named takes them off. Loaded
 * before the line is tapped (`for-names-load`).
 */
export default function ForNames({ line, opened, typed, itemId, chips, onPick, onMore }: ForNamesProps) {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(sessionQuery);
  const { data: people } = useQuery(peopleQuery);
  const [unfolded, setUnfolded] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // What the app holds already, read once as the line opens: no request, and nothing reshuffles under a finger.
  const uses = useMemo(() => {
    const held = (["ideas", "builds"] as const).flatMap(
      (list) => queryClient.getQueryData<ItemView[]>(itemKeys.list(list)) ?? [],
    );
    const used = nameUses(
      held.filter((item) => item.id !== itemId),
      people,
    );
    // A name only this line has is offered too, so that it can be taken off.
    const own = nameUses([{ forWhom: opened, createdAt: 0 }], people);
    return [...used, ...own.filter((one) => !used.some((use) => use.key === one.key))];
  }, [queryClient, itemId, people, opened]);

  const keyOf = (name: string) => nameKey(name, people);
  const names = namesIn(line);
  // The name being typed at the line's end, if one is: the chips narrow to it. A last name that was there when the line
  // opened isn't being typed (an earlier one is being changed).
  const tail = line.split(JOINER).at(-1)?.trim() ?? "";
  const last = typed && !namesIn(opened).includes(tail) ? tail : "";
  const before = last ? names.slice(0, -1) : names;
  const named = new Set(before.map(keyOf));
  const label = (use: NameUse) => (use.personId && use.personId === me?.id ? "You" : use.name);

  let offers = uses;
  let hidden = 0;
  if (last) {
    const part = last.toLocaleLowerCase("en");
    const open = uses.filter((use) => !named.has(use.key));
    // The chip's own words count too: "you" finds your chip.
    const says = (use: NameUse) => [use.key, label(use).toLocaleLowerCase("en")];
    const starts = open.filter((use) => says(use).some((words) => words.startsWith(part)));
    const holds = open.filter((use) => !starts.includes(use) && says(use).some((words) => words.includes(part)));
    offers = [...starts, ...holds].slice(0, 8);
  } else {
    ({ shown: offers, hidden } = foldOffers(peopleFirst(uses, FOLD), {
      fold: FOLD,
      label,
      picked: (use) => named.has(use.key),
      expanded: unfolded,
    }));
  }

  // Over a phone's keyboard without a scroll by hand: the page moves just enough, and again as the keyboard comes up.
  const some = offers.length > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: "N more" makes the chips taller: look again.
  useEffect(() => {
    if (!some) return;
    const show = () => box.current && clearOfBars(box.current);
    show();
    window.visualViewport?.addEventListener("resize", show);
    return () => window.visualViewport?.removeEventListener("resize", show);
  }, [some, unfolded]);

  if (!some) return null;
  return (
    // The room under the chips keeps them with the line, apart from the tags and toggles that follow.
    <div ref={box} className="pb-2">
      <OfferRow
        label="Names used before"
        hidden={hidden}
        onPointerDown={chips.pick.onPointerDown}
        onMore={() => {
          chips.end();
          setUnfolded(true);
          onMore();
        }}
      >
        {offers.map((use) => {
          const on = !last && named.has(use.key);
          const next = joinNames(
            on
              ? before.filter((name) => keyOf(name) !== use.key)
              : [...before.filter((name) => keyOf(name) !== use.key), use.name],
          );
          return (
            <ToggleChip
              key={use.key}
              selected={on}
              // A status of this idea or build, as Up next is: ink means a picked filter.
              tone="semolina"
              className="max-w-full"
              disabled={next.length > MAX_FOR}
              {...chips.pick}
              onClick={() => {
                chips.end();
                onPick(next, on);
              }}
            >
              <span className="min-w-0 truncate">{label(use)}</span>
            </ToggleChip>
          );
        })}
      </OfferRow>
    </div>
  );
}
