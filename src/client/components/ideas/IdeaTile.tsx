import { modelOf } from "@shared/model-mark";
import { lazy, Suspense } from "react";
import { MiniCard } from "@/components/ui/MiniCard";
import { ModelMark } from "@/components/ui/ModelMark";
import { itemName } from "@/lib/item-name";
import type { ItemView } from "@/lib/items";
import { coverOf, fileThumbSrc, photoAlt, photoSrc, plateAlt } from "@/lib/previews";
import type { UpNextMenu } from "./IdeaCard";
import { tileFace, tileName, tileWords } from "./tile-words";

const CardMenu = lazy(() => import("./CardMenu").then((m) => ({ default: m.CardMenu })));

/**
 * An inbox idea as a small square tile (the older half of the page: see IdeaGroups): its cover and a short name, three
 * across on a phone and up to six on a laptop. A tap opens the idea; the "…" over the picture's corner holds the card's
 * menu; a model's small sticker sits on the opposite corner. With no picture the note's own few words stand on the note's
 * face (`tileFace`), at the same size as the photos beside it.
 */
export function IdeaTile({
  item,
  menu,
  unread,
  landing,
}: {
  item: ItemView;
  menu: UpNextMenu;
  unread?: boolean;
  landing?: boolean;
}) {
  const cover = coverOf(item);
  const name = itemName(item);
  const model = modelOf(item);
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
          // With words of its own on the face, a typed title is the name under it; else the face is the name.
          title: item.title?.trim() && tileWords(item.note) ? item.title.trim() : undefined,
        };
  return (
    <MiniCard
      fill
      tile
      headingLevel={4}
      landing={landing}
      unread={unread}
      className="md:w-full xl:w-full"
      link={link}
      mark={model ? <ModelMark mark={model} small /> : undefined}
      corner={
        item.pending ? undefined : (
          <Suspense fallback={null}>
            <CardMenu compact tile menu={menu} item={item} name={name.text} />
          </Suspense>
        )
      }
      {...face}
    />
  );
}
