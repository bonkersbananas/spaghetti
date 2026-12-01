# 0086. A bed card's answer opens over the screen you are on, and one sheet walks the run

Status: Accepted (a run of 8 prints on Nov 30, 2026 meant eight trips to a build page and back)

**Decision:** tapping "How did it go?" or an outcome on a bed card (Today, the Journal's Now, Builds, the Printer page's "Printing now" and "N to answer", the sidebar's "Off the bed · how did it go?" card, and the phone action bar of a build page) opens the same answer sheet (`AttemptSheet`, `EditAttempt`) over the screen it was tapped on. The URL stays. The sheet lives in the app's shell (`AnswerRunProvider` in `lib/answer-run.tsx`, the sheet's code in `components/builds/AnswerRun.tsx`, loaded on demand and rendered from `lib/preloaded.ts`), so nothing about it is part of a screen's first load. The build page's own sheet, with its `?attempt=&finish=` links, works as before (a moved print still takes that route).

**The run:** the prints waiting for their answer (off the bed, no outcome) when the sheet opens, **in print order, the one that came off the printer first first**, after the one tapped. Newest-first was the other choice: print order matches how the batch was laid out and how the person's photos and notes were taken, and the sheet says which one it is on (the build's name and "off the bed at 10:42"). The header says how many wait after this one, quietly ("2 more waiting"). The footer's button says what it does: **Skip** when nothing is answered (the print stays waiting, and the run goes on), **Next** when it is, **Done** on the last. ⌘/Ctrl+Enter is that button from any field; 1/2/3 pick an outcome as in the build page's sheet, and each print takes the focus as it arrives, so the laptop's keyboard does the whole run. Escape or Close stops the run: everything typed or picked is already saved (autosave, docs/save-layer.md), and what was not answered is still on the bed.

**The end:** after the last print of a run of two or more, the sheet closes with one toast, "All plated" (the app's one sparkle toast, small and calm). A single answer closes without it.

**Where's the build question:** a print the printer asks about ("Which build?", decision 0076) shows its question in the sheet as on the build page; moving it keeps the sheet where it is (it finds its print in the build it went to) instead of following it to another page. The matcher's rules (0085) are untouched.

**Not done:** no new write path (the sheet saves as before); the run is not kept across a reload (the bed still lists the prints waiting); no "Previous" in the run.
