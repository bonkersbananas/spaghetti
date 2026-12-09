import { lazy, type MouseEvent, Suspense, useState } from "react";
import { MiniCard } from "@/components/ui/MiniCard";
import { itemName } from "@/lib/item-name";
import type { ItemView } from "@/lib/items";
import { useLongPress } from "@/lib/long-press";
import { coverOf, fileThumbSrc, photoAlt, photoSrc, plateAlt } from "@/lib/previews";
import { useMediaQuery } from "@/lib/use-media-query";
import type { UpNextMenu } from "./IdeaCard";
import { hasWords, tileFace, tileName } from "./tile-words";

const CardMenu = lazy(() => import("./CardMenu").then((m) => ({ default: m.CardMenu })));

/**
 * An inbox idea as a small square tile (the older part of the page: see IdeaGroups): its cover and a short name, three
 * across on a phone and up to six on a laptop. A tap opens the idea. The card's menu is a "…" over the picture's corner
 * with a mouse (shown on hover or focus), and a long press on a touch screen (the tile lifts, one tick, and letting go
 * opens the sheet) or a right click anywhere: thirty dots on a phone's screen would drown the photos, and the idea's page
 * has every action. With no picture the note's own words fill the note's face, square like the photos beside it.
 */
export function IdeaTile({
  item,
  menu,
  unread,
  landing,
  headingLevel,
}: {
  item: ItemView;
  menu: UpNextMenu;
  unread?: boolean;
  landing?: boolean;
  headingLevel: 3 | 4;
}) {
  const cover = coverOf(item);
  const name = itemName(item);
  const mouse = useMediaQuery("(hover: hover) and (pointer: fine)");
  // Touch: a hold lifts the tile and its sheet mounts the first time it is needed.
  const [lifted, setLifted] = useState(false);
  const [opened, setOpened] = useState(false);
  const [open, setOpen] = useState(false);
  const hold = useLongPress(
    () => {
      setOpened(true);
      setOpen(true);
    },
    (target) => {
      // The lift replaces the pressed look (touch-press.ts lets go of it as the finger does).
      target?.removeAttribute("data-pressed");
      setLifted(!!target);
    },
  );
  // With a mouse a right click is the same as the "…": it presses that button, so the popover hangs from it.
  const rightClick = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.currentTarget.closest("li")?.querySelector<HTMLElement>("button[title='Options']")?.click();
  };
  const link = { to: "/ideas/$ideaId", params: { ideaId: item.id } } as const;
  const face =
    cover.kind === "photo" || cover.kind === "plate"
      ? {
          photo:
            cover.kind === "photo"
              ? { src: photoSrc(cover.photo.id, "thumb"), alt: photoAlt(item), color: cover.photo.color }
              : { src: fileThumbSrc(cover.file), alt: plateAlt(item), fit: "contain" as const },
          title: tileName(name.text),
          standIn: name.from === "none",
        }
      : {
          note: tileFace(item) || undefined,
          // A face that only says the quiet "Untitled idea" (a link with no words) says it quietly, as the card does.
          standIn: name.from === "none",
          // With words of its own on the face, a typed title is the name under it; else the face is the name.
          title: item.title?.trim() && hasWords(item) ? item.title.trim() : undefined,
        };
  return (
    <MiniCard
      fill
      tile
      headingLevel={headingLevel}
      landing={landing}
      unread={unread}
      className="md:w-full xl:w-full"
      link={link}
      press={mouse ? { onContextMenu: rightClick } : hold.handlers}
      lifted={lifted}
      corner={
        item.pending ? undefined : mouse ? (
          <Suspense fallback={null}>
            <CardMenu compact tile menu={menu} item={item} name={name.text} />
          </Suspense>
        ) : (
          opened && (
            <Suspense fallback={null}>
              <CardMenu
                sheet
                noButton
                controlled={{ open, onOpenChange: setOpen }}
                menu={menu}
                item={item}
                name={name.text}
              />
            </Suspense>
          )
        )
      }
      {...face}
    />
  );
}
