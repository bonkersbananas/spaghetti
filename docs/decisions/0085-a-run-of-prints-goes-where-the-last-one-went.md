# 0085. A run of prints goes where a person put the last one, and a build made just before is offered

Status: Accepted (a run of 8 prints on Nov 30, 2026 was filed in none of the builds a person had made for it)

**Decision:** the matcher ([0076](0076-the-app-finds-the-build-a-print-belongs-to.md), [0080](0080-claude-second-opinion-on-a-print-s-build.md)) weighs three more things a person could check. `kin` and `run` count toward asking only: a match is decided on the score without them, so a print is only filed when a name or file agrees as before.

- **Made just before** (`fresh`, 10): an idea made (or a build started) in the 2 hours before the print, with nothing printed in it, now counts for ideas too, not only builds. The people had made their ideas minutes before printing and the matcher only looked at builds. It still needs something else going for it.
- **One word in common** (`kin`, 15): a word of three letters or more (plurals and versions aside, never a number) that the print's name shares with the build's title or one of its files, when no name agrees more and no numbers differ. Parts of one thing have different names ("organizer-lid", "clip-small") but often the thing's name in them.
- **The run** (`run`, 15): a person put a print of the printer's in the build (an answer to "Which build?" or a move) in the 6 hours before, and it is still there. The next print of a run goes where the last one went. On its own it is no suggestion (25 are needed); with a word, a fresh start or a name like an earlier print's it is.

A printer's build still asking is offered after the builds as likely as it (never before one), and no longer counts against a build's lead: it holds nothing but another print's name, and a print belongs with wherever that one goes. A build made for a print by the printer goes with the last print that leaves it, whichever print it was made for: a second print moved into it no longer strands it once the first has gone.

**Round two (review of the merged change):**

- `kin` never takes a function word (English, and Swedish folded to plain letters: "för" is "for", "och", "med"), a part word ("plate", "base", "test"), a material ("pla", "petg") or a unit or size: `STOPWORDS` in `shared/print-match.ts`.
- The run counts a person's placement up to 6 hours either side of the print's start: a move, or the answer "its own build" (a settled print still in the build the printer made). The bridge's own filing only knows what was placed before the print began; the question for a print (suggestions, Claude's second opinion) is asked later and knows everything placed up to now, so a run answered in one go afterwards still counts ("A print of the same run went here 1 h 30 min after it began").
- A match is chosen, and judged against its rivals, by the score without `kin` and `run`; a printer's build still asking is not a rival (it is never matched into, so it can't block a match).
- A printer's build that goes with the last print that leaves it is merged into where the print it was made for is now (else where the leaving print goes), and Undo of the first print's move brings such a build back with it (a build a person deleted stays gone). The client takes the build out of its caches when the answer says it is gone, and follows the print there.
- An idea made in the 2 hours before the print, with a file of the print's name, scores 70 (file 60, fresh 10) and is filed silently, which starts it as a build. That is intended: the same as a build started just before (0076), and the idea was made for printing.

**Why:** on Nov 30 the printer filed 8 prints and all 8 started builds of their own: the two builds the people had made before (ideas then, 6 and 44 minutes before the first prints) scored 0 because the 6 parts had 6 different names, a single word was no signal, an idea was never "fresh" and nothing knew that a person had just put a print there. Replayed, the 8 now ask with the build the person chose first. And one printer-made build stayed in Builds: the first print left it while a second one was in it, and when the second left, the build was not the second's own.

**Not done:** filing a run without asking. A person's two answers into the same build would be the evidence, but nothing here proves the third print is theirs too, and a wrong silent filing is worse than one tap.
