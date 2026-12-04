# 0091. A print named exactly like an idea is filed in it, and starts it

Status: Accepted (Friday Dec 4, 2026: 3 prints in a week asked about an idea of their exact name, and a person moved each one into it)

**Decision:** a printer print whose name is an idea's title is filed in that idea, which starts (idea → building, as a move does today), without asking, when all of these hold.

- **The same name to the letter.** The print's key and the title's key (`printKey`: case, accents, punctuation, a copy number such as "(2)" and a file ending dropped) are equal. This is stricter than `looseKey`: "Cable comb v2" and "Cable comb print" still ask, versions being different things.
- **Distinctive.** After filler words are dropped the name has at least two words or twelve letters. "Ring", "Test" and "Benchy" still ask.
- **The idea has nothing printed in it.**
- **No rival.** No other idea or build has anything firm going for the print: a same-named idea or build, a build whose earlier print had the name, a title much like it, a file, a send. A shared word or a run alone is no rival (as in 0085, they only help to ask).

The reason is kept in `print_jobs.reasons` as `title` with `exact: true`, so a replay or a person sees it was this rule. Everything else is the filing of any match: the print shows in the idea, whose start is the idea's Started entry, and "Not this build?" makes it an idea again. A build named like the print files as before (title and earlier print).

**Why:** the replay of every printer print since the bridge started (69) changes for 3, all into the idea people had put them in: "Drain Cleaner – Hair & Clog Removal Tool", "Modern Scraper for Bambu Lab P1S / P2S / X1C / X2D" and "Ultra Satisfying Fidget Flexy Ring! (NO TPU!)". No print would go anywhere people did not put it. 0089 left this undone as unproven; the evidence is now 3 of 3.

**Not done:** filing a one-word or version-different title, or an idea that already has prints, without asking.
