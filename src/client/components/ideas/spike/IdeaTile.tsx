import { linkWords } from "@shared/links";
import { MiniCard } from "@/components/ui/MiniCard";
import { itemName } from "@/lib/item-name";
import type { ItemView } from "@/lib/items";
import { fileThumbSrc, photoSrc } from "@/lib/previews";
import { photoAlt, plateAlt, plateCover } from "../IdeaCard";

/** A few words that end on a whole word, never on a comma or a bare address: what a note tile says. */
export function tileWords(text: string, most = 32): string {
  const words = text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (words.length <= most) return words;
  const cut = words.slice(0, most);
  const whole = cut.slice(0, cut.lastIndexOf(" ") > 12 ? cut.lastIndexOf(" ") : most);
  let end = whole;
  for (let before = ""; before !== end; ) {
    before = end;
    end = end.replace(/[\s,;:.\-–?!]+$/, "").replace(/\s+(for|the|a|an|of|in|to|with|and|on|is)$/i, "");
  }
  return `${end}…`;
}

/** A name for a tile: the part before the first comma when the whole is long ("Wall switch plate, rounded"), so two lines never end on a comma and an ellipsis. */
function tileName(text: string): string {
  const comma = text.indexOf(",");
  return text.length > 20 && comma > 6 ? text.slice(0, comma) : text;
}

/** An idea as a small square tile: the cover and its name, three across on a phone, six on a laptop (spike). `wide` is the lead row's size. */
export function IdeaTile({ item, wide }: { item: ItemView; wide?: boolean }) {
  const cover = item.photos[0];
  const plate = cover ? undefined : plateCover(item);
  const name = itemName(item);
  const size = wide ? { roomy: true, gridScale: true } : { fill: true, tile: true, className: "md:w-full xl:w-full" };
  const to = { to: "/ideas/$ideaId", params: { ideaId: item.id } } as const;
  if (cover || plate) {
    return (
      <MiniCard
        {...size}
        link={to}
        photo={
          cover
            ? { src: photoSrc(cover.id, "thumb"), alt: photoAlt(item), color: cover.color }
            : plate
              ? { src: fileThumbSrc(plate), alt: plateAlt(item), fit: "contain" }
              : undefined
        }
        title={tileName(name.text)}
        standIn={name.from === "none"}
      />
    );
  }
  // No picture: the note's own words (links left out), else the name, on the note's face.
  const words = tileWords(item.note);
  const link = item.note.match(/https?:\/\/\S+/)?.[0];
  const face = words || tileWords(name.text) || tileWords(link ? (linkWords(link)?.words ?? "") : "");
  const title = item.title?.trim();
  return <MiniCard {...size} link={to} note={face || undefined} title={words && title ? title : undefined} />;
}
