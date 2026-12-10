# 0101. Suggested tags are offers: from the idea's words, a burst, or Claude reading its photo

Status: Accepted (Thursday Dec 10, 2026; the second half of xixa's ask behind 0100: "if e.g. you see the 40C3 logos then you can suggest the tag 40c3")

**Decision:**

1. **A suggested tag is an offer, never a change.** It is the dashed `OfferChip` "+ 40C3" (`TagOffer`) before "+ Tag": on the idea page, and in the capture sheet before Save. One tap takes it (it becomes the idea's tag); the cross after its hairline dismisses it, with an Undo, and a dismissed tag is never offered on that idea again (`tag_offers.dismissed_at`, `PUT`/`DELETE /api/items/:id/dismissed-tags/:tag`). At most two show at once. Claude's carries its small sparkle; every one says in its tooltip where it came from.
2. **Three sources, cheapest first, and the app needs none of Claude's:**
   - **Words:** the idea's title, note or link's name names a tag in use, as a word of its own ("40c3" in "badge from 40c3", not "gift" in "gifted"; tags under three letters don't count).
   - **Burst:** the same person's idea just before this one, less than three hours earlier, carried tags: at an event, tag the first and the next ones offer it, and each one taken carries it on. Only the idea just before counts, so an untagged one in between ends the run.
   - **Claude:** an idea's first photo is read once (`worker/tag-read/`, the naming job's shape: a claim, a short wait for the rest of the capture, the call, the cron's fallback) by `claude-haiku-5-5`, told the tags in use, which it prefers; a new tag only for a name the photo clearly shows (a logo, a brand, an event). At most 30 reads a day for both people (`TAG_READS_PER_DAY`). Every run is recorded in `tag_reads` (`run_outcome`, and `detail.why` in Claude's own words when it proposed nothing, or the call's failure).
   Words and burst are worked out by the screens from the ideas they have; only Claude's offers and the dismissals are stored.

**Why:** at about 15 ideas a week, and bursts of many at an event, a tag is worth having only if it costs nothing to give: the first idea of an evening is tagged by hand (or by Claude seeing the logo), the rest offer it in one tap. On production's 180 items (4.3 weeks, Dec 10): 111 came less than three hours after the same person's previous one, so a burst offer would appear on most of an evening's ideas once its first is tagged; a handful of likely tags' words (Christmas, Gift, Desk, Kitchen, AMS…) name 75 of them; 163 have a photo, about 38 a week and at most 18 on one day, under the cap of 30.

**Consequences:** suggestions are offered, never applied: no idea changes without a tap. Claude's read runs for every idea's first photo while the key is set, titled or not, and is not repeated. The burst never looks at the other person's ideas. Builds keep their tags but suggest none.
