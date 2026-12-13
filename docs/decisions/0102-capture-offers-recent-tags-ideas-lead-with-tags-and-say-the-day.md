# 0102. Capture offers the recent tags, Ideas' filters lead with tags, and this week's cards say their day

Status: Accepted (Sunday Dec 13, 2026; xixa picked these from the autopilot's offer of small things after a weekend at an event)

**Decision:**

1. **Capture's "+ Tag" offers the five tags used most lately, then "N more"** (amending 0100). The tags in use come most recently used first (by the newest idea or build that carries each, `recentTagUses` in `shared/idea-tag-edits.ts`); the first five show as chips under the field, with no counts, and the shared `MoreChip` ("7 more") after them shows the rest in place, alphabetically, in the same line, with no new sheet. It folds only when it hides four or more, so up to eight show in full. Typing narrows them as before (matches first, at most eight). The tags the idea already has are its `TagChip`s beside "+ Tag", so they always show. The idea page's tag field is unchanged.
2. **Ideas' filter row leads with the tags** (amending 0100): the tags (most used first, the one on when the page opened first of them, five and "N more"), then "Has a model" and "Needs designing", after a `ChipDivider` on a phone and at the row's end on a laptop, so "N more" ends the tags. On a phone the row scrolls and the model chips used to push the tags past the screen's edge; the two model chips are always the same and are found past them. One order on phones and laptops.
3. **A busy week's cards say their day** (amending 0099): once this week holds nine cards or more over two days or more, each Stockholm day's cards sit under its name ("Today", "Yesterday", "Saturday") in the overline the older groups use, so the days and "Last week" read as one timeline, the first day too. Not a rule or a sticky header. An earlier day's cards then say their time of day ("9:14 PM") instead of repeating the day. A quiet week has none: each card's time says when, and on a laptop short days would break the grid into rows with holes. The cards' titles go one heading level under the day.

**Why:** at an event three evenings make about fifty full cards on a phone with nothing saying which day, about forty tags in use filled half the capture sheet, and the tag chips that matter most at an event were off-screen behind the model chips.

**Consequences:** capture shows five tag chips and "N more" (or up to eight) until someone types or opens the rest. A remembered tag filter still leads the tags. A captured idea that starts a new day makes the day lines appear.
