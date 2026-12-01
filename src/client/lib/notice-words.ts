import { wasAnswered } from "./api.ts";

/** What a notice says when a save's answer was lost: the request may have reached the server after all. */
export const MAYBE_TITLE = "That may not have gone through";
export const MAYBE_TEXT = "Give it a moment, then check and try again.";

/** The words of a failed write's toast: its own where the server refused it, "may not have gone through" otherwise. */
export function noticeFor(
  error: unknown,
  title: string,
  description?: string,
  whenLost: string = MAYBE_TEXT,
): [string, string | undefined] {
  return wasAnswered(error) ? [title, description] : [MAYBE_TITLE, whenLost];
}
