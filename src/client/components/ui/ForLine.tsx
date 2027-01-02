import { JOINER } from "@shared/people";

/** A "for …" line read-only, on a card or row: one that asks you ("for you & Mila") stands out a little, others stay quiet. */
export function ForLine({ text }: { text: string }) {
  return text.slice("for ".length).split(JOINER).includes("you") ? (
    <span className="text-ink font-semibold">{text}</span>
  ) : (
    text
  );
}
