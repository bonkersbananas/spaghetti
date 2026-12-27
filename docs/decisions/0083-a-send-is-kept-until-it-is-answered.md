# 0083. A comment or shopping line is kept on the device until its send is answered, and sent again under its id

Status: Accepted. Builds on [0005](0005-offline-read-only-with-outbox.md) and the kept ids of PRs 723 and 734.

**Decision:** every send of a comment or a shopping line (from the add field or the Pantry's "Add to shopping list") is kept on the device (`lib/kept-ids.ts`, by the id it goes under, with its words) from the moment it starts until an answer comes. The server takes a known id for the row it already has, so making it again under its id is never a second one. A send is settled in one of three ways:

- **An answer comes** (done, or a refusal): it is forgotten. A refusal puts the words back where they were typed. One refusal is different: the id's row was deleted since (it landed, and someone took it off or its author deleted it). If the person sent the words just now, they are asking again, and they go as a new row under a new id. A send made again for a page that went is settled by it: deleted.
- **The answer has other words** (it landed earlier, its answer lost, and the comment was edited since): the newer words win, and the words sent are dropped. The exception is words edited here before the first send landed, on a comment never edited since: they go as an edit of it. This also holds when the thread shows the send landed before the person sends them again.
- **No answer comes, and the page is still there** (all of a comment's three tries, or a line's one try and its resend, lost): the words go back where they were typed, marked as back. Sent from there, the same words go under the same id. They are the person's again: the device never sends them by itself.
- **The page goes first** (a reload, a closed tab, a killed app with no pagehide, a first send that hangs): the next answer of its thread or list says whether it landed. If it did, it is forgotten; if not, it is sent again under its id and shows where it showed before. The same words sent before that answer comes (they looked lost) go under its id too: one comment, one line. That holds only while what the screen shows of the kept send is still the same thing. Ticked off, renamed or edited meanwhile, or typed now with a link the kept line doesn't have (on the device's copy of the list or thread, before the server's has come), it is no longer what the person is asking for, and the same words are a new line or comment under a new id: under the old one the server would answer with the changed row, and the new words would be nowhere.

When the thread or list shows a send's id, it landed: words of it that went back into the box come out again, once, and only as they went back (alone, or ahead of what was typed since); words edited since stay. A send taken back meanwhile (a comment deleted, a line taken off) is kept as deleted: if its page goes, the next answer that shows it landed deletes it, and it is never sent again. A delete this page has on its way is never sent a second time by a fetch of the thread or list, and never after an Undo. Its words don't come back into the box unless the delete is undone.

**Where the words go back:** only into a box that is empty and not focused, the same rule for a comment's message box and the shopping add field. Otherwise they wait in the kept send (the toast says so, also after a refusal) and take the box whenever it is empty with nobody in it: when it is left, when it opens, when a send or the thread's answer empties it. Undo of a deleted comment whose send failed meanwhile brings its words back the same way, even when a fetch has settled its send since. They never join words being typed: one send would make one comment, or one line, out of two. A Pantry line has no field: the same tap again is the same add.

**Only the author's:** a kept send is reused, sent again and put back into a field only for the person who wrote it, since two people may share a device. Another person's kept sends wait until they are signed in on the device again, and are settled then. Nothing else can settle them, and they may hold the only copy of their words.

**A thread that is gone:** when a thread answers 404 `not_found` (its idea or build was deleted), words still to send go back into its box, where they show again if it is brought back. A delete still to make is kept, because the idea or build may come back (Undo, Recently deleted), and the thread's next answer then deletes the comment.

**How long:** a send whose words are in its box (counted from when they went in), or a send without words, is forgotten a day after it was sent. Its words stay in the box, and the same words sent after that are something new. A send that holds the only copy of its words (still to be sent, or a line waiting for its field) or a delete still to be made is never forgotten for its age. A weighing's id is also forgotten once a different weighing of that spool is made: the same weight after that is a new weighing. A deleted send that its thread or list doesn't show is dropped once it is a day old, since a send still on its way from another page would have landed by then. An edit made on the device's copy of a thread, before the thread answers after a killed page, waits for that send.

**More than one tab** (the installed app and the browser share storage): any tab whose thread or list answers may send another's unsettled send again. That is safe because it goes under the same id; words go back only by whoever settles the send first, and boxes follow each other's changes, so a keystroke in one tab can't write over words another put back.

| Case | Box / field | Thread / list | Server ends with | Id sent |
| --- | --- | --- | --- | --- |
| Answer came | empty | shows it | one | its own; the same words later are new |
| Refused (4xx) | words back (a busy or focused box: they wait) | not there | none | the same words later: comments new, lines the same (unused) |
| Sent again by the person; the row was deleted since | empty | shows the new one | one, new | a new id |
| Sent again; the comment was edited elsewhere since | empty | the newer words | one, newer words | the same; no edit |
| No answer, page stayed | words back (a busy or focused box: they wait) | not there until it answers | one or none | from the box: the same; edited words: new |
| ... then the thread or list shows it | the words come out, once, if unchanged | shows it (edited words: as an edit) | one | none, or the edit |
| Page went (reload, killed, hung) | as it was | sent again when it next answers, shows it | one | the same |
| ... the same words sent before it answers | empty | shows it once | one | the same |
| ... the same words sent after it was ticked off, renamed or edited there | empty | shows both | two | a new id |
| Back/forward cache, then it lands | untouched | shows it | one | the same |
| Edited while unanswered, no answer | the edited words back | not there | one, edited when sent again | the same; an edit follows if the server had the old words |
| Deleted while unanswered | empty | gone | none, deleted once it shows it landed | DELETE |

**Why the server's answer, not a guess:** before this, the device guessed from where the words were ("put back" or not) whether a send of the same words was the same thing, and a page that died without pagehide left no mark: its words were lost if they hadn't landed, and a duplicate if they had and were written again. The thread and the list already say which ids landed, so the device keeps every send until one of them, or the send's own answer, says how it ended.
