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
 * Past this a capture's note is cut: about 1.5 MB of text at most, under D1's 2 MB a row. Nobody types or pastes this
 * much into a capture; it only keeps a runaway request from failing for ever.
 */
export const MAX_KEPT_NOTE = 500_000;

/** The first `length` characters of a text, without cutting an emoji (a surrogate pair) in two. */
function head(text: string, length: number) {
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
    const cut = head(title, MAX_TITLE);
    const space = cut.search(/\s\S*$/);
    const at = space >= MAX_TITLE / 2 ? space : cut.length;
    kept = title.slice(0, at).trim() || null;
    const rest = title.slice(at).trim();
    words = rest && note ? `${rest}\n\n${note}` : rest || note;
  }
  if (words.length > MAX_KEPT_NOTE) words = head(words, MAX_KEPT_NOTE);
  return { title: kept, note: words };
}

/**
 * Whether a change of note may be saved: up to MAX_NOTE, or, for a note already longer (a kept capture), as long as
 * it doesn't grow.
 */
export function noteFits(next: string, current: string) {
  return next.length <= Math.max(MAX_NOTE, current.length);
}
