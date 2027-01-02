# 0110. Identical prints waiting for their answer are one step of the run, answered with one tap

Status: Accepted (Dec 29, 2026: the same print, three times over, was three sheets and six taps, and on the evening it was tried two of the three were left waiting)

**Decision:** in a run ([0086](0086-answer-a-run-of-prints-where-you-are.md)), waiting prints that are the same print come as one step (`components/builds/AnswerTogether.tsx`). The sheet says how many ("3 of the same"), shows each one's frame, and an outcome tap answers them all. Each frame says when its print came off the bed, and its mark is neutral until something is said. A tap on a picture takes that print out, before the answer or after it: it says nothing of it, and it gets its own step, with the sheet as for any one print. Undo takes the whole answer back: a button in the step, and a toast once the step is left.

**The same** (`shared/waiting-alike.ts`): the printer's own prints in one build, the same job name with copy numbers aside, the same plate, starter and chosen settings (as `samePrintKey` has it for finished ones), all off the bed. One is left on its own when anything says it may have gone differently: a note, tag or part, a person's photo of it or words typed and not yet sent, the printer's failure tag, or Claude reading a failure from its frame.

**Nothing is judged unseen.** The step's prints are fixed as it arrives, so one that comes off the bed meanwhile does not join it. A tap on a bed card's outcome tile is for that card's print alone, which opens on its own sheet as before; the rest of the run is grouped after it. "N more waiting" counts prints, never steps.

**Nothing is sent until the step is left.** The picked outcome and which prints are out are the step's own: changing the outcome, taking out, putting back and Undo only change them, so nothing ever has to be taken back over a slow line. The step is said once: on Next or Done, on closing the sheet with an outcome picked, and when the page is hidden or left (the phone locked, the app swiped away), after which the run goes on from there. Each ticked print that still waits then gets a finish through the outbox (`POST /api/attempts/:id/finish`, [save-layer.md](../save-layer.md)), online and offline alike: it is on the device before it is sent, is retried until it lands, fills only an empty answer, so one given elsewhere is never replaced, and settles "which build is this?". There is no Undo after leaving: a wrong answer is changed on the print's own sheet, as for any print. A print the other phone answers meanwhile keeps its place, "Answered already".

**No words on this step.** It has no note, reason or photo, so none can land on a print the person didn't mean: to say something about one, take it out.

**The time taken is not filled in.** A print's own sheet fills an empty "how long it took" from the clock as it is answered; a finish carries no settings, so a print answered in a step keeps what it had.

**Not done:** the bed cards are unchanged (one card per print). Prints in different builds are never grouped, so reprints that still sit in builds of their own are asked one by one until they are moved together.
