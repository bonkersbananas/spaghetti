# 0096. A reprint named exactly like a print already in a build is filed there

Status: Accepted (Wednesday Dec 9, 2026: "Taca - amendoins" asked which build though the build holding "Taca_-_amendoins_plate_2" was the only place it could go, and a person moved it there 56 s later)

**Decision:** a printer print whose name is, to the letter, the name of an earlier print that is in a build (a print a person placed or kept there, or the app filed there) is filed in that build without asking, when all of these hold. It is the same step as [0091](0091-an-idea-named-exactly-like-the-print-is-filed-and-started.md) for an idea's title.

- **The same name to the letter.** `printKey` of both is equal: case, accents, separators, a copy number such as "(2)", a file ending and "_plate_2" dropped. "Taca - amendoins" and "Taca_-_amendoins_plate_2" are one name. A name that differs by a version ("cable-comb-v2", "-v3") or by filler (`like`) still asks: versions are different things.
- **Distinctive.** Two words or twelve letters once filler is gone (`distinctTitle`, as 0091). "Ring" and "Test" still ask.
- **The build is open.** The matcher only ever looks at ideas and builds in progress, so a finished, shelved, archived or deleted build never takes it, and a printer's build still asking about its own print never does either.
- **No rival.** No other idea or build has anything firm going for the print: a same-named idea or build, another build holding a print of that name, a title much like it, a file, a send. A shared word or a run alone is no rival (0085, 0093).

The reason is kept in `print_jobs.reasons` as `printed` with `exact: true`, so a replay or a person sees it was this rule. Everything else is the filing of any match: "Not this build?" makes it its own build again. A print that already scored 70 or more (an earlier print and a file, a title or an estimate) files as before.

**Why:** the replay of every printer print since the bridge started (99, Nov 21 to Dec 9, calibration runs aside; each candidate rebuilt as of the print's start, only the print's own build left out) found 7 prints that asked while an earlier print of the same name sat in a build, and a person put all 7 in that build: 5 "UOBF-glass-marker-v3(4)-print" on Nov 24, "hotdog_hero_4color_30mm_multicolor(5)-12-2" and "Taca - amendoins". Today's matcher already files 6 of them (a file or a title stands behind the name); only Taca, with the name alone (55) and a run (15), still asks. The rule files exactly that one and moves no print anywhere people did not put it: the other 98 replay to the same place before and after, and no print in the data was moved out of a build holding its own name.

**Not done:** the three "puzzle_fit_test_v3/v4/v5" prints on Nov 30 asked, each against "puzzle_fit_test" of an earlier version, and went into that build. That is a `like` name (a different version) and three prints of one run: not enough to say a version is the same plate, so they still ask. The bridge needs no release: `printKey` and `readableTitle` are untouched, and placement runs in the Worker.
