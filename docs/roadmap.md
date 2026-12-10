# Roadmap

**The autopilot's plan on fctl is the live version of this plan; this file is a copy, kept in the repository so agents can see what the phases and pull request numbers in commit messages refer to, and it can be behind.** When your pull request finishes an item here, tick it in the same pull request. Settled decisions, including the "no"s, are in [decisions/](decisions/README.md).

**Where it stands:** v1 is built and merged (PRs #1–#12): capture, ideas, builds and attempts, journal and search with "what worked last time", Pantry, Printer page, .3mf files, dark mode, offline, command palette, and an accessibility and performance pass. It is deployed at https://spaghetti.day (docs/deploy.md).

**Direction (Carl Oscar, 10 Nov):** implement the UI improvements spec in its suggested order, make the repo better for agents, then the features and the agent-facing service below. The ideas come from another agent's review; add more as building goes on.

**Stack:** Cloudflare Worker (Hono API + React 19 SPA as static assets), D1 via Drizzle, R2 for photos and slicer files; runs locally and in Docker on workerd.

## Now: UI improvements spec

The spec is `docs/specs/ui-improvements.md`. Its sections, in the suggested order:

- [x] §1 Shared building blocks (PrintProgress, SpoolDisc rim, OutcomeStrip) and §9 small polish, with the styleguide split per section first (#14)
- [x] §5 Pantry (rims, AMS remaining, fill discs, desktop list view; #17) and §6 Journal (one icon per row, plate pictures, printing progress, compact rows; #19), side by side
- [x] §3 Build page: summary under the notes, aligned attempt photos, compare two attempts (#23)
- [x] §2 Today screen and §7 Navigation (Today tab, header search, now-printing card, styleguide out of the sidebar) (#29)
- [x] §4 Idea page (proportions, link cards and a preview endpoint) and §8 Motion (photo transitions, outcome tap, reflow, stepping between attempts): done in #25, and the reflow when a print gets its answer on Today in #55

## Now: agents in the repo

- [x] Doctor script and a browser-path option; screenshots continue past failures and don't depend on the date; contact sheets and visual diffs against main; a seeded dev mode; this roadmap and the decision records; scaffolding for a route, component and endpoint; a design-review agent; the attempt sheet split into parts

## Next: features

- [x] Live updates between the two of you (a change feed with a cursor, which events and webhooks reuse later) (#13)
- [x] Push notifications: "Tugboat is off the bed. How did it go?", with Worked / Partly / Spaghetti buttons where the platform has them ([0016](decisions/0016-web-push-nudges.md); setup in [deploy.md](deploy.md))
- [x] Insights and recipes: recipes are done (a what-worked attempt saved under a name, on the spool's page, in the Pantry, in search and in the attempt sheet; [0017](decisions/0017-recipes-are-frozen-attempts.md)); insights are done too: the Year so far at `/year` (success rate by material and plate, which change fixed which failure, a mosaic of what got made, the builds that took the most tries; `GET /api/insights`)
- [x] Richer ideas: an "Up next" queue (the inbox section, Today's row) and who it's for, and a short thread of comments between you two on every idea and build ([0024](decisions/0024-comments-read-state-and-push-batching.md); searchable, with a line for unread ones on Today; reactions on ideas, builds and comments, [0038](decisions/0038-reactions-a-curated-six.md))
- [x] Wishlists: each person's ranked top ideas, shared with the other unless kept private, dragged into order, a tap from a build ([0028](decisions/0028-wishlists-per-person-shared-by-default.md))
- [x] Search, again: settings numbers, coach suggestions and spools are findable; questions in words, time phrases, names, Swedish twins and typos are understood; what worked leads, with "Start again" ([0031](decisions/0032-search-reads-questions.md))
- [x] Share out: a public, read-only link to one idea, build or twist for someone who isn't signed in, made on purpose from the share button and stopped at once with Undo; photos, notes, attempts and settings, no people, comments or files ([0075](decisions/0075-a-public-link-shows-one-thing-read-only.md))
- [x] Share out the models: a shared page shows each model and slicer file as the app's card and opens the app's 3D view of how it prints on a tap, the plate's toolpaths only, never a download; a build's parts too ([0077](decisions/0077-a-shared-page-shows-the-models-and-their-3d-view.md))
- [x] Share to Spaghetti: a Web Share Target for the installed app, `POST /api/capture` with two iOS Shortcuts and a card on the Agents page, and a desktop bookmarklet; see [docs/share.md](share.md) and [the decision](decisions/0015-share-targets-by-device.md)
- [x] Parts and quantities ("print the hull in two halves"): optional parts with a quantity on a build, attempts say which parts they printed and how many came out well, parts from a slicer file, "all printed" offers to finish ([0022](decisions/0022-parts-are-optional-counts-live-on-attempts.md), [docs/api.md](api.md))
- [x] Maintenance and drying: a log with print-hour counters, reminders from each spool's dried date
- [x] Passkeys, signing in on a new device with a link or code, and adding people in the app by invite link; the signed-in devices list ([0026](decisions/0026-passkeys-sign-in-links-and-invites.md), [docs/api.md](api.md); changing your own password is in the app too: account menu → Change password)
- [x] Filament accounting: grams from slicer files update what's left, "not enough for this print", a shopping list (decided: [grams, automatically](decisions/0009-filament-tracked-in-grams.md); a spool starts at 1 kg, each attempt's slicer grams come off it, failed prints in proportion to how far they got, levels follow and stay correctable)
- [x] Read-only printer bridge on the home network: starts and finishes attempts, syncs AMS slots, grabs a camera frame; the app works without it (#22: the program, its routes and [docs/bridge.md](bridge.md); #24: the app side, "off the bed · how did it go?", the printer's live progress and the bridge line and unknown-tray prompt on the Printer page) (on a Mac: one program, an installer with a pairing code, a Printer-page guide; see [0033](decisions/0033-mac-bridge-paired-by-code.md)) (decided: [optional and read-only](decisions/0010-optional-read-only-printer-bridge.md); a small program on a home computer using the printer's local MQTT, FTP and camera, never Bambu's cloud and never a command to the printer; the printer can stay in cloud mode, LAN Only with Developer mode is the fallback: [0074](decisions/0074-the-bridge-listens-in-cloud-mode.md); read-only proven by `test/bridge/read-only.test.ts`, and `spaghetti-bridge check` reports each channel)
- [x] Prints go to the build they belong to ([0076](decisions/0076-the-app-finds-the-build-a-print-belongs-to.md)): the Worker matches what the bridge files by its file's name (kept files and attempts' files, copies and accents included), downloads and "Open in Bambu Studio" just before, a build started moments before, and the printer's estimate; a match takes the print with one line saying why ("Not this build?"), an unsure one asks "Which build is this?" on the print's card with its best guesses; any attempt moves to another build, an idea or a new one with one Undo, and a printer's build left empty goes with it. Bridge 0.2 sends what the printer said and follows the print (needs a release). Still to do: a mark in Spaghetti's own sliced files, read by the bridge when it has the file.

## Later: Claude in the app

Both items use the Worker's `ANTHROPIC_API_KEY` secret, set by Carl Oscar in the Cloudflare dashboard and kept across `wrangler deploy`; locally it goes in `.dev.vars`, which is never committed. The features are hidden when the key is absent, so the app works fully without it. Both are for people only, with a per-day cap so a key can't run up a bill, and both use the official `@anthropic-ai/sdk` (fetch-based; check it bundles on workerd) with `claude-opus-5-5`.

- [x] **Import an idea from a model page** (see [0019](decisions/0019-claude-drafts-ideas-from-model-pages.md)): paste a MakerWorld, Printables or Thingiverse link (or share it from the phone), and Spaghetti drafts the idea: a title, a short note, the source link, the model's pictures, the designer, the license, and suggested material and settings. The person tidies it up.
  - Anthropic's server-side web fetch tool (`web_fetch_20260209`, `allowed_domains` limited to the model sites) reads the page, so the Worker never fetches arbitrary URLs for it. The draft comes back structured through `output_config.format` (a JSON schema); handle `stop_reason: "refusal"`.
  - Pictures come from an allowlist of the sites' image CDNs and are stored with `needsResize`, so the next browser makes the thumbnails ([0004](decisions/0004-photos-resized-in-the-browser.md)).
  - Agents may get an `import_idea` MCP tool later.
- [x] **Read a print from its photo** (see [0023](decisions/0023-claude-reads-a-print-from-its-photo.md)): when an attempt gets a photo (taken by hand, or the bridge's camera frame), Claude looks at it and *suggests* how it went (Worked, Partly or Spaghetti) and which failure tags fit, from the built-in list. Spaghetti, warping, layer shift, stringing and the rest each come with a short reason.
  - It only ever suggests. Like the bridge's suggested tag (#24), the suggestion is pre-selected and clearly marked "suggested" in the attempt sheet, and the person confirms or changes it. It never sets an outcome on its own.
  - It reads the attempt's large photo variant from R2 (already resized in the browser) and returns a structured output whose tags are an enum of the built-in tag slugs.
  - On Today's print card and in the "how did it go?" nudge too (#58); on Today the off-the-bed question takes the photo itself and the suggestion arrives within a second (#66). Left for later: a way to ask again for a photo that wasn't read.
- [x] **Name an idea saved without a title** (see [0070](decisions/0070-claude-names-an-idea-saved-without-a-title.md)): a photo or a note captured with no title and no model link gets a few plain words from Claude (Haiku 5.5) a few seconds later, in place; a person's title always wins.
- [x] **Tags on ideas, and "only" / "all but" filters** (see [0100](decisions/0100-ideas-have-optional-tags-shown-only-or-all-but.md)): optional short tags ("40C3") on an idea, added on its page or in capture only if wanted; Ideas shows only one tag's ideas or all but them, remembered on the device, so an event's burst doesn't drown the rest.
- [x] **Suggested tags** (see [0101](decisions/0101-suggested-tags-are-offers-from-words-a-burst-or-the-photo.md)): a dashed offer on an idea and in capture from its words, a burst of tagged ideas, or Claude reading its photo (the 40C3 logo); never applied by itself.

## Next: agents using the service

- [x] Agent identities and scoped tokens ("via Claude for Alex" in the journal): named agents with bearer tokens in four scopes, shown quietly as "via"; see [docs/api.md](api.md)
- [x] MCP server on the Worker: search, what worked, a build's story, capture idea, start, log and finish attempt, spools and slots; see [docs/mcp.md](mcp.md) and [the decision](decisions/0014-mcp-hand-written-stateless.md)
- [x] OAuth for the MCP server, so Claude's apps (claude.ai connectors, the iPhone app) connect with a sign-in; typed-in tokens still work (decision 0029, [docs/mcp.md](mcp.md))
- [x] OpenAPI from the zod schemas: `GET /api/openapi.json`, per caller's scopes, with a test that every route is described (a build's whole story as markdown: `GET /api/builds/:id/story.md`)
- [x] Events: a cursor and webhooks (the change feed, `GET /api/changes`, and signed, retried webhooks on it, managed on the Agents page; decision 0025)
- [x] Resident agents, suggest-only: ~~failure coach~~ (done, decision 0027), ~~weekly digest~~ (done: the week page, its Claude paragraph and the Sunday push, decision 0030), ~~idea scout~~ (done: three checked MakerWorld/Thingiverse models a week on Today and the week page, Keep or Not for us, [0040](decisions/0040-the-idea-scout-suggests-three-models-a-week.md))
  - [x] Label photo to spool fields: "Read the label" in Add a spool and on the spool page ([0031](decisions/0031-claude-reads-a-spool-label-from-its-photo.md))
- [x] 3D view of a sliced print (#404): ~~G-code reader~~ (done: `src/shared/gcode`), ~~viewer with a layer slider~~ (done, decision 0036), live progress (the viewer of a printing attempt shows the printed layers solid and the rest as a ghost, following the bridge)
- [x] Native phone feel: no page zoom on touch screens (viewport, `touch-action`, WebKit gesture events), photos zoom in place in the viewer (pinch, pan, double tap), text follows iOS's text size ([0039](decisions/0039-no-page-zoom-photos-zoom-in-place.md))
- [ ] Slicer folder watcher: uploads each exported .gcode.3mf and starts a "still printing" attempt

## Slicing

- [x] Models sliced in the browser: an .stl or plain .3mf kept as it is and sliced with OrcaSlicer's own engine, its .gcode.3mf beside it ([0046](decisions/0046-models-are-sliced-in-the-browser.md), [docs/slicer.md](slicer.md))
- [ ] Slicing settings people set easily ([0047](decisions/0047-slicing-settings-in-one-shape.md)): ~~one settings shape in people's words, mapped to Orca's presets in one place~~ (done: `shared/slicing/settings.ts`, `orca.ts`), ~~"Slice with…" on a model's card with a background re-slice and its before → after, the settings kept per model, one undo~~ (done, [0049](decisions/0049-a-model-keeps-its-settings-and-one-slice-to-undo.md)), ~~workspace defaults and recipes~~ (done, [0051](decisions/0051-slicing-defaults-live-on-the-printer-page-recipes-keep-slices.md)), ~~lay a model on another face~~ (done, [0050](decisions/0050-a-model-can-be-sliced-lying-on-another-face.md)), ~~fin supports~~ (done, [0052](decisions/0052-fins-are-built-into-the-model-when-it-is-sliced.md); the [proposal](proposals/fin-supports.md)), ~~the 0.2, 0.6 and 0.8 mm nozzles, each with its own qualities, every slice for the main nozzle~~ (done, [0056](decisions/0056-each-nozzle-slices-with-its-own-presets-and-qualities.md); printing with the second nozzle comes with Spaghetti's own slicer, session #923)
- [ ] Spaghetti's own slicer ([proposal](proposals/rust-slicer.md)): ~~a choice beside OrcaSlicer's engine, which slices what ours can't yet~~ (done, [0055](decisions/0055-spaghettis-own-slicer-beside-orcaslicers-engine.md), [docs/slicer.md](slicer.md)), the default once a print from it has come out right on the X2D (`DEFAULT_SLICER` in `src/shared/slicing/defaults.ts`)

## Twists (adapting existing models)

Proposal: [docs/proposals/twists.md](proposals/twists.md); decision [0043](decisions/0043-twists-are-models-we-print-our-own-way.md).

- [x] Stage 1a: the `twists` table and `/api/twists` (data and API)
- [x] Stage 1b: the Twists screen and twist page, "Make a twist" from an idea (a build or attempt gets "Save as twist" in 1c)
- [x] Stage 1c, builds: a build can print a twist (`items.twist_id`), "Print it" / "Print it again" on the twist page, and the page lists what was printed
- [x] Stage 1c, the rest: "Save as twist" on a build (its header), MCP tools (`list_twists`, `add_twist`), search finds twists
- [x] Stage 2a: STL scale, mirror, rotate and "fit to N mm" in the browser (`shared/mesh.ts`, the twist page's "Adapt an STL"); no preview yet
- [x] Stage 2a, keeping it ([0053](decisions/0053-a-twist-keeps-its-adapted-model.md)): "Adapt an STL" keeps the result as the twist's model (`twist_files`), the page shows the model card (sliced on save, "Slice with…", the 3D view), the Twists screen uses its plate picture as cover, and "Print it" carries the sliced file into the build's first attempt
- [ ] Stage 2b: the 3MF spike (edit the transform of a project .3mf, keeping plates and settings)

## Deploy

- [x] Deployed to https://spaghetti.day with D1 and R2; one-step `pnpm ship`. Adding the two people is the last step (see [no CI deploys](decisions/0011-no-ci-deploys.md))

## Done (v1)

- [x] Phase 1 foundation and design system (#2) · docs/printer.md (#1) · .3mf reader (#3)
- [x] Phase 2 capture and ideas (#4) · dark mode and offline shell (#5)
- [x] Phase 3 builds and attempts (#6) · offline reading and finishing (#7)
- [x] Phase 4 journal, search, what worked (#8) · command palette (#9)
- [x] Phase 5 Pantry, Printer page, .3mf on attempts (#10) · fresh-eyes pass (#11) · recipe note cards (#12)

## How sessions work here

Each UI pull request shows 390/1440 px screenshots in light and dark and waits for review (see "Screenshots" in [AGENTS.md](../AGENTS.md)); fctl's review agents check the code. Sessions touching the same files run one after another.
