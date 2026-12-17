# 0105. An idea that links a MakerWorld model shows MakerWorld's print time, kept as data

Status: Accepted (xixa asked for it; PR 895 showed "est. 3½ h" on an idea card only from a kept file's slicer estimate, which 12 of 116 open ideas have, while 80 link a MakerWorld model)

**Decision:** the Worker keeps MakerWorld's own print-time prediction (each profile's `prediction`, seconds on the page's design JSON) for the model an idea links, in minutes, in `model_times` (migration 0068; one row per idea). It is read wherever the Worker reads a MakerWorld model: a draft (`runDraft`), and a backfill that visits ideas a few at a time. `shared/print-estimate.ts` uses it only when no kept file has a slicer estimate: **a sliced file's estimate wins**, MakerWorld's prediction is the fallback. The card says it in one compact form at every width (xixa: "est. 15 mi" was cut off on a phone): a clock and `~15m` under an hour (to 5 minutes), half hours up to 3 h (`~1½h`), whole hours above (`~4h`), `~1h+` when profiles or files differ; the label stays "Prints in about 3 h 30 min".

**Which profile counts** (`modelPrediction`, `shared/model-page.ts`): the profiles whose `devProductName` says X2D, if there are any; otherwise all the profiles (the default one among them). One time is that; times that differ give "from" the shortest, the same rule as for files ("~1h+"). Nothing is added up or averaged. A profile with no prediction counts for nothing.

**Which link:** the first MakerWorld model address anywhere in the idea's note (a drafted idea has its link below the note Claude wrote). A row is kept for the cleaned address it was read for: when the note's link changes, the old row is ignored and read again.

**Backfill:** every 5-minute run reads at most 3 ideas (`BACKFILL_PER_RUN`; 80 ideas fill in over about two hours), oldest first, through the Worker's usual fetch for model pages (`readModel`: link safety, caps, timeout, the design API first). Nothing on a page's path fetches: the Ideas list only reads `model_times`. A read that fails for a reason that may pass (unreachable, challenge, an HTTP error) is tried again after a day, three times in all; what the page settles (no prediction on it, not found, not a model page) is not read again until the link changes.

**Why nothing is hidden:** every idea visited gets a row, and `reason` says why it got no time (`no_prediction`, `not_found`, `no_model`, `not_html`, `unreachable`, `challenge`, `http_<status>`), readable in D1: `SELECT item_id, reason, tries, checked_at FROM model_times WHERE minutes IS NULL`.

**Consequences:** `Item.modelTime` (`{minutes, from}`) in the item API; `PrintEstimate.source` says "files" or "makerworld". Printables' `printDuration` is not kept: only MakerWorld was asked for.
