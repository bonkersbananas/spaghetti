# The save layer

How Spaghetti keeps people's work safe (principle 7: never lose work), in one place. Read this before you add or change a write path: a screen that saves, a button that sends, an upload, an Undo. It says which layer a write belongs to, the rules every write follows, the cases its tests must cover, and how to test each with the e2e fixtures.

The reasons are in the decisions: [0005](decisions/0005-offline-read-only-with-outbox.md) (offline is read-only, except captures and finishing a print), [0082](decisions/0082-a-stuck-capture-is-parked-not-waited-on.md) (the outbox parks a stuck capture), [0083](decisions/0083-a-send-is-kept-until-it-is-answered.md) (a comment or shopping line is kept until answered), [0084](decisions/0084-a-moved-idea-keeps-where-it-went.md) (a moved idea keeps where it went). Decision [0076](decisions/0076-the-app-finds-the-build-a-print-belongs-to.md) covers prints that move or merge. Paths are under `src/` unless they start with `e2e/`, `test/` or `docs/`.

## The one fact behind every rule

A send can **land on the server while its answer is lost** (Wi-Fi drops the answer, a page closes on a keepalive request, a tab is killed). The client then does not know whether the server has the change, and the other phone may have changed the same thing meanwhile. Every layer below exists so that a send made again is the same send, and never overwrites, duplicates or resurrects anything.

## The layers

From the server outwards.

### 1. Idempotency keys (the base of everything)

- `api()` in `client/lib/api.ts` sends every write (any method but GET, HEAD, OPTIONS) with an `Idempotency-Key`, a **new** UUID per call, unless the caller passes `idempotencyKey`. When the fetch rejects (no answer), and the browser is online, the body is a string or empty and the request wasn't cancelled, it sends the call once more after `RESEND_MS` (700 ms) under the same key. Uploads (FormData, Blob) are not resent there.
- The Worker (`worker/idempotency.ts`, middleware `idempotent`) keeps the answer (any status under 500, JSON or 204, at most 256 KiB) for two days, per actor and key. The same key with the same method, path with query and body SHA-256 gets the stored answer back with `Idempotent-Replayed: true`, and the write is not done again. The same key with anything else, or on a body it can't hash (over 16 MiB or no length), is `422 key_reused`. A multipart body is hashed by its parts (name, file name, type, bytes), because each `FormData` has its own boundary. `pruneIdempotent` clears old rows in the daily cron.
- `shared/idempotency.ts` holds the header names, the key's shape (8 to 100 of letters, digits, `-_:.`) and `UNKEYED`: paths whose writes are never answered from memory and that the client neither keys nor resends. Client and Worker both read it, so they can't drift: `/health`, `/session`, `/join`, `/bridge`, `/agents`, `/webhooks`, `/account`, `/oauth`. The rule for membership: one-time codes (a resend would be refused), answers that carry a secret shown once, and writes with effects outside the database.
- `client/lib/keepalive.ts`: `api()` gives small writes `keepalive: true` (within the 64 KiB browser quota, which `reserveKeepalive` tracks), so a change finishes even if the page goes right after. Sign-in, passkey and OAuth calls keep a normal fetch.
- `client/lib/pending-key.ts`: `pendingKey(name)` gives **one change** one key, the same on every retry and, with a `name`, after a reload (it lives beside the unsent words in `lib/unsent.ts`). `sendPending` forgets the key once the server answered (done or a 4xx refusal, which the server also keeps) and keeps it for a lost answer or a 5xx.

### 2. Autosave (fields that save as you type)

