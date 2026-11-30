# 0083. A comment or shopping line is kept on the device until its send is answered, and sent again under its id

Status: Accepted. Builds on [0005](0005-offline-read-only-with-outbox.md) and the kept ids of PRs 723 and 734.

**Decision:** every send of a comment or a shopping line (from the add field or the Pantry's "Add to shopping list") is kept on the device (`lib/kept-ids.ts`, by the id it goes under, with its words) from the moment it starts until an answer comes. The server takes a known id for the row it already has, so making it again under its id is never a second one. A send is settled in one of three ways:

- **An answer comes** (done, or a refusal): it is forgotten. A refusal puts the words back where they were typed.
- **No answer comes, and the page is still there** (all of a comment's three tries, or a line's one try and its resend, lost): the words go back where they were typed, marked as back. Sent from there, the same words go under the same id. They are the person's again: the device never sends them by itself.
- **The page goes first** (a reload, a closed tab, a killed app with no pagehide, a first send that hangs): the next answer of its thread or list says whether it landed. If it did, it is forgotten; if not, it is sent again under its id and shows where it showed before. The same words sent before that answer comes (they looked lost) go under its id too: one comment, one line.

When the thread or list shows a send's id, it landed: words of it that went back into the box come out again, once, and only as they went back (alone, or ahead of what was typed since); words edited since stay. A send taken back meanwhile (a comment deleted, a line taken off) is kept as deleted: if its page goes, the next answer that shows it landed deletes it, and it is never sent again. Its words don't come back into the box unless the delete is undone.

**Where the words go back:** a comment's box takes them ahead of anything typed since, on a line of their own. The shopping field holds one line: a line goes back only into an empty field; if something else is in it, the line waits and takes the field the next time it is free at a moment the person chose (after an Add empties it, or when the list opens), never while they type in it and never because they emptied it. A Pantry line has no field: the same tap again is the same add.

**More than one tab** (the installed app and the browser share storage): any tab whose thread or list answers may send another's unsettled send again. That is safe because it goes under the same id; words go back only by whoever settles the send first, and boxes follow each other's changes, so a keystroke in one tab can't write over words another put back.

| Case | Box / field | Thread / list | Server ends with | Id sent |
| --- | --- | --- | --- | --- |
| Answer came | empty | shows it | one | its own; the same words later are new |
| Refused (4xx) | words back (a busy shopping field: they wait) | not there | none | the same words later: comments new, lines the same (unused) |
| No answer, page stayed | words back (a busy shopping field: they wait) | not there until it answers | one or none | from the box: the same; edited words: new |
| ... then the thread or list shows it | the words come out, once, if unchanged | shows it | one | none |
| Page went (reload, killed, hung) | as it was | sent again when it next answers, shows it | one | the same |
| ... the same words sent before it answers | empty | shows it once | one | the same |
| Back/forward cache, then it lands | untouched | shows it | one | the same |
| Edited while unanswered, no answer | the edited words back | not there | one, edited when sent again | the same; an edit follows if the server had the old words |
| Deleted while unanswered | empty | gone | none, deleted once it shows it landed | DELETE |

**Why the server's answer, not a guess:** before this, the device guessed from where the words were ("put back" or not) whether a send of the same words was the same thing, and a page that died without pagehide left no mark: its words were lost if they hadn't landed, and a duplicate if they had and were written again. The thread and the list already say which ids landed, so the device keeps every send until one of them, or the send's own answer, says how it ended.
