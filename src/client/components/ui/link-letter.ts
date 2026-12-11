import type { ModelMark } from "@shared/model-mark";

/**
 * The letter that stands for a note that is only a link, as LinkCard's tile has it: the model's place (M for
 * MakerWorld, STL for a file) or the site's initial. Undefined for a note with words of its own.
 */
export function linkLetter(note: string, model?: ModelMark | null): string | undefined {
  const trimmed = note.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return undefined;
  // model-mark's modelLetter, written out: importing it would bring the whole link reader to every screen that draws a
  // thumb (Search, Deleted), where a type import brings nothing. test/unit/note-card-letter.test.ts keeps them equal.
  if (model) return model.kind === "page" ? model.name.charAt(0) : model.name.slice(1).toUpperCase();
  const host = trimmed
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split(/[/?#:]/)[0];
  return host?.charAt(0).toUpperCase() || undefined;
}
