import { highlight, joinMarks, type SearchTerm, type Segment } from "@shared/search";
import { shortenLinks } from "@shared/search-links";
import { keepUnits } from "@shared/typography";
import { cn } from "@/lib/cn";

interface HighlightProps {
  /** The text, with the words that start with a search term marked… */
  text?: string;
  terms?: readonly SearchTerm[];
  /** …or pieces already marked (a snippet from the server). */
  segments?: Segment[];
  className?: string;
}

/**
 * Text with the words a search matched marked on a semolina highlight, like
 * a pen stroke in a notebook. Used in search results.
 */
export function Highlight({ text = "", terms = [], segments, className }: HighlightProps) {
  const pieces = joinMarks(shortenLinks(segments ?? highlight(text, terms)));
  return (
    <span className={className}>
      {pieces.map((piece, index) => {
        // A mark's padding only opens beside a space: inside one word ("cable-comb-v2", "ab" of "abc") it would
        // leave gaps around the hyphen, so a mark next to a letter or a hyphen sits flush against it.
        const before = pieces[index - 1]?.text.at(-1);
        const after = pieces[index + 1]?.text.at(0);
        const roomBefore = before === undefined || /\s/.test(before);
        const roomAfter = after === undefined || /\s/.test(after);
        const markClass = cn(
          "bg-semolina-soft text-ink rounded-xs box-decoration-clone",
          roomBefore && "pl-0.5",
          roomAfter && "pr-0.5",
        );
        return piece.match ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the pieces are a fixed split of this text.
          <mark key={index} className={markClass}>
            {keepUnits(piece.text)}
          </mark>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the pieces are a fixed split of this text.
          <span key={index}>{keepUnits(piece.text)}</span>
        );
      })}
    </span>
  );
}
