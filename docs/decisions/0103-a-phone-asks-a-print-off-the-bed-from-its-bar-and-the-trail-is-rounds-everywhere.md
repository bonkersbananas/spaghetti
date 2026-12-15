# 0103. A phone asks about a print off the bed from its bar too, and the attempt trail is numbered rounds everywhere

Status: Accepted (Sunday Dec 13, 2026; xixa picked these from the autopilot's offer of small things)

**Decision:**

1. **While a build's print is off the bed and waiting for its answer, a phone's `ActionBar` says "How did it go?"** and opens the same answer sheet it opens while the print is printing, and steps aside while the card's own outcomes are on screen, so the page asks one question at a time (amending the rule in docs/design.md's "One question for a print on the bed": "A print off the bed asks on its card ... and nothing else asks"). The attempt's card keeps its three outcomes (`OffTheBed`). Desktop is unchanged.
2. **The build summary's attempt trail draws the phone's numbered rounds on desktop too**: a ring in the outcome's colour around the attempt's first photo (with the outcome's badge), or around the outcome's soft disc, and the "#2" caption under it, at 36 px instead of the phone's 48, with 16 px of thread between them so it reads as a path, seven to a row before the earlier ones fold into "+N". The rings are the phone's (2 px): the row stays quieter than the story beside it. The small icon discs are gone. The shared page's colour dots (`OutcomeStrip`) stay as they are.

**Why:** on a phone, a build whose print came off the bed had no bottom bar, and its card was about four screens down on a long build, so answering meant scrolling to find it. Both ways now ask the same question, and the bar is where the thumb is. On a laptop the icon dots said little next to the story's photos, while the phone's rounds show which print was which at a glance.

**Consequences:** two controls can answer one print on a phone while it waits, but never at once: the bar steps aside while the card's outcomes show. The desktop trail folds after seven attempts instead of ten.

## Amendment (Tuesday Dec 15, 2026: the evening walk)

With a print off the bed waiting and a newer one already printing in the same build (a reprint started while the first waited), the bar asks about the print that came off the bed (its sheet walks the rest), and steps aside while that print's card shows its outcomes, as for any print off the bed.
