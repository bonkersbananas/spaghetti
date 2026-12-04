import { linkWords } from "@shared/links";
import { itemName } from "@/lib/item-name";
import type { ItemView } from "@/lib/items";

/** A few words that end on a whole word, never on a comma, a "for the" or a bare address: what a tile says in place of a title. */
export function tileWords(text: string, most = 32): string {
  const words = text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (words.length <= most) return words;
  const cut = words.slice(0, most);
  let end = cut.slice(0, cut.lastIndexOf(" ") > 12 ? cut.lastIndexOf(" ") : most);
  for (let before = ""; before !== end; ) {
    before = end;
    end = end.replace(/[\s,;:.\-–?!]+$/, "").replace(/\s+(for|the|a|an|of|in|to|with|and|on|is)$/i, "");
  }
  return `${end}…`;
}

/** A photo tile's name: the part before the first comma when the whole is long ("Wall switch plate, rounded"), so two lines never end on a comma and an ellipsis. */
export function tileName(text: string): string {
  const comma = text.indexOf(",");
  return text.length > 20 && comma > 6 ? text.slice(0, comma) : text;
}

/** What a picture-less tile's face says: the note's own words (links left out), else the name, else the words of its link. */
export function tileFace(item: ItemView): string {
  const link = item.note.match(/https?:\/\/\S+/)?.[0];
  return (
    tileWords(item.note) || tileWords(itemName(item).text) || tileWords(link ? (linkWords(link)?.words ?? "") : "")
  );
}
