# 0103. A phone asks about a print off the bed from its bar too, and the attempt trail is numbered rounds everywhere

Status: Accepted (Sunday Dec 13, 2026; xixa picked these from the autopilot's offer of small things)

**Decision:**

1. **While a build's print is off the bed and waiting for its answer, a phone's `ActionBar` says "How did it go?"** and opens the same answer sheet it opens while the print is printing (amending the rule in docs/design.md's "One question for a print on the bed": "A print off the bed asks on its card ... and nothing else asks"). The attempt's card keeps its three outcomes (`OffTheBed`). Desktop is unchanged.
2. **The build summary's attempt trail draws the phone's numbered rounds on desktop too**: a ring in the outcome's colour around the attempt's first photo (with the outcome's badge), or around the outcome's soft disc, and the "#2" caption under it, at 36 px instead of the phone's 48, eight to a row before the earlier ones fold into "+N". The small icon discs are gone. The shared page's colour dots (`OutcomeStrip`) stay as they are.

**Why:** on a phone, a build whose print came off the bed had no bottom bar, and its card was about four screens down on a long build, so answering meant scrolling to find it. Both ways now ask the same question, and the bar is where the thumb is. On a laptop the icon dots said little next to the story's photos, while the phone's rounds show which print was which at a glance.

**Consequences:** two controls answer one print on a phone while it waits (the bar and the card), but they ask one question. The desktop trail folds after eight attempts instead of ten.
