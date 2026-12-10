/**
 * The limits on an idea's or build's words, and how a capture that goes past them is kept rather than refused: a
 * refused capture is a capture lost, since the outbox can't put it back (docs/save-layer.md).
 */

/** The most characters a title holds: the fields stop here. */
export const MAX_TITLE = 200;

/**
 * The most characters a note's field lets people type. A capture with a longer note (a pasted article) keeps it whole,
 * and the note stays editable: it may shrink, never grow past what it has (the field stops typing at this length).
 */
export const MAX_NOTE = 20_000;

/**
 * Past this a capture's note is cut. Lists, search answers and the offline copy carry whole notes to every screen, so
 * the ceiling stays near what a long pasted article needs. It is a limit nobody types to; it only keeps a runaway
 * request from being refused.
 */
export const MAX_KEPT_NOTE = 100_000;

/**
 * The first `length` characters (UTF-16 units, as a field's maxLength counts) of a text, without cutting an emoji or
 * any other surrogate pair in two.
 */
export function clipText(text: string, length: number) {
  if (text.length <= length) return text;
  const code = text.charCodeAt(length - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? length - 1 : length);
}

/**
 * A capture's title and note as the server keeps them. A title over MAX_TITLE is cut at the last space that leaves at
 * least half of it (else at the limit), and the rest goes to the start of the note, so it reads on from the title. The
 * note is kept whole up to MAX_KEPT_NOTE.
 */
export function keepCaptureWords(title: string | null, note: string): { title: string | null; note: string } {
  let kept = title;
  let words = note;
  if (title && title.length > MAX_TITLE) {
    const cut = clipText(title, MAX_TITLE);
    const space = cut.search(/\s\S*$/);
    const at = space >= MAX_TITLE / 2 ? space : cut.length;
    kept = title.slice(0, at).trim() || null;
    const rest = title.slice(at).trim();
    words = rest && note ? `${rest}\n\n${note}` : rest || note;
  }
  words = clipText(words, MAX_KEPT_NOTE);
  return { title: kept, note: words };
}

/**
 * Whether a change of note may be saved: up to MAX_NOTE, or, for a note already longer (a kept capture), as long as
 * it doesn't grow.
 */
export function noteFits(next: string, current: string) {
  return next.length <= Math.max(MAX_NOTE, current.length);
}

/** A note with words added after it: a blank line after an idea's or build's note, a space after an attempt's. */
export function withAdded(before: string, added: string, join: "\n\n" | " ") {
  return before ? `${before}${join}${added}` : added;
}

/** Whether words added to a saved note (empty or not) still make a change the server takes (noteFits). */
export function addedFits(before: string, added: string, join: "\n\n" | " ") {
  return noteFits(withAdded(before, added, join), before);
}
