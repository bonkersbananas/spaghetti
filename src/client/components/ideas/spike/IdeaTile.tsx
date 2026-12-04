import { MiniCard } from "@/components/ui/MiniCard";
import type { ItemView } from "@/lib/items";
import { fileThumbSrc, photoSrc } from "@/lib/previews";
import { cardName, photoAlt, plateAlt, plateCover, shortenLinks } from "../IdeaCard";

/** An older idea as a small tile: the cover and its name, three across on a phone, six on a laptop (spike). */
export function IdeaTile({ item, wide }: { item: ItemView; wide?: boolean }) {
  const cover = item.photos[0];
  const plate = cover ? undefined : plateCover(item);
  return (
    <MiniCard
      {...(wide ? { roomy: true, gridScale: true } : { fill: true, className: "md:w-full xl:w-full" })}
      link={{ to: "/ideas/$ideaId", params: { ideaId: item.id } }}
      photo={
        cover
          ? { src: photoSrc(cover.id, "thumb"), alt: photoAlt(item), color: cover.color }
          : plate
            ? { src: fileThumbSrc(plate), alt: plateAlt(item), fit: "contain" }
            : undefined
      }
      note={item.note ? shortenLinks(item.note) : undefined}
      {...cardName(item, !cover && !plate)}
    />
  );
}
