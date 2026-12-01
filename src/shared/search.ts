/**
 * Search terms: how a typed query becomes an SQLite FTS5 MATCH expression
 * (in the Worker) and which words get highlighted (in the app). Both sides
 * read the query the same way, so what is marked is what matched.
 */

import { BUILT_IN_TAGS, type TagDefinition, type TagKind } from "./attempts.ts";
import { partWords } from "./item-name.ts";
import { findLinks, shortUrl } from "./links.ts";

export interface SearchTerm {
  /** Lowercase, without accents: "petg", "warp". */
  text: string;
  /** Matches words that start with it ("warp" finds "warping"). */
  prefix: boolean;
  /** Other words that mean the same ("skev" is "warping" in Swedish): any of them matches too, as a word start. */
  also?: string[];
  /** Other words that mean the same, but only as whole words ("lids" is "lid", not every word that starts lid; "jul" is not July). */
  whole?: string[];
}

/** At most this many words of a query are used. */
export const MAX_TERMS = 8;

/**
 * Short material names that are whole words, not the start of others: "PLA"
 * shouldn't find every "plate" and "planter", nor "PA" every "part".
 */
export const EXACT_WORDS = new Set(["pla", "pa", "pc", "abs"]);

/** Lowercase, without accents, the way FTS5's unicode61 tokenizer (remove_diacritics 2) reads text. */
export function fold(text: string): string {
  return text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** The words of a text, as the index splits them. */
export function words(text: string): string[] {
  return fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** "PETG warp" → petg (prefix), warp (prefix). Empty when there is nothing to look for. */
export function searchTerms(query: string): SearchTerm[] {
  const seen = new Set<string>();
  const terms: SearchTerm[] = [];
  for (const word of words(query)) {
    if (seen.has(word)) continue;
    seen.add(word);
    terms.push({ text: word, prefix: !EXACT_WORDS.has(word) });
    if (terms.length === MAX_TERMS) break;
  }
  return terms;
}

/** Whether a word of the text matches one of the terms. */
export function matchesTerm(word: string, terms: readonly SearchTerm[]): boolean {
  const folded = fold(word);
  return terms.some((term) => (term.prefix ? folded.startsWith(term.text) : folded === term.text));
}

/**
 * The FTS5 expression for the terms: every term must match (AND), each as a
 * quoted token so nothing typed is read as FTS syntax. A term that starts a
 * word of a tag's label but none of its slug ("drying" → "Drying helped",
 * stored as dried-filament-helped) also finds that tag.
 */
export function ftsQuery(
  terms: readonly SearchTerm[],
  customTags: readonly (TagDefinition & { kind: TagKind })[] = [],
) {
  const tags = [
    ...BUILT_IN_TAGS.failure.map((tag) => ({ ...tag, kind: "failure" as const })),
    ...BUILT_IN_TAGS.success.map((tag) => ({ ...tag, kind: "success" as const })),
    ...customTags,
  ];
  const groups = terms.map((term) => {
    const token = ftsToken(term.text, term.prefix);
    const others = [
      ...(term.also ?? []).map((other) => ftsToken(other, true)),
      ...(term.whole ?? []).map((other) => ftsToken(other, false)),
    ];
    const viaLabel = tags
      .filter(
        (tag) =>
          words(tag.label).some((word) => (term.prefix ? word.startsWith(term.text) : word === term.text)) &&
          !words(tag.slug).some((word) => word.startsWith(term.text)),
      )
      .map((tag) => `tags : "${words(tag.slug).join(" ")}"`);
    const options = [token, ...others, ...viaLabel];
    return options.length > 1 ? `(${options.join(" OR ")})` : token;
  });
  // Two words typed apart may be one word in the index ("hot dog" is "hotdog" in a file name, "key ring" is
  // "keyring"): each neighbouring pair of plain words is also tried as the one word.
  const alternatives = [groups.join(" AND ")];
  for (let i = 0; i + 1 < terms.length; i++) {
    const [a, b] = [terms[i], terms[i + 1]];
    if (!a || !b || !joinable(a) || !joinable(b)) continue;
    const joined = ftsToken(a.text + b.text, b.prefix);
    alternatives.push([...groups.slice(0, i), joined, ...groups.slice(i + 2)].join(" AND "));
  }
  return alternatives.length > 1 ? alternatives.map((one) => `(${one})`).join(" OR ") : (alternatives[0] ?? "");
}

/** A plain word of letters, long enough to be half of a compound ("dog", not "v3" or "0.4"). */
const joinable = (term: SearchTerm) => term.prefix && /^[a-z]{3,}$/.test(term.text);

/** One word as an FTS5 string; "0.4" is the phrase "0 4", which is how the index splits it. */
function ftsToken(text: string, prefix: boolean) {
  const pieces = text.match(/[\p{L}\p{N}]+/gu) ?? [text];
  return `"${pieces.join(" ")}"${prefix ? "*" : ""}`;
}

/** A piece of text, marked when it matched. */
export interface Segment {
  text: string;
  match: boolean;
}

/** Splits text into matched and plain pieces, word by word. */
export function highlight(text: string, terms: readonly SearchTerm[]): Segment[] {
  if (!terms.length || !text) return text ? [{ text, match: false }] : [];
  const segments: Segment[] = [];
  let last = 0;
  for (const found of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const start = found.index ?? 0;
    if (!matchesTerm(found[0], terms)) continue;
    if (start > last) segments.push({ text: text.slice(last, start), match: false });
    segments.push({ text: found[0], match: true });
    last = start + found[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last), match: false });
  return segments;
}

/**
 * The print file name worth showing under a result: the first of `names` with a word that some term matches, when
 * that term matches nothing the row already shows (`visible`). A result whose own words matched needs no line.
 */
export function printNameMatch(
  names: readonly string[],
  visible: readonly string[],
  terms: readonly SearchTerm[],
): string | null {
  const seen = (text: string, term: SearchTerm) => words(text).some((word) => matchesTerm(word, [term]));
  const open = terms.filter((term) => !visible.some((text) => seen(text, term)));
  if (!open.length) return null;
  return names.find((name) => open.some((term) => seen(name, term))) ?? null;
}

/**
 * A long text cut to fit `max` characters around its first matched word, with … where it was cut, so a match at
 * the end of a long file name ("…-v4(3)-12-2") stays in view instead of being truncated away.
 */
export function excerpt(text: string, terms: readonly SearchTerm[], max = 34): string {
  if (text.length <= max) return text;
  let at = 0;
  for (const found of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (matchesTerm(found[0], terms)) {
      at = found.index ?? 0;
      break;
    }
  }
  const start = Math.max(0, Math.min(at - Math.floor(max / 4), text.length - max));
  const end = Math.min(text.length, start + max);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

/** The markers FTS5's snippet() puts around matched words in a long note. */
export const SNIPPET_OPEN = "\u{E000}";
export const SNIPPET_CLOSE = "\u{E001}";

/** Splits a snippet from the server into matched and plain pieces. */
export function snippetSegments(snippet: string): Segment[] {
  const segments: Segment[] = [];
  for (const part of snippet.split(SNIPPET_OPEN)) {
    const close = part.indexOf(SNIPPET_CLOSE);
    if (close === -1) {
      if (part) segments.push({ text: part, match: false });
      continue;
    }
    segments.push({ text: part.slice(0, close), match: true });
    const rest = part.slice(close + SNIPPET_CLOSE.length);
    if (rest) segments.push({ text: rest, match: false });
  }
  return segments;
}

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
    if (cutAtEnd) push("…", false);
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
