# 0093. A fresh start alone is no rival, and a model a person put in a build that still asks takes it on

Status: Accepted (Saturday Dec 5, 2026: two prints asked "which build is this?" that 0091 and the file rules say are filed)

**Decision:** two narrow corrections to the matcher, no new signal.

- **An idea made moments ago is not firm by itself.** `fresh` is only given on top of some score, and a shared word or a run is enough for that. In `placePrint`'s rival check (`firmScore`), an idea made within 2 h whose only reasons are a shared word, a run and that fresh start has nothing firm: it is no rival to an exact idea title (0091). A *build* started moments before (0076's "about to print this") stays firm: it still asks.
- **A printer's build is open again when a person puts a model in it.** A build the printer made for a print that still asks is never matched into (0076). That ends when a kept model file is added to it after that print began: someone has taken the build on, so it is not only another print's name. Only a person's model counts (not an agent's, not a deleted one). The build is then scored on those models alone: its title and its asking print's own file are that print's name, so a reprint of it still asks (0080), and a build of a person that keeps the file still wins. It stays "waiting" for the rest (a run says so, it is listed after the others, and for Claude). A same-named model 60 plus a send 45 files it; a model alone still asks.

**Why (replay of the two prints, state as of each start):**

- "Stackable Tea Bag Organiser" (11:04 UTC): the idea scored title 45 + fresh 10, exact. "Cozy Tea House Dispenser", an idea made an hour before, scored kin 15 + fresh 10 = 25, so `firmScore` 10 > 0 counted as a rival and it asked. Now 0: it files.
- "lotus_holder_recessed" (10:00 UTC): "Lotus white yellow" scored file 60 + sent (Studio, 3 min) 45 + run 15 = 120, far past 70, but it was the printer's own build for the 22:42 print "lotus_white_yellow", never answered, so `placePrint` dropped it from the open builds. Its two models were added by a person at 09:55. Now it files there.

Replay of the 12 printer prints since Fri Dec 4 09:25 UTC: only these two change (ask → match, into the build people moved them to). The other ten are the same before and after.

**Not done:** filing on a file alone, or on a shared word with a fresh idea; an asking build with no model added by a person stays closed.

## Amendment (Monday Dec 7, 2026: six prints since Dec 5 landed in a new build and a person moved them)

The replay of the six, state as of each start. Two of them (the tea bag organiser at 11:04 and the lotus holder at 10:00) are the prints this decision was written for: they went new because the code above was not live yet, and the same replay now files both where people put them. The other four were not fixed by it:

- **A compound or two words in a row are kin that asks** (`kin` with `phrase`, 25 points, the same as a suggestion needs). "LidTeabagBox" (camelCase split, so "Lid Teabag Box") against "Stackable Tea Bag Organiser": "teabag" is "tea bag", either way round. "Bow_tie_1_slide_print_plate-1" against "Christmas bow tie - snowflakes version": "bow tie" in a row in both. A compound needs both its halves to be real words of three letters or more, not stop words, six letters together. Like every shared word it is never firm: `firmScore` leaves it out, so it can ask but never file, even on a fresh idea, and a single shared word stays 15 and offers nothing alone.
- **Claude's second opinion saw too few ideas.** It was asked for the German and Portuguese prints and answered "none", but the idea each belonged to was not among the 30 it was shown: the matcher's finds, then every build in progress (42 to 46), then ideas. It is now shown up to 60: the matcher's finds, the 25 latest touched ideas, the 25 latest touched builds, then the rest. The prompt says names may be in another language and that an idea made hours before with nothing printed in it is often the one. Its pick is still only a question (the print stays in its own build until a person says Yes), and the 30 asks a day are unchanged.

**Replay of all 89 printer prints since the bridge's first day** (today's code, state as of each start): before 50 file, 22 ask, 17 start a new build; after 50 file, 26 ask, 13 new. The 50 are the same prints, and every one files into the build or idea where people finally had it (none filed wrongly). Four prints change, all from "new" to "ask" and none to a filing: "LidTeabagBox" and "Bow_tie_1_slide_print_plate-1" now offer the build and idea people moved them to; "PinkyWings_Christmas_Ornaments_Style_1" (offers "Kamino Christmas ornament" on "christmas ornament") and "robot-head-base-for-black-case-no-sticks" (offers an older robot head build) are questions nobody needed, since both stayed in their own build. That is the price of asking on two words in a row: a question a person dismisses with one tap.

**Not done:** matching across languages in the matcher itself (no dictionary: Claude is the only translator), and filing on kin of any kind.
