# 0090. The answer sheet can finish the build too, as a quiet choice that is off by default

Status: Accepted (on Dec 3, 2026 production had 21 open builds against 13 done, and six open builds' newest print had Worked days ago)

**Decision:** people answer most prints from a bed card, the Builds row's "N prints to answer" sheet or the Journal, which all open the same answer sheet (decision 0086), and "Finish build" was only on the build page. Once the outcome picked there is **Worked** and the print's build is still being built, the sheet shows one quiet switch under the outcome, **Finish build too**. **It is off by default**: some builds stay open on purpose (more pieces to print), so it is never automatic and never remembered from one print to the next.

**When it is offered:** only in the answer sheet over another screen (a bed card, the Builds row, the Journal, the Printer page, the sidebar card), only with Worked picked, only for a build in the Building stage, and only when no other print of the build is on the bed or still waiting for its answer (an attempt without an outcome). Not on the build page's own attempt sheet, where Finish build already leads once an attempt worked, not for Partly or Spaghetti, and not on a build that is an idea, done or shelved. Picking Partly or Spaghetti afterwards turns it off; picking Worked again finds it off.

**What it does:** at Done, Next or the run's last answer (not on Escape or Close, which only stop the run) the build is finished through the same `finishBuild` as the build page's button: Done, its final photo, the same Undo toast, or "Al dente" when spaghetti came on the way (the page is not scrolled to its top). The answer itself is saved as always. Offline, where only finishing a print is allowed (decision 0005), the finish waits in the outbox on the answer's own entry and is sent after it lands; an Undo before the send takes it out of the outbox, and an Undo while the request is on its way sends the build back when it is answered.

**Keyboard and phone:** it is a switch row (`Toggle`): Tab reaches it, Space toggles it, ⌘/Ctrl+Enter still finishes the answer from it. On a phone it sits right under the outcome tiles, in the sheet's scrolling part, so Done/Next stay in the footer.

**Not done:** no setting that makes it on by default, no "finish builds that worked" sweep of builds already open, no change to the build page.
