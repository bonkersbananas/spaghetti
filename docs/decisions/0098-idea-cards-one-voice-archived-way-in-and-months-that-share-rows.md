# 0098. Idea cards speak in one voice, Archived has a way in on a phone, small older months share rows

Status: Accepted (Wednesday Dec 9, 2026; xixa picked all three after the sixth design look)

**Decision:** three changes to Ideas, from the sixth look (choices 7, 8 and 9).

1. **One voice for an idea's name on a card.** Under a photo the name is always the title face (Fraunces, semibold, `text-body`, two lines at most): a typed title, a link's name, or the first line of the note (`itemName`'s order is unchanged). A note's first line used to be set in loose Figtree, three lines, as if it were body text; it is a name, so it looks like one, and the rest of the note stays on the idea's page. A note-only card is still its note on the note face (Fraunces, larger for short notes); it has no line under it. A link idea whose link has no readable name ("makerworld.com/en/models/1177790") no longer shows the site's address large with "Untitled idea" under it: the face says the quiet "Untitled idea" (faint, Figtree medium) over the site, once, with no second line under the card. Tiles and Up next follow the same rule.
2. **Archived · 4 near the top on a phone.** A quiet `WayIn` (`ui/WayIn.tsx`: icon, "Archived", the count after a middle dot, `text-small` `ink-faint`) sits under the page header, in its bottom padding, only while there are archived ideas and only on a phone; it opens the archived ideas in a bottom sheet (the rows of the foot's list, with "Bring back"; it closes when the last one is back). The foot stays for desktop and as it was. The first photo moves by about 10 px.
3. **Small older months share a row from `md`.** A group of at most 3 tiles (`MOST_SMALL` in `IdeaGroups.tsx`) that follows another small group sits beside it on the tile grid (5 columns, 6 from `xl`), each keeping its overline and count; a group is as wide as its tiles, never under two columns so a heading like "September 2025 2" fits. A bigger group keeps a row of its own, in order. A phone is unchanged (one group under the other).

**Why:** the look found three kinds of card voice side by side, the archived list three screens down on a phone, and, on a laptop, a month of one idea alone at the far left of an empty row.

**Consequences:** the order of J/K stays the page's order (left to right, then down). `/ideas`' first load grows by about 1 kB gzip.
