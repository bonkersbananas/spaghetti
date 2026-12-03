import type { SearchTerm } from "@shared/search";

/** Whether a text has any of the searched words: a quiet row keeps the line the search matched. */
export const mentions = (text: string, terms: readonly SearchTerm[]) =>
  terms.some((term) => text.toLowerCase().includes(term.text.toLowerCase()));
