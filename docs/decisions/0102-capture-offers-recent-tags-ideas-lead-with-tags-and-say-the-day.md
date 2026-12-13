# 0102. Capture offers the recent tags, Ideas' filters lead with tags, and this week's cards say their day

Status: Accepted (Sunday Dec 13, 2026; xixa picked these from the autopilot's offer of small things after a weekend at an event)

**Decision:**

1. **Capture's "+ Tag" offers the five tags used most lately, then "N more"** (amending 0100). The tags in use come most recently used first (by the newest idea or build that carries each, `recentTagUses` in `shared/idea-tag-edits.ts`); the first five show as chips under the field and the shared `MoreChip` ("7 more") after them shows the rest in place, in the same line, with no new sheet. Typing narrows them as before (matches first, at most eight). The tags the idea already has are its `TagChip`s beside "+ Tag", so they always show. The idea page's tag field is unchanged.
2. **Ideas' filter row leads with the tags** (amending 0100): the tags (most used first, the one on when the page opened first of them, five and "N more"), then a `ChipDivider`, then "Has a model" and "Needs designing". On a phone the row scrolls and the model chips used to push the tags past the screen's edge; the two model chips are always the same and are found past them. One order on phones and laptops.
3. **This week's cards say their day once they span two days or more** (amending 0099): each Stockholm day's run of cards is headed by a quiet `DayLine` in the app's day words ("Today", "Yesterday", "Saturday"), spanning the grid's columns on a laptop. Not a rule or a sticky header, and with one day only there is none. The cards' titles go one heading level under it.

**Why:** at an event three evenings make about fifty full cards on a phone with nothing saying which day, about forty tags in use filled half the capture sheet, and the tag chips that matter most at an event were off-screen behind the model chips.

**Consequences:** capture shows at most five tag chips and "N more" until someone types or opens the rest. A remembered tag filter still leads the tags. A captured idea that starts a new day makes the day lines appear.
