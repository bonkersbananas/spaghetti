import { highlight, type SearchTerm } from "@shared/search";

/** Whether the search marks a word of the text: a quiet row keeps the line the search matched (the highlighter's own rule). */
export const mentions = (text: string, terms: readonly SearchTerm[]) =>
  highlight(text, terms).some((segment) => segment.match);
