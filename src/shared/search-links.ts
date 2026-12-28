import { partWords } from "./item-name.ts";
import { findLinks, shortUrl } from "./links.ts";
import { highlight, type Segment, words } from "./search.ts";

/** Parts of an address that say what kind of page it is, not which: never what a link is named by. */
const GENERIC_PARTS = new Set(
  (
    "files file comments comment prints print watch view model models p en se sv us uk de fr thing things design " +
    "designs product products item items download downloads makes make remixes remix"
  ).split(" "),
);

/** The longest a shortened link is, in characters. */
const LINK_MAX = 40;

/** Cut at a number of characters (code points, so an emoji is never split), with … where it was cut. */
const cut = (text: string, max: number) => {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
};

/**
 * A link as a result shows it: the site and the words of the address part that names the page ("printables.com · Bath
 * tugboat"), never the whole URL. The part holding a word that matched names it; else the last part that has words
 * and isn't a kind of page ("files", "comments", an id); else the site alone. `matched` are the folded matched words.
 */
export function shortLink(url: string, matched: readonly string[] = []): string {
  const [site = "", ...path] = (shortUrl(url).split(/[?#]/)[0] ?? "").split("/");
  const named = path
    .filter((part) => part && !GENERIC_PARTS.has(part.toLowerCase()))
    .flatMap((part) => {
      const found = partWords(part);
      return found ? [found] : [];
    });
  const pick = named.find((found) => words(found).some((word) => matched.includes(word))) ?? named.at(-1);
  return cut(pick ? `${site} · ${pick}` : site, LINK_MAX);
}

/** A snippet may start inside a link: "…printables.com/model/…" at its very start is still one. */
const CUT_START_LINK = /^…[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}\/[^\s<>"']*/u;

/**
 * Segments with every link in them shortened (shortLink), only the matched word of a link still marked. An address
 * cut in two by a match (the marks of a snippet) is still found whole, and a "…" where the snippet cut it stays
 * after the short form.
 */
export function shortenLinks(segments: readonly Segment[]): Segment[] {
  const plain = segments.map((piece) => piece.text).join("");
  const found = findLinks(plain).map((link) => ({ ...link, lead: "" }));
  const first = CUT_START_LINK.exec(plain);
  if (first && !found.some((link) => link.start === 0)) {
    found.unshift({ url: `https://${first[0].slice(1)}`, start: 1, end: first[0].length, lead: "" });
  }
  if (!found.length) return [...segments];
  const marked: boolean[] = segments.flatMap((piece) => Array.from({ length: piece.text.length }, () => piece.match));
  const result: Segment[] = [];
  const push = (text: string, match: boolean) => {
    if (!text) return;
    const last = result[result.length - 1];
    if (last && last.match === match) last.text += text;
    else result.push({ text, match });
  };
  let at = 0;
  const flush = (end: number) => {
    for (let i = at; i < end; i++) push(plain[i] ?? "", marked[i] ?? false);
  };
  for (const link of found) {
    flush(link.start);
    // A "…" the snippet cut the address with is not part of it.
    const cutAtEnd = plain.slice(link.start, link.end).endsWith("…");
    const url = cutAtEnd ? link.url.slice(0, -1) : link.url;
    // The words the marks cover: what is not marked becomes a space, so two marks never run into one word.
    const matchedWords = words(
      Array.from(plain.slice(link.start, link.end), (char, i) => (marked[link.start + i] ? char : " ")).join(""),
    );
    const short = shortLink(url, matchedWords);
    for (const piece of highlightWords(short, matchedWords)) push(piece.text, piece.match);
    // One "…" says it, whether the snippet cut the address or its short form was too long.
    if (cutAtEnd && !short.endsWith("…")) push("…", false);
    at = link.end;
  }
  flush(plain.length);
  return result;
}

/** A text with only the words in `matched` marked. */
function highlightWords(text: string, matched: readonly string[]): Segment[] {
  if (!matched.length) return [{ text, match: false }];
  return highlight(
    text,
    matched.map((word) => ({ text: word, prefix: false })),
  );
}
