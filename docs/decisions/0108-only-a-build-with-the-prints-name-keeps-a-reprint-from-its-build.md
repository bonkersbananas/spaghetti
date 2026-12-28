# 0108. Only a build that has the print's name keeps a reprint from the printer's build that still asks

Status: Accepted (Dec 27, 2026: on Dec 25 and 26 one slide box was printed three times and one gecko twice, the names equal to the letter, and they became five builds that each ask; it amends [0107](0107-an-identical-reprint-joins-the-printers-build-that-still-asks.md), [0096](0096-a-reprint-named-like-a-print-in-a-build-is-filed-there.md) and [0091](0091-an-idea-named-exactly-like-the-print-is-filed-and-started.md))

**Decision:** three corrections to what counts as a rival of an exact name. No new signal, and no change to the points.

- **An estimate is no rival.** A build whose only firm reason is a file that takes about as long as the print (`estimate`) no longer stops any of the three exact-name rules. It says nothing about which thing the print is.
- **A reprint joins the printer's build that still asks unless another build has the print's name.** Having it means a file of that name (or the mark of the file itself), a title of that name, or an earlier print of that name that is in the build. Copy numbers, and for a title versions, count as the name here: when in doubt it asks. Nothing else stops the join.
- **Several of the printer's builds that ask, all with the very same name, are not rivals of each other.** The next identical print joins the oldest, by when the print that asks began, among those within 0107's 7 days. Only when no other build has the name, as above. The other builds are left as they are, each with its question. A print a person moved into the oldest does not change that: the print that asks there is still the one repeated.

**What can make an unrelated build a rival,** and what each rule does with it now:

| Reason | Files for good (0091, 0096) | Joins a build that still asks (0107) |
|---|---|---|
| `kin` (a word in common), `run`, an idea's `fresh` | no rival, as before | no rival, as before |
| `estimate` (a file that takes about as long) | **no rival** | **no rival** |
| `sent`, `unrelated` (another file taken away within 30 minutes) | rival | **no rival** |
| `sent` (a file sharing a word with the name, or named "model", taken away within a day) | rival | **no rival** |
| `words`, `like-file`, a like `printed` (a name much like it) | rival | **no rival** |
| a build's `fresh` (started within 2 hours, nothing printed) | rival | **no rival** |
| `file`, `title`, `printed` of the name, `marker` | rival | rival |
| a printer's build that still asks about a print of the name | rival for 0096, not for 0091 (as before) | the build to join |

**Why the two differ:** 0091 and 0096 settle where a print belongs and nobody is asked, so anything a person did or named that points elsewhere is worth a question. The join settles nothing: the build goes on asking, and the answer takes the reprint along. Asking a second time about the same name adds a build and no information.

**Why only the rival checks:** the estimate stays in the match by points, where it backs up a name (an earlier print, 55, and its estimate, 15, are the 70 a match needs). Taking it out of `firmScore` altogether would turn prints that are filed today into questions.

**Why it was missed:** the replay of production's rows showed the second gecko (54 min) with its own build at 100 points and three unrelated builds at 15 each, a file of 50, 52 and 58 minutes; the second slide box (21 min) had one such rival, a file of 23 minutes; the third then met the first two as rivals of each other. With about 80 files in the notebook nearly every print has a build that takes as long. 0107's tests had no other builds with files, so nothing was ever in the way. The exact-name rules are now also tested among a few dozen unrelated ideas and builds with files, estimates and downloads (`test/helpers/notebook.ts`).

**Still asks:** a name that differs by a version or a number, a one-word name, a reprint more than 7 days after, and a build that asks but that a person has put a model in ([0093](0093-a-fresh-start-alone-is-no-rival-and-a-model-put-in-an-asking-build-takes-it-on.md)), which is judged by that model alone. A print of the name also asks when a printer's build still asks about that name and a person's build holds an earlier print of it. An idea with nothing printed in it and exactly that title, with no rival, still takes the print ahead of the asking build, as 0091 has it.

**Not done:** builds that exist already are not merged; a person answers each. An older build whose first print was answered unsure ([0104](0104-saying-how-a-print-went-answers-which-build-is-this.md)) takes the reprint and asks again, as in 0107, even when a newer one of the name is still asking.
