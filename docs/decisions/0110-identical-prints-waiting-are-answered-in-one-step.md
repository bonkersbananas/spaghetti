# 0110. Identical prints waiting for their answer are one step of the run, answered with one tap

Status: Accepted (Dec 29, 2026: the same print, three times over, was three sheets and six taps, and on the evening it was tried two of the three were left waiting)

**Decision:** in a run ([0086](0086-answer-a-run-of-prints-where-you-are.md)), waiting prints that are the same print come as one step (`components/builds/AnswerTogether.tsx`). The sheet says how many ("3 of the same"), shows each one's frame, and an outcome tap answers them all. A tap on a picture takes that print out, before the answer or after it: it says nothing of it, and it gets its own step, with the sheet as for any one print. Undo takes the whole answer back: a button in the step, and a toast once the step is left.

**The same** (`shared/waiting-alike.ts`): the printer's own prints in one build, the same job name with copy numbers aside, the same plate, starter and chosen settings (as `samePrintKey` has it for finished ones), all off the bed. One is left on its own when anything says it may have gone differently: a note, tag or part, a person's photo of it or words typed and not yet sent, the printer's failure tag, or Claude reading a failure from its frame.

**Nothing is judged unseen.** The step's prints are fixed as it arrives, so one that comes off the bed meanwhile does not join it. A tap on a bed card's outcome tile is for that card's print alone, which opens on its own sheet as before; the rest of the run is grouped after it. "N more waiting" counts prints, never steps.

**No words on this step.** It has no note, reason or photo, so none can land on a print the person didn't mean: to say something about one, take it out.

**Saving:** each print keeps its own autosave (`AnswerSaver`, the same `useLiveFields` path as its sheet), so each answer is kept, retried and followed by itself, and a retry sends what that print says now. With no connection the button ("Finish 3 prints") puts one finish per print in the outbox.

**Not done:** the bed cards are unchanged (one card per print). Prints in different builds are never grouped, so reprints that still sit in builds of their own are asked one by one until they are moved together.