- `client/lib/use-autosave.ts`, `useAutosave(value, save, { keepAs, from })`: saves 600 ms after the last change. **One save at a time** (a second request in flight could arrive first and the older text would win; the next starts when the one in flight settles). Retries at 2, 5, 10, 30 s, also after the component unmounts (what was typed is only in its closure). Flushes on unmount and on `pagehide`. With no connection it shows "waiting" and tries again at 30 s or when the connection returns (`subscribeConnection`).
- After a send with no answer it sets what the server has to a value equal to nothing, so the next save sends the field even if the person typed it back to the old words. After a refusal (4xx) it counts as known.
- `keepAs` keeps an unsent change in `localStorage` (`client/lib/unsent.ts`, key `spaghetti:unsent:<name>`) as the field changes and clears it when saved. A killed tab gets it back at the next visit. Anything older than 24 hours is left alone (the other person has moved on). Used by the attempt sheet, item title and note, spool and printer forms, twists, recipes.
- `useFollowServer` and `useLiveFields` (same file) keep a field in step with the server's copy: a field takes the server's new value only while untouched, and a save sends **only the fields this screen changed** (`useItemFields` in `client/lib/item-fields.ts` for an item's title, note and for-whom), never the ones beside them, which the other phone may have edited. `useLiveFields` passes a `{ key }` from `pendingKey` to the save, and a replayed answer (`{ replayed: true }`) makes fields that still show the change take the server's copy.
- `useKeepEditing` (`client/lib/read-only.ts`, decision 0005's Nov 18 amendment): a field focused when the connection drops stays editable and waits on the device.

### 3. Kept drafts and saving on leave

- `client/lib/kept-draft.ts`, `useKeptDraft(name, { value, blank, restore })`: for a form that sends on submit (add a spool, the upkeep sheets; the shopping sheet and the capture sheet keep their drafts their own way). Keeps what is filled in under `unsent` while open and not blank, restores it once per opening, and only the submit clears it (`clear`). It writes only after the form first holds something, so the blank form of an opening can't wipe what waits.
- `useSaveOnLeave` (same file): fields that save on blur get no blur when they are removed or the page is killed, so this runs their `save` on unmount and `pagehide`. `save` must do nothing when there is nothing to send.

### 4. Kept sends (comments, shopping lines, weighings, a new build for a moved print)

- `client/lib/kept-ids.ts` keeps each send **by the id it goes under**, with its words, in `localStorage` (`spaghetti:kept-ids`) from the moment it starts until an answer settles it (`keptId`, `sentId`). The server takes a known id for the row it already has, so a send made again is never a second row. The thread's or list's next answer says which ids landed (`forgetLanded`) and sends the others again (`unsettled`, `claim`). Rules are in decision 0083; the short version:
  - Settled by an answer: forgotten. By no answer with the page there: the words go back into their box (`keepBack`, marked `back`), and are never sent by the device itself. By the page going: the next answer of its thread or list decides.
  - Only the author's: a kept send is reused, sent again or put back only for the person who wrote it (`by`).
  - Expiry: a send whose words are in the box, or without words, goes after 24 hours. A send holding the only copy of its words, or a delete still to make, never expires on age.
- `client/lib/box.ts` (`boxes(...)`): the words typed into a message box or the shopping add field, kept on the device and shared across fields and tabs by `storage` events. `free(name)` is true only when the box is empty **and not focused**: words go back there only then, else they wait in the kept send. Focus is a **count** (`focus(name, on)`), not a flag, because a removed field's cleanup runs after the new field's layout effect.
- Used in `client/lib/comments.ts` and `client/lib/shopping.ts`. Comment edits that wait are kept apart (`unsent` name `comment-edits`): in a thread's replay, a cached comment equal to the kept text does **not** mean it was sent.

### 5. The outbox (captures, attempts, finishes, photos, slicer files)

- `client/lib/outbox.ts`, IndexedDB `OutboxEntry` per item: its create, attempts, files, finishes and photos in that order, each with a client-chosen id. Entries go oldest first, one request at a time. It works offline (decision 0005): this and finishing a print are the only saved-data writes that do.
- Keys: a photo's upload keeps its `sendKey` in the entry (same key on every try, across reloads); an Undo that brings photos back gives them **new** keys (`freshKeys`), because the old key may hold the server's earlier "not found". An attempt's first send is kept as `sent`, and a create's as `create.sent`: a later try may find the row made by it, and edits made here since go after it as a PATCH.
- Parking (decision 0082): `PARK_AFTER` (3) failures in a row on the entry's own account (an answer with a status, or an exception while building the request) park it, and the next entry goes. Offline, 401/403, 408/429 and 502/503/504 do not park (they would hit every entry); when every entry has failed, or three different ones, the whole queue backs off as one. Parking is in memory: a reload tries everything again in order. Nothing is dropped except what is gone for good: a 409 for a deleted item, a 404 or 409 for a deleted attempt or build, a 400/413/415 refusal of a photo or slicer file (with a toast), a reused key on an upload (it landed).
- A refused create, attempt or finish is **never dropped**: it carries what a person typed, and nothing could put it back. Any 4xx that isn't a deletion (409), a sign-out or a rate limit makes it wait, parked, with its words and photos (the list shows it as waiting), and says so once a session through `couldnt()` (`writeRefused` in `client/lib/items.ts`); it is tried again, and a reload tries it at once. The server makes such a refusal all but impossible: `POST /items` keeps a title past 200 characters by cutting it at a word and starting the note with the rest, keeps a long note whole (`shared/item-words.ts`, up to `MAX_KEPT_NOTE`), counts more than 100 photos as 100, clips tags, and makes a build of a twist gone for good without the link; an attempt's or finish's note is kept whole and its tags clipped to 40. A change of note (`PATCH`) may be up to `MAX_NOTE` (20,000) or shrink a longer kept one, and the note fields stop there (`NoteField` `maxLength`, with "N of 20,000" near it).
- The outbox never answers "failed" to a lost answer: it retries, and what it sends again is the same request under the same ids and keys.

### 6. Stores for pending files (a reload must not lose a pick)

- A file picked on an idea or build page: `client/lib/item-file-store.ts` (IndexedDB `spaghetti-item-files`) keeps it **before** the upload starts. `useReplayItemFiles` sends what a closed page left, after asking the server (`GET /items/:id/files/:fileId/known`) whether it is there. It skips what another tab is sending (a Web Lock named for the file, `whileSending`), stops after 2 tries and forgets entries older than a day.
- A spool's photo: `client/lib/spool-photo-store.ts` (IndexedDB `spaghetti-spool-photos`), replayed from `client/lib/pantry.ts`, which skips a photo another one replaced since (`basePhotoId`, newest per spool) and drops entries older than a day.
- The capture sheet keeps its picked photos in IndexedDB too (`spaghetti-capture`, `client/lib/capture.tsx`), until the capture is queued in the outbox.

### 7. The connection and the read-only window

- `client/lib/connection.ts`: whether the server can be reached. `navigator.onLine` is not enough, so `api()` reports every answer (`reportReachable`) and every request that got none (`reportUnreachable`), except when the page is leaving (cancelled requests on `pagehide` say nothing about the connection) or the caller cancelled. While offline a probe asks `/api/health` at 1, 3, then every 8 s; a spell offline after a short spell online (`isFlapping`) does not restart the probing from 1 s.
- `client/lib/read-only.ts`: offline, saved data is read-only (`useReadOnly`, `canEdit`), because a change would be made on a copy that may be out of date. Things still in the outbox (`pending`) stay editable. After any lost answer the app is read-only until `/api/health` answers (a few seconds, `e2e/probe-after-lost-answer.spec.ts`).

### 8. Moves and merges (a late write must find where its target went)

A phone can still be sending for something the other phone moved. The server records where it went and follows:

- **Attempts**: `attempt_moves` (`worker/prints.ts`: `movedFrom`, `latestMove`; `attemptHome` in `worker/routes/items.ts` for photos). A retry of `POST /items/:id/attempts` whose attempt left `:id` answers `201` with the attempt where it is now, like a merged build or a bridge print. A deleted attempt is `409 deleted`, an attempt that belongs elsewhere without a move row is `409 conflict` (`worker/routes/attempts.ts`). Photo PUTs to the old build follow the attempt.
- **Ideas** (decision 0084): `POST /items/:id/move` records `idea_moves` (`worker/idea-moves.ts`: `ideaHome` follows chains with a seen set, `noteFollowed` records what came after). It never touches `merged_into`, which belongs to the printer's merged builds. A create retry (`POST /items`, same id) answers `200` with the build; photos and slicer files PUT to the idea land in the build; prints are logged there. `POST /items/:id/moved-words` adds typed words after the build's note once. `POST /items/:id/unmove` takes back everything carried and followed; `/restore` ends the record. An idea deleted outright, or whose build was then deleted, answers 404 or `409 deleted`, and the outbox drops what waits.
- **Client**: `client/lib/move.ts` (`moveIntoBuild`: caches change at once, a failure puts everything back, one Undo toast undoes it), `client/lib/idea-moved.ts` (`addTypedWords`, `followIdea`: what the outbox does when its create is answered with the build).

## Rules for every write path

1. **Pick the id on the client** for anything created (items, photos, comments, shopping lines, attempts) and let the server take a known id for the row it has. Rows made again after a lost answer reuse the id through `client/lib/kept-ids.ts`; do not invent a second mechanism.
2. **Keys.** `api()` makes a new key per call: right for a one-off action. Pass `idempotencyKey` only for the *same action sent again*: an autosave change (`pendingKey`/`sendPending`), a kept tick, an outbox upload's tries. Never reuse a key across two actions that happen to have the same body (the second would be answered with the first's old answer), and use a **new** key when an Undo repeats a request that was refused before.
3. **A new path that must never be answered from memory** (one-time codes, secrets shown once, deliveries, effects outside the database) goes in `UNKEYED` in `shared/idempotency.ts`. Nowhere else.
4. **A replayed answer is old.** `api()` says `onReplayed` and `notifyReplay()` (the change feed refetches). Do not write a replayed answer into a cache or into a field: refetch. The outbox does the same for a replayed photo (`response.replayed`).
5. **Send only what this screen changed**, never the whole row (the other phone's edit would be undone). A server that fills only what is empty (a finish) and keeps someone else's value is the other half of this.
6. **One save at a time per field**, in order. A save still waiting is flushed on unmount and `pagehide`, and retried after the screen is gone.
7. **A send with no answer means unknown.** Do not treat it as "not saved" (then writing it again over a newer value) or as "saved" (dropping it). The next send must send what the field shows now, and the next copy from the server must not be taken over a field that shows words still to be sent.
8. **Keep the words before the send starts**, on the device, until an answer settles them: `keepAs` for autosave, `useKeptDraft` for submit-style forms, kept ids for comments and lines, IndexedDB before an upload for files. A pending file is kept **before** its upload begins, and replay asks the server first.
9. **Every kept record expires or is settled** (24 hours for `unsent`, kept ids that hold no only-copy, files and spool photos; a file after 2 tries). A record that is the only copy of the person's words (a waiting comment, a delete still to make) is the exception, and is settled by the next answer instead. A new store must say which of the two it is.
10. **Never trust a loaded list for anything destructive.** A list may be restored from the device or older than the thing. `sweepUntouched` (`client/lib/items.ts`) asks `GET /items/:id` per remembered build before it removes one, and treats no answer as "leave it".
11. **A change to a row still being added awaits its add**, or meets 404 (an edit to a comment whose POST has not been answered). Edits typed during a finish are kept by `noteAttemptEdit` / `withAttemptEdits` (`client/lib/items.ts`) so a late answer does not undo them.
12. **An Undo must not race a late write.** A delete's Undo sends a restore; a late create, upload or edit for the same row must not make the Undo wrong. Keep a delete the page has on its way from being sent a second time by a fetch, and never after an Undo (decision 0083). Photos brought back by an Undo get fresh keys.
13. **Late writes follow moves.** (`DELETE /items/:id` soft-deletes only the item row: its attempts keep `deleted_at` NULL, so new code that finds an attempt by id must join `items` and check `items.deleted_at` itself, as `findLive` in `worker/routes/attempts.ts` does. The attempt POST's existing-id branch (`itemAttemptRoutes`) joins `items` for the same reason: a retry for an attempt of a deleted build is answered `409 deleted`, not `201`, while a moved attempt is still answered `201` where it is now. The outbox drops the attempt and what waits behind it (photos, file) on that answer; an Undo of the build's delete on this phone puts them back and sends them again, and an Undo on the other phone before the retry finds the attempt live. Tested by `test/worker/attempt-retry.test.ts` and `e2e/answer-lost-11.spec.ts`.) A write to a moved attempt or idea is answered with where it is now, not 409/404, unless the target is really gone. A new write path for items, attempts, photos or files must call `movedFrom`/`attemptHome`/`ideaHome` as its neighbours do, or document why not.
14. **Offline is read-only**, except captures, finishing a print, and a field that was focused when the connection dropped. A screen that edits saved data uses `useReadOnly`/`canEdit`.
15. **Removing a field must not lose words.** A field that is removed while focused fires no blur: use `useSaveOnLeave`. The hotkey handler (`client/lib/hotkeys.ts`) swallows a key for 1 s after a field vanishes under a typing person, so letters do not fall through to shortcuts.
16. **A failed send puts back only what it changed** (a weighing puts back only the weight; a note typed meanwhile stays), and never joins words being typed.
17. **A notice says only what the layer knows.** A failed write's toast goes through `couldnt(error, title, description)` (`client/lib/couldnt.ts`): "Couldn't …" only when the server answered with a refusal (4xx); with no answer, or a 5xx, it says "That may not have gone through" and asks the person to look again, since the request may have landed. A parked capture's photo says "Waiting to send", never "not saved". A notice that is not about a write (a file the browser can't read, the clipboard) keeps its own words with `toast.error`.

## The cases every write path's tests must cover

| # | Case | What must hold |
| --- | --- | --- |
| 1 | The send landed, its answer was lost | A resend is the same request (same id and key). One row, not two. A follow-up edit does not 409 against its own landed send. The field shows the server's words after a reload. |
| 2 | The other phone changed the same thing meanwhile | A resend does not put the old words back (the key replays the first answer, or only the changed fields are sent). A kept copy older than the server's does not overwrite. The screen takes the newer copy. |
| 3 | An Undo racing a late write | Undo restores the row with its photos, and a late upload or edit of the deleted row ends in a known state: refused and dropped, or sent again after the Undo with a fresh key. A delete is never sent twice or after an Undo. |
| 4 | A tab killed while offline | Words and files kept on the device come back at the next visit and are sent once. No pagehide runs: the test must not rely on it. |
| 5 | A moved or merged target | The late write lands where the row is now (attempt, idea, merged build), or is refused when it is really gone (deleted idea, deleted build), and what waits behind it is not dropped when it should follow. |
| 6 | A replay | The answer marked `Idempotent-Replayed` is not written into a cache or field; the screen refetches. A reused key on another body is 422 and does not hold up the queue behind it. |
| 7 | An autosaving pick fires only on a change | A keyboard user who merely moves through the choices saves nothing; only a pick saves. |

Add a case's test for each new write path, even when the answer is "not applicable because…", in the PR's description.

## How to test them

Fixtures are in `e2e/fixtures/answer-lost.ts`; all of them route requests through Playwright, and every other request falls through. Read its header comments first. Tests run against the production build on workerd with one throwaway database per worker (`docs/ci.md`). The fixtures give you:

- `loseAnswer(page, url, { method, times, when })`: the request reaches the server for real, its answer is dropped and the page sees a network error. `.landed(count)` resolves after that many were sent, `.sent` lists them, `.stop()` lets later ones through. **A write that must fail fully (also its resend) needs `landed(2)`**: `api()` resends once after 700 ms under the same key, and aborting only the first sees success. For a case where the server would replay the old answer (an attempt POST after a move), lose the resend too (`e2e/answer-lost-7.spec.ts` routes the POST twice).
- `holdAnswer(page, url, { method })`: the first matching request reaches the server, its answer is held; `landed` resolves with the request, then `release()` gives the page the answer, `lose()` drops it. Use it to do something else between the send landing and the page hearing of it.
- `killAndReopen(page, url, before)`: a killed page (no `pagehide`). It copies the context's storage (cookies, localStorage, IndexedDB) to a new context, closes the old page without running unload handlers, and opens `url`. Wait until storage holds the words (poll `storageState`) before killing, or the copy misses them.
- `hangPosts(page, url)`: matching POSTs hang with nothing reaching the server until `drop()`, which fails them; the page is killed right after, before it could try again. A `page.route` that never resolves makes the request **land** when the page closes, so use this for a send that never landed.

Examples, one per case (find the specs by name; each starts with a `beforeEach` that signs in and makes its own ideas):

| Case | Spec |
| --- | --- |
| 1 | `e2e/answer-lost.spec.ts` ("a title", "an attempt's note"): lose the PATCH's answer, the next edit saves; a reload shows what was saved. For a create: `e2e/answer-lost-3.spec.ts` (a capture's answer lost, a title typed meanwhile reaches the server). |
| 2 | `e2e/answer-lost.spec.ts` ("lost answers, then the other device renames it: the retries don't put the old title back"); `e2e/answer-lost-3.spec.ts` ("doesn't undo what the other device changed before its retry"). |
| 3 | `e2e/answer-lost-5.spec.ts` (a photo refused because its idea was deleted is sent again after Undo; a photo removed while its upload is answered as a reused key is deleted too); `e2e/answer-lost-3.spec.ts` (a photo isn't brought back by its retry after the other device deleted it); `e2e/answer-lost-8.spec.ts` (a comment deleted while its send was on its way is deleted once, also when the thread is fetched meanwhile). |
| 4 | `e2e/answer-lost-6.spec.ts` (`killAndReopen` and `hangPosts`: a comment whose first send hung is sent on the next visit, once); `e2e/never-lose-5.spec.ts` ("b2": a note typed offline survives the tab being killed while still offline); `e2e/offline-typing.spec.ts`. |
| 5 | `e2e/answer-lost-7.spec.ts` (an attempt moved while its answer was lost keeps its queued photo); `e2e/answer-lost-9.spec.ts` and `e2e/answer-lost-10.spec.ts` (an idea moved into a build: photo, typed words and kept slicer file follow it). |
| 6 | `e2e/answer-lost-3.spec.ts` ("a photo refused as a reused key doesn't hold up what is queued behind it"); `e2e/answer-lost-4.spec.ts` (a tick sent again on the next visit shows the other person's newer change). |
| 7 | `e2e/keyboard-chips-and-picks.spec.ts`. |

Other specs worth copying: `e2e/outbox-parking.spec.ts` (a refused capture does not hold up the next one), `e2e/keepalive.spec.ts` (a write followed at once by a reload survives), `e2e/probe-after-lost-answer.spec.ts`, `e2e/never-lose-9.spec.ts` (kept files and spool photos: the server is asked first, old ones are dropped after a day, an older spool photo does not replace a newer one).

Worker side: `test/worker/idempotency.test.ts` (the same request twice under one key; another body under the same key is 422) and `test/worker/move.test.ts` (create retry, photo order, undo with late photos and files, an upload racing the move or the Undo, chains). Unit tests of the outbox: `test/unit/outbox-parking.test.ts` and `test/unit/outbox-moved-attempt.test.ts` (a build or attempt removed here while its retry is on its way).

### Traps in the tools

- **Seed unsent work** with `localStorage` in `addInitScript`, not by typing, when the test is about the state after a kill. To hold a late answer use a `PATCH` in `page.route`; `page.route` cannot make a request truly fail: use `route.abort()` for that, then `unrouteAll` and reload ("reload at once" is racy).
- **Reload must be waited on.** After `goto` or `reload`, wait for a visible element (the Title textbox's value) before a hotkey: `toHaveCount(0)` passes while loading. A negative check on something lazily loaded passes before its chunk arrives: wait for a positive sign the region would be drawn by now, and confirm the check fails on main's build.
- **The change feed** (`client/lib/live.ts`) polls every 10 s (every 2 s while a print on the bed is due within a minute or just overdue, `lib/print-ending.ts`): in e2e send `window.dispatchEvent(new Event("focus"))`. It invalidates an item's detail on every change, yours too; there is no `refetchInterval` on `useItem`.
- **The connection after a lost answer**: the app is read-only until `/api/health` answers; wait for the field to be enabled before the next Enter.
- **Freeze the feed with a fulfilled answer, not an abort**: aborting `/api/changes` keeps the app offline; fulfill it with `changes: []`. The offline banner's text is no sign of the state (its chunk may not be loaded yet): wait for the `/api/health` response.
- **Playwright's `setOffline` does not cover the service worker's requests**, so "offline" writes can still land; `context.route` on `/api` stops them but breaks the photo cache (`e2e/offline.spec.ts`).
- **Faking the bridge mid-edit** (`e2e/never-lose-5.spec.ts`): `PATCH /api/attempts/:id` from `page.request`, then wait with `page.waitForResponse` on the `GET /api/items/:id` that shows it, not a sleep.
- **A failed shopping line comes back into the add field only when the field is empty and not focused**: blur it before you look for it (decision 0083). A comment or line typed again before the thread's GET answers reuses the unsettled send's id, so wait for that GET.
- **A killed page's next visit draws the persisted copy** of the thread or list before the server answers (IndexedDB is copied), so a check for the old state may see the copy.
- **Toasts**: Sonner puts a new toast first in the DOM, and undo toasts stay 6 s: use `.first()` or `toHaveCount(n)`.
- **Focus in Playwright Chromium**: a click moves focus to the button (iOS Safari does not); click via `element.click()` in `evaluate` to keep the focus in a field.
- **Retries are signs of a race.** A test that passes only on retry is usually a real race in the app: read the failing try's trace and reproduce by holding the request or answer, do not loosen the test (`scripts/ci-report.ts`, `docs/ci.md`).
