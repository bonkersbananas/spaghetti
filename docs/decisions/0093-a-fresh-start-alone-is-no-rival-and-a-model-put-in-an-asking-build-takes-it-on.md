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
