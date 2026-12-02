# 0089. A job name is not a path, a model added just before counts, and a run asks with its builds

Status: Accepted (Tuesday Dec 1, 2026: 6 of 9 prints were moved by hand and 3 asked, two days after [0085](0085-a-run-of-prints-goes-where-the-last-one-went.md))

**Decision:** four changes to the matcher, none of which files a print on a weak signal.

- **A print's name is whole unless it is a path.** `printKey`, `shownName` and `readableTitle` cut a name at `/` or `\` only when it is a real path: it starts at a root, a drive or `./`, or it names a file ("cache/bath-boat.gcode.3mf") with no space beside the slash. A MakerWorld title like "Modern Scraper for Bambu Lab P1S / P2S / X1C / X2D" was cut to "X2D" (so its printer build was titled "X2D", and any title ending in "X2D" was "the same name").
- **A model added just before counts as fresh.** A file of the print's name (same or a copy) added to an idea or build in the 2 hours before the print, with nothing printed in it, gives the same 10 points as an idea made just before (0085). On top of the file (60) that is 70 and files the print, as the idea made just before with its file does. A file kept for hours or days still only asks.
- **A word inside a longer name is kin.** A word of five letters or more of the title or a file ("bubble") inside a single longer word of the print's name ("letrasbubblecursivaa1") is one word in common (`kin`, 15). Like every `kin` it only helps to ask.
- **A print still asking is part of the run.** A printer's build still asking for its print, whose print began within 6 hours of this one, counts as `run` (15) for it, so with a word in common ("adaptive" in "C_adaptive_C", "L_adaptive_L") it is offered, after the builds as likely, as before (0085). It is still never matched into.

**Why:** replaying Tuesday's 9 prints against the state they met: the exact-title idea was found (45, asks) but the printer's build for it was named "X2D"; the letter prints asked with no offer at all, and "letrasbubblecursivaa1_mini" had the run's two builds and a word, but written without separators; "robot-head-base" was added to its idea 17 minutes before the first print and asked with 60.

**Not done:** filing a run of prints in the build the first went to (still the question of 0085), or filing an exact idea title (45) without asking. Prints made before any build for them exists (the first four letters) have nothing to match; they are offered each other's builds now.

**Round two (review of the merged change):** a model added just before gives the fresh 10 only when the print's name says which thing it is: two words that aren't function words or parts, or one long word that isn't a common one ("base", "lid", "cube", "3dbenchy" are in every project: they ask). A waiting build's `run` says "Another print waiting for its build, N min before it began" (`waiting`), sorts after a shared word, and is not listed to Claude when it is all the build has. Glued words only count in a print-name word of 14 letters or more, and function words and colours are never kin. The Worker titles the printer's build with the job's whole name when the bridge cut it at a slash (no bridge release needed).
