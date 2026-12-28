# 0109. A tap that an older answer undoes is put right by the next read

Status: Accepted (Dec 28, 2026: built in #942, built again in #945, and taken out in #950 before either was live)

**The flaw:** a page asks for its idea or build as it opens. A tap made before that answer comes (Up next, a reaction, a tag, a shelved build) is on screen at once and saved, but the answer was read by the server before the tap and puts the old state back. The next read, within about 10 seconds, puts it right. Nothing is lost: the server has the tap. Nobody has reported it.

**Decision:** it stays that way. Nothing new holds, repeats, calls off or merges the reads of ideas and builds to hide it.

**The guards that are there stay,** each for one thing where the old copy did real harm or stayed too long. In `client/lib/items.ts`: words and who an idea is for (`withSavedWords`), since old words would be typed on and saved; what `saveAttemptChanges` saves of an attempt (`withAttemptEdits`), but not the taps with a write of their own ("Its own build", who started it, a dismissed suggestion); deleted and archived ideas (`withoutDeletedHere`, `withArchivedHere`); files on their way (`keepFilesAddedHere`). In `client/lib/slicing/jobs.ts`: `changeSlicing` calls off the item's read for new slicing settings.

**What was tried,** each on slow lines:

| Way | What went wrong |
|---|---|
| Wait for the writes, and ask again while something changes (#942) | A read that was replaced went on asking: two minutes of typing sent 993 reads where 36 are enough, and a write without an answer held up every read for 10 seconds. |
| Take the answer, but keep an item that was changed here as it is shown, whole (#945) | The other person's words were overwritten: the old note stayed in the field, was typed on and saved over theirs. |
| Take the answer, and keep only the fields and rows that were changed here (#945) | It worked, in 300 lines: a small merge engine under every idea and build, a new case found in each review round, and the Ideas screen at its first-load ceiling. Too much for this flaw. |
| Call off the read that is on its way, and ask once more when the write is over, as the pantry's slots do | That read may be the one that brings the other person's note. With a second for each answer, a chip tapped at once and the note typed in at two seconds, their words were gone from the server; without calling off they stay. |

**What is fine instead:** where one tap that comes back is worth a fix, let the screen itself remember that tap, and leave the reads alone.

**Before trying again:** count the reads on a slow line, not only the result, and let two phones write in the same note. Those two checks turned down three of the four.
