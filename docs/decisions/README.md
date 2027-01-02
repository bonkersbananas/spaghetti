# Decision records

One short record per settled decision, including the things we decided **not** to do. Read the list before proposing a feature that might already have a "no" attached, and add a record when a decision is made in conversation, in a review or in an issue, so the next agent doesn't have to ask again.

| # | Decision | Status |
|---|---|---|
| [0001](0001-cloudflare-workers-d1-r2.md) | Cloudflare Workers, D1 and R2, running locally and in Docker on workerd | Accepted |
| [0002](0002-two-people-no-sign-up.md) | Two people, no public sign-up, no teams or roles | Accepted |
| [0003](0003-no-bambu-dependency.md) | Never depend on a Bambu service | Accepted |
| [0004](0004-photos-resized-in-the-browser.md) | Photos are resized in the browser; the Worker has no image library | Accepted |
| [0005](0005-offline-read-only-with-outbox.md) | Offline, saved data is read-only, except captures and finishing a print | Accepted |
| [0006](0006-soft-deletes-with-undo.md) | Deletes are soft and undoable, with a 30-day purge | Accepted |
| [0007](0007-inbox-is-a-uniform-grid.md) | The inbox is a uniform 4:5 grid, not masonry | Accepted, amended by [0092](0092-the-inbox-is-in-time-cards-for-the-newest-tiles-for-the-rest.md) |
| [0008](0008-spools-are-the-pantry.md) | Spools are called the Pantry | Accepted |
| [0009](0009-filament-tracked-in-grams.md) | Filament is tracked in grams, automatically (not built yet) | Accepted |
| [0010](0010-optional-read-only-printer-bridge.md) | An optional, read-only printer bridge | Accepted |
| [0011](0011-no-ci-deploys.md) | No CI deploys | Accepted |
| [0012](0012-one-printer-the-x2d.md) | One printer, the X2D | Accepted |
| [0013](0013-bambu-studio-and-orca-files-only.md) | Only Bambu Studio and Orca files are read | Accepted |
| [0014](0014-mcp-hand-written-stateless.md) | The MCP server is hand-written, stateless and calls the API | Accepted |
| [0015](0015-share-targets-by-device.md) | Sharing in: a share target, an iOS Shortcut and a bookmarklet | Accepted |
| [0016](0016-web-push-nudges.md) | "How did it go?" arrives as a web push nudge, once, answerable in a tap | Accepted |
| [0017](0017-recipes-are-frozen-attempts.md) | A recipe is a named, frozen copy of an attempt that worked | Accepted |
| [0018](0018-upkeep-and-drying.md) | Upkeep is a list with intervals, due-ness is a fact, and it nudges at most once a day | Accepted |
| [0019](0019-claude-drafts-ideas-from-model-pages.md) | Claude drafts an idea from a model page, in the background, only into empty fields | Accepted |
| [0020](0020-started-ideas-stay-and-scrap-returns.md) | Started ideas stay in Ideas, scrapping a build returns it, and deletes can be found | Accepted |
| [0021](0021-profile-pictures.md) | Profile pictures are small squares cropped in the browser, stored in R2 under a versioned address | Accepted |
| [0022](0022-parts-are-optional-counts-live-on-attempts.md) | Parts are optional, and good-piece counts live on attempts | Accepted |
| [0023](0023-claude-reads-a-print-from-its-photo.md) | Claude suggests how a print went from its photo, and only suggests | Accepted |
| [0029](0029-oauth-small-and-on-d1.md) | OAuth for the MCP server is a small implementation on D1, and a connected app is an agent | Accepted |
| [0027](0027-failure-coach-suggests-what-to-try-next.md) | A failure coach suggests what to try next, and only suggests | Accepted |
| [0034](0034-shopping-list-links-not-prices.md) | The shopping list keeps links (shop, Prisjakt), not prices, in an order people set | Accepted (prices: see 0041) |
| [0024](0024-comments-read-state-and-push-batching.md) | Comments between the two of you: read state per person, one push for a burst | Accepted |
| [0025](0025-webhooks-signed-from-the-cron.md) | Webhooks are queued in D1, sent by the existing cron, signed with HMAC-SHA256 under a secret kept encrypted | Accepted |
| [0026](0026-passkeys-sign-in-links-and-invites.md) | Passkeys, single-use sign-in links and invites, all in the app; password stays as the fallback | Accepted |
| [0028](0028-wishlists-per-person-shared-by-default.md) | Each person keeps a ranked wishlist of ideas, shared by default | Accepted |
| [0030](0030-the-week-is-computed-with-one-paragraph-by-claude.md) | The week is computed, with one paragraph by Claude and one push on Sunday evening | Accepted |
| [0031](0031-claude-reads-a-spool-label-from-its-photo.md) | Claude reads a spool's label from its photo, and only fills what is empty | Accepted |
| [0032](0032-search-reads-questions.md) | Search reads questions: filler, outcome, time, names, Swedish twins and typos, in the Worker, with no new index | Accepted |
| [0033](0033-mac-bridge-paired-by-code.md) | The bridge runs on a Mac as one program, paired with a short code | Accepted |
| [0035](0035-a-landing-page-at-the-root-for-visitors.md) | A landing page at the root for visitors, the app for the two people | Accepted |
| [0036](0036-the-3d-view-reads-the-slicer-file-in-the-browser.md) | The 3D view reads the slicer file in the browser and loads only when asked for | Accepted |
| [0037](0037-e2e-tests-what-matters-quickly.md) | The end-to-end tests check what the two people use, quickly: phone width for the core loop and `@phone` tests, no axe, timing on main only | Accepted |
| [0038](0038-reactions-a-curated-six.md) | Reactions: a curated six on ideas, builds and comments, your own included | Superseded by 0042 |
| [0039](0039-no-page-zoom-photos-zoom-in-place.md) | No page zoom on touch screens, photos zoom in place, text follows the phone's size setting | Accepted |
| [0040](0040-the-idea-scout-suggests-three-models-a-week.md) | The idea scout suggests three models a week, checked for dead links, and only suggests | Accepted |
| [0041](0041-shopping-list-reads-the-prisjakt-pages-people-link.md) | The shopping list reads the Prisjakt pages people link (picture, cheapest offers), and nothing more | Accepted |

