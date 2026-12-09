import { linkWords } from "@shared/links";
import { itemName } from "@/lib/item-name";
import type { ItemView } from "@/lib/items";

/** A photo tile's name: the part before the first comma when the whole is long ("Wall switch plate, rounded"), so two lines never end on a comma and an ellipsis. */
export function tileName(text: string): string {
  const comma = text.indexOf(",");
  return text.length > 20 && comma > 6 ? text.slice(0, comma) : text;
}

/** A note's own words with its links left out (a bare address says nothing on a tile), collapsed to one paragraph. */
const wordsOf = (text: string) =>
  text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The most a tile's face is given: the face fills its square with whole lines and fades out at its end, so more is cut by it, not here. */
const FACE_MOST = 260;

/** What a picture-less tile's face says: the note's own words (links left out), else the name, else the words of its link. */
export function tileFace(item: ItemView): string {
  const link = item.note.match(/https?:\/\/\S+/)?.[0];
  return (
    wordsOf(item.note).slice(0, FACE_MOST) ||
    wordsOf(itemName(item).text).slice(0, FACE_MOST) ||
    (link ? (linkWords(link)?.words ?? "") : "")
  );
}

/** Whether the note has words of its own beyond its links (then a typed title is the name under the face). */
export const hasWords = (item: ItemView) => wordsOf(item.note).length > 0;

// A name made from a note (its first sentence, ending on a whole word) is shared/item-name.ts's, so it is tested and read from one place.
export { noteName } from "@shared/item-name";
