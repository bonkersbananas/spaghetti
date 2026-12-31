# 0111. An end heard of late goes by the printer's last word

Status: Accepted (Dec 31, 2026)

**The flaw:** the bridge stamps a print's end with the moment it hears of it. A Mac that naps while a print runs is heard every 15 to 18 minutes, so prints got too long a length, or none when the next one had begun by the time it woke.

**Decision:** the app works the end out from what the printer last said, so it helps the bridge already installed.

- **A silence is more than 5 minutes** (`NAP_GAP_MS`, `shared/print-end.ts`). The bridge speaks every minute; five leaves room for a slow line, a restart or a deploy, and a nap is 15 or more. An end heard within it is stored exactly as said.
- **A finished print told of after a silence** ended at the last word's time plus the minutes it said were left, never before that word and never after what the bridge said. Its length shrinks by the same.
- **Failed, cancelled and paused stay as said.** They can have stopped at any time, so an estimate is only an upper bound.
- **A waking bridge repeats itself.** It can send what it knew before the nap before it hears the printer. Just after a silence, minutes left that haven't counted down don't replace the word from before.
- **A print swept off the bed** by the next one ends when the printer expected (the last word, else what was left as the print was first seen) and gets that length. If the next print began before then, or it was paused at the last word, it ends when the next one began, with no length.
- **No minutes left isn't believed by itself.** While it prepares, the printer can still be saying the last print's 0.
- **A person's minutes are never written over.** Minutes that end just when the print was answered are the sheet's own guess (the time since it started), and are replaced. And a second word on an end changes neither the end nor the length.

**What it can't see:** a print paused during the nap and finished before the Mac woke gets an end that is too early, and one stopped during a nap with another started after it was due gets its full length.