## Format

Copy this into `NNNN-short-name.md` (next free number), keep it to a screen, and add a row above. A decision that changes gets a new record that says it supersedes the old one; set the old one's status to `Superseded by NNNN`.

```markdown
# NNNN. Title, as the decision

Status: Accepted | Open | Superseded by NNNN

**Decision:** one or two sentences.

**Why:** the reason, in a few lines.

**Consequences:** what this rules out or requires of the code, and what would make us revisit it.
```
| [0042](0042-reactions-are-any-emoji.md) | Reactions are any emoji: a quick row, a full searchable picker, and a line of them on the Ideas and Builds cards | Accepted |
| [0043](0043-twists-are-models-we-print-our-own-way.md) | A twist is another person's model, changed our way: kept with its source, its changes and a recipe | Accepted |
| [0044](0044-phones-have-no-today-tab.md) | Phones have no Today tab: the Journal opens on a Now block and Workshop is the fourth tab | Accepted |
| [0045](0045-ideas-keep-slicer-files.md) | An idea keeps slicer files (.3mf, .gcode.3mf), which stay with it as a build and count as "has a model" | Accepted |
| [0046](0046-models-are-sliced-in-the-browser.md) | An .stl or plain .3mf is kept as it is and sliced in the browser with OrcaSlicer's own engine, its .gcode.3mf kept beside it | Accepted |
| [0047](0047-slicing-settings-in-one-shape.md) | Slicing settings are one shape in people's words (quality, strength, supports, brim, filament, plate, nozzle, scale), mapped to OrcaSlicer in one place | Accepted |
| [0048](0048-big-files-go-in-parts.md) | Files up to 250 MB are kept; over 32 MB they go to R2 in multipart parts through the Worker, with progress and a retry on the card | Accepted |
| [0049](0049-a-model-keeps-its-settings-and-one-slice-to-undo.md) | A model keeps its slicing settings, is sliced again in the background with the slice there kept in view, and keeps one slice to undo | Accepted |
| [0050](0050-a-model-can-be-sliced-lying-on-another-face.md) | A model can be sliced lying on another face: its settings gain an orientation, chosen from plate pictures of the faces it can rest on, and only the slice is turned | Accepted |
| [0051](0051-slicing-defaults-live-on-the-printer-page-recipes-keep-slices.md) | The workspace's slicing defaults live on the Printer page, and recipes keep the slicing settings that worked and slice a model in one tap | Accepted |
| [0052](0052-fins-are-built-into-the-model-when-it-is-sliced.md) | Supports gain Fins: Support Fins (vendored, MIT) builds breakaway fins into the model in the slice worker, loaded only when picked | Accepted |
| [0053](0053-a-twist-keeps-its-adapted-model.md) | A twist keeps its adapted model (`twist_files`), sliced like an idea's, and "Print it" carries the slice into the build | Accepted |
| [0054](0054-removing-a-saved-photo-takes-two-taps.md) | Removing a saved photo or file takes two deliberate steps, still with Undo (an exception to 0006): a photo through the thumbnail strip's menu, never an X on the hero; a file through its "…" menu | Accepted |
| [0055](0055-spaghettis-own-slicer-beside-orcaslicers-engine.md) | Spaghetti's own slicer (Rust, released as WebAssembly) slices a model that picks it, and OrcaSlicer's engine steps in for what it can't do yet, the card saying why; OrcaSlicer stays the default for now | Accepted |
| [0056](0056-each-nozzle-slices-with-its-own-presets-and-qualities.md) | Each nozzle size slices with Bambu's own presets and the qualities keep their names at each nozzle's heights; every slice is for the main nozzle, and a line says so when the two fitted differ | Accepted |
| [0057](0057-a-model-tries-another-nozzle-size-on-its-own.md) | A model can try another nozzle size on its own, and a file still prints through the main nozzle | Accepted |
| [0058](0058-open-in-bambu-studio-by-a-signed-link.md) | "Open in Bambu Studio" hands Bambu Studio a short-lived (10 minutes), HMAC-signed link to one .3mf, made by a signed-in person; the sliced file opens when there is one | Accepted |
| [0059](0059-the-original-model-opens-in-bambu-studio-too.md) | A model's original opens in Bambu Studio too (a sliced model's action offers the sliced file or the original); an .stl is wrapped in a 3MF on the way, streamed in the Worker, up to 32 MB | Accepted |
| [0060](0060-spools-know-their-colours-lines-and-presets.md) | A spool knows its colours (two or three, with no single colour to match), its product line and the Bambu or generic preset it slices with | Accepted |
| [0061](0061-sliced-files-are-written-to-what-bambu-studios-reader-reads.md) | Sliced files are written to what Bambu Studio's own reader reads (system preset names, Bambu's filament and printer ids, one extruder variant, the G-code's object labels), with every rule from its source in a test | Accepted |
| [0062](0062-deleting-an-idea-or-build-asks-first-in-place.md) | Deleting an idea or a build asks first, in place ("Delete this idea?" with Delete and Keep), by trash can or ⌘⌫/Ctrl+Backspace; plain Backspace deletes nothing; Undo still follows (an exception to 0006, like 0054) | Accepted |
| [0065](0065-up-next-stays-a-compact-strip.md) | Up next on Ideas stays a strip of small cards at every width, so it never hides the new ideas under it | Accepted |
| [0066](0066-on-the-bed-means-on-the-plate.md) | "On the bed" means only prints on the plate (printing or off the bed); the stage between prints reads "In progress", and the Builds list leads with what is on the bed | Accepted |
| [0067](0067-the-scout-sees-a-link-alive-through-the-api-or-claudes-fetch.md) | The idea scout sees a link alive through MakerWorld's design API, the page, or a page Claude's own web fetch read in that answer (never search results alone); a site's soft "not found" is dead, and the round records why each link was dropped | Accepted |
| [0068](0068-back-goes-where-a-page-was-opened-from.md) | Back from an idea, build, twist or spool (the control, Escape, the pull down) goes to the page it was opened from, as it was left, and names it; opened directly, it goes to its list | Accepted |
| [0069](0069-a-model-link-shows-once.md) | An idea's model link shows once, as its card, without its tracking bits | Accepted |
| [0070](0070-claude-names-an-idea-saved-without-a-title.md) | Claude names an idea saved without a title or a model link from its photos and note, once, in place a few seconds after it is saved; a person's title always wins, and the idea page marks Claude's until it is edited | Accepted |
| [0071](0071-printables-models-are-read-from-its-public-api.md) | A Printables model is read from its public GraphQL API, by the Worker when Printables lets it or from what Claude's web fetch read of it; the API's "no such model" is no draft, and its pictures come as WebP thumbnails | Accepted |
| [0072](0072-a-quiet-sign-while-claude-names-an-idea.md) | While Claude names an idea its title's place says so (Claude's breathing sparkle and "Naming…" on cards and Journal rows, "Naming…" and what Claude reads on the page), from the first save, as the server says (`titleJob`), and for 15 seconds at most | Accepted |
| [0073](0073-start-a-build-asks-what-you-re-printing.md) | "Start a build" opens a photo picker (ideas, a link or file, or from scratch) instead of an empty build; a blank build left by a closed tab is swept at the next visit to Builds | Accepted |
| [0074](0074-the-bridge-listens-in-cloud-mode.md) | The bridge listens to the printer in cloud mode (LAN Only off, Developer mode off, LAN Only Liveview on), sends only `pushall` and stops when it is refused; files and the camera are optional; LAN Only with Developer mode is the fallback | Accepted |
| [0075](0075-a-public-link-shows-one-thing-read-only.md) | An idea, build or twist can get a public link (`/s/<token>`, 144 bits, made on purpose from its share button): a read-only page with its photos, notes, attempts and settings, no people, comments or files, rendered by the Worker without script; stopping it ends it at once, with Undo; photos only through the token and only without EXIF or other metadata | Accepted |
| [0076](0076-the-app-finds-the-build-a-print-belongs-to.md) | The app finds the build a print belongs to, says why, and one tap moves it | Accepted |
| [0077](0077-a-shared-page-shows-the-models-and-their-3d-view.md) | A shared page shows the models as the app's cards and opens the app's own 3D view on a tap (one small script, the viewer from the page's own build); the view gets the plate's toolpaths without the mesh, never a file to download | Accepted |
| [0078](0078-agents-add-model-files-over-mcp.md) | Agents add `.stl` and `.3mf` files (and PNG renders as photos) over MCP with `add_file`: the Worker reads only what is cheap (type, an STL's size, a sliced file's plate and picture), marks the file as the agent's (`createdVia`), and the next browser that opens the app slices a model quietly and draws its cover and 3D view; no upload-link tool yet | Accepted |
| [0079](0079-one-reminder-and-an-offer-to-turn-notifications-on.md) | A print still unanswered an hour after its first nudge gets one reminder to both people (quiet hours and the 12 h window as before), and a person with no push is offered it once on Today, "Not now" kept on the server | Accepted |
| [0080](0080-claude-second-opinion-on-a-print-s-build.md) | The matcher reads names forgivingly (copies, filler, versions, plurals; never different numbers) and knows a build by its earlier prints; a file opened just before counts for little when its name has nothing in common with the print; when it still can't place a print, Claude is asked once and its pick leads "Is this …?" with its reason, never placing the print itself | Accepted |
| [0082](0082-a-stuck-capture-is-parked-not-waited-on.md) | A capture the server keeps refusing is parked, so the ones behind it still go | Accepted |
| [0083](0083-a-send-is-kept-until-it-is-answered.md) | A comment or shopping line is kept on the device until its send is answered: one whose page went is sent again under its id when its thread or list next answers; words that come back go where they were typed, once, never into words typed since | Accepted |
| [0085](0085-a-run-of-prints-goes-where-the-last-one-went.md) | The matcher also weighs an idea made just before, one word in common and the build a person put the last print in; a run asks (never files alone); a printer-made build goes with the last print that leaves it | Accepted |
| [0086](0086-answer-a-run-of-prints-where-you-are.md) | A bed card's answer opens the sheet over the screen you are on, and one sheet walks the prints waiting, in print order | Accepted |
| [0087](0087-a-phone-slices-models-up-to-1-5-million-triangles.md) | A phone slices models up to 1.5 million triangles; past that, or after a slice took its page down, the card says so and a laptop slices it; models are read a piece at a time | Accepted |
| [0089](0089-a-job-name-is-not-a-path-and-a-model-added-just-before-counts.md) | A print's name is cut at a slash only when it is a path; a model added just before the print counts as fresh; a word inside a longer name is kin; a print still asking joins the run | Accepted |
| [0091](0091-an-idea-named-exactly-like-the-print-is-filed-and-started.md) | A printer print named exactly like a distinctive idea that has nothing printed in it and no rival is filed in it, starting it, without asking | Accepted |
| [0092](0092-the-inbox-is-in-time-cards-for-the-newest-tiles-for-the-rest.md) | The inbox is in time: full cards for the last three days, square tiles for the rest of the week, last week and each earlier month, folded after a few rows | Accepted, amended by [0099](0099-this-weeks-ideas-are-all-full-cards.md) |
| [0093](0093-a-fresh-start-alone-is-no-rival-and-a-model-put-in-an-asking-build-takes-it-on.md) | A just-made idea with only a shared word or a run is no rival to an exact idea title; a printer's build that still asks is open to the next print once a person has put a model in it | Accepted |
| [0094](0094-an-idea-can-be-archived.md) | An idea can be archived: out of the inbox and every list of ideas to do, found by search, brought back from its page or the "Archived · N" foot of the inbox; starting it brings it back | Accepted |
| [0095](0095-the-printers-own-calibration-runs-are-no-print.md) | The printer's own automatic calibration runs make no build, no waiting print and no question; manual calibration prints stay ordinary | Accepted |
| [0096](0096-a-reprint-named-like-a-print-in-a-build-is-filed-there.md) | A printer print named exactly like a distinctive earlier print already in a build, with no rival, is filed in that build without asking; a version-different name still asks | Accepted |
| [0097](0097-agents-with-a-shell-upload-files-by-a-one-time-link.md) | MCP `upload_link` gives an agent with a shell a one-time token (header `X-Upload-Token`, 15 minutes, one file, stored only as a hash, good while the app stays connected) for `PUT /up` to `curl -T` a model or photo to, handled by the same code as `add_file`/`add_photo`; a model's bytes are stored once; base64 stays for tiny files and says when it came out garbled | Accepted |
| [0098](0098-idea-cards-one-voice-archived-way-in-and-months-that-share-rows.md) | Idea cards name themselves in one voice (title face, two lines; a wordless link says a quiet "Untitled idea" over its site), a phone gets a quiet "Archived · 4" under the header that opens a sheet, and small older months (≤ 3 tiles) share rows from md | Accepted |
| [0099](0099-this-weeks-ideas-are-all-full-cards.md) | Every idea from this week (and today plus the two days before, whichever reaches further back) is a full card, no cap; the "This week" / "Earlier this week" tile group is gone; amends 0092 | Accepted |
| [0100](0100-ideas-have-optional-tags-shown-only-or-all-but.md) | Ideas have optional tags (as first typed, matched without case, kept by the build); Ideas filters by one tag, a tap for only it, the line under the row for all but it, remembered on the device, never narrowing Up next; amends 0092 | Accepted |
| [0101](0101-suggested-tags-are-offers-from-words-a-burst-or-the-photo.md) | Suggested tags are dashed offers (one tap takes one, the cross dismisses it for good, never applied by itself): from the idea's words, a burst after the same person's tagged idea (3 h), or Claude reading its first photo (30 a day, every run recorded) | Accepted |
| [0102](0102-capture-offers-recent-tags-ideas-lead-with-tags-and-say-the-day.md) | Capture offers the five tags used most lately, then "N more" in place; Ideas' filter row leads with the tags, before the model chips; a busy week's cards (nine or more, over two days or more) sit under their day's overline ("Today", "Saturday") | Accepted |
| [0103](0103-a-phone-asks-a-print-off-the-bed-from-its-bar-and-the-trail-is-rounds-everywhere.md) | A phone's action bar asks "How did it go?" while a print is off the bed and waiting too (stepping aside while the card's outcomes show); the build summary's attempt trail is numbered photo rounds on desktop too (36 px, seven a row) | Accepted |
| [0104](0104-saying-how-a-print-went-answers-which-build-is-this.md) | A person's answer to "how did it go?" answers "Which build is this?" (the print stays; no card asks); a print the matcher had a guess for stays unplaced to the matcher, so the next print of its name asks instead of being filed silently, while a print in a build of its own makes the next one of its name a reprint filed there | Accepted |
| [0105](0105-an-idea-that-links-a-makerworld-model-shows-its-print-time.md) | The Worker keeps MakerWorld's own print-time prediction (X2D profiles first, else all; "from" the shortest when they differ) for an idea's model link in `model_times`, read by drafts and by a backfill of 3 ideas per 5-minute run, with the reason when nothing was found; an idea card uses it only when no kept file has a slicer estimate | Accepted |
| [0106](0106-claude-sees-a-close-up-of-the-printer-cameras-frame.md) | A photo read of the printer camera's 1920x1080 frame sends Claude the whole frame and a close-up of the plate's middle, cut in the Worker with jpeg-js (an exception to 0004, never stored); other photos go whole | Accepted |
| [0107](0107-an-identical-reprint-joins-the-printers-build-that-still-asks.md) | An exact reprint (same name to the letter, within a week) joins the printer's own build for the print it repeats even while that build still asks (or was answered unsure); the build keeps one question, answering it moves every print of the build and Undo brings them all back; amends 0104 and 0096; the question passes to the oldest reprint if its print goes, and is asked again when a reprint joins an unsure build | Accepted |
| [0108](0108-only-a-build-with-the-prints-name-keeps-a-reprint-from-its-build.md) | A file that takes about as long to print is no rival to an exact name (0091, 0096, 0107); a reprint joins the printer's build that still asks unless another build has the print's own name (a file, title or earlier print), and of several such builds that ask it joins the oldest; amends 0107, 0096 and 0091 | Accepted |
| [0109](0109-a-tap-an-older-answer-undoes-is-put-right-by-the-next-read.md) | A tap on an idea or build that an answer read before it undoes is put right by the next read, within about 10 seconds: nothing new holds, repeats, calls off or merges its reads to hide that, and the small guards already there stay (each way was tried for all taps, and flooded a slow line, overwrote the other person's words or took 300 lines) | Accepted |
| [0110](0110-identical-prints-waiting-are-answered-in-one-step.md) | Waiting prints that are the same print are one step of the answer run: one tap answers them all, a tap on a picture takes one out | Accepted |
