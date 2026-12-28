import { unreadLine } from "@shared/comments";
import { displayName } from "@shared/people";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CommentIcon } from "@/components/ui/icons";
import { QuietRowContent, quietRowClass } from "@/components/ui/QuietRow";
import { Section } from "@/components/ui/Section";
import { cn } from "@/lib/cn";
import { peopleQuery } from "@/lib/queries";
import { unreadQuery } from "@/lib/unread-comments";

/**
 * One quiet line when the other person wrote something you haven't read: "Marie on Tugboat: Started it tonight…",
 * under a label that counts them when there are several (or, `counted`, with the count after the line), leading to the thread with that comment lit. Nothing when all is read.
 * It sits under what is on the bed, a block of its own under a quiet label: a note on the fridge, not a notification.
 */
export default function CommentsLine({
  bare = false,
  counted = false,
  oneLine = false,
}: {
  bare?: boolean;
  counted?: boolean;
  /** One line on phones too, cut short (the phone's Now block: the thread has the rest). */
  oneLine?: boolean;
}) {
  const { data } = useQuery(unreadQuery);
  const { data: people } = useQuery(peopleQuery);
  const line = data
    ? unreadLine(data.threads, (id) =>
        displayName(
          people?.find((person) => person.id === id),
          "Someone",
        ),
      )
    : null;
  if (!line) return null;
  const { thread } = line;
  const search = { thread: 1, comment: thread.latestId } as never;
  const row = (
    <QuietRowContent icon={CommentIcon} iconClassName={counted ? undefined : "text-tomato-ink"}>
      <span className="md:flex">
        <span className={cn("min-w-0 md:block md:truncate", oneLine && "block")}>
          {oneLine && line.quote ? (
            // On a phone the comment runs as one text, "Who: what they wrote", up to two lines, and the idea's name sits
            // quiet on a line of its own under it, so at most one of them is ever cut; from md up it is the one line
            // "Who on Name: what they wrote", cut at its end.
            <>
              <span className="md:hidden">
                <span className="line-clamp-2 break-words">
                  <span className="text-ink font-semibold">{line.who}</span>: {line.quote}
                </span>
                <span className="text-ink-faint block truncate">{line.what}</span>
              </span>
              <span className="max-md:hidden">
                <span className="text-ink font-semibold">{line.who}</span>{" "}
                <span className="text-ink inline-block max-w-1/2 truncate align-bottom font-semibold">
                  on {line.what}
                </span>
                <span>: {line.quote}</span>
              </span>
            </>
          ) : (
            <>
              <span className="text-ink font-semibold">{line.lead}</span>
              {line.quote && <span>: {line.quote}</span>}
            </>
          )}
          {/* In the "needs you" strip there is no label to carry the count: it follows the words, and past a cut line. */}
          {counted && line.total > 1 && <span className="text-ink-faint md:hidden"> · {line.total} new</span>}
        </span>
        {counted && line.total > 1 && (
          <span className="text-ink-faint shrink-0 whitespace-pre max-md:hidden"> · {line.total} new</span>
        )}
      </span>
    </QuietRowContent>
  );
  const link =
    thread.stage === "idea" ? (
      <Link to="/ideas/$ideaId" params={{ ideaId: thread.itemId }} search={search} className={quietRowClass}>
        {row}
      </Link>
    ) : (
      <Link to="/builds/$buildId" params={{ buildId: thread.itemId }} search={search} className={quietRowClass}>
        {row}
      </Link>
    );
  // The phone's Now block has little room: the line alone, no label.
  if (bare) return link;
  // A block of its own on Today, under a quiet label, so it reads as a note in its place rather than a stray line.
  return (
    <Section
      id="today-comments"
      title={line.total > 1 ? "New comments" : "New comment"}
      count={line.total > 1 ? line.total : undefined}
      size="overline"
    >
      {link}
    </Section>
  );
}
