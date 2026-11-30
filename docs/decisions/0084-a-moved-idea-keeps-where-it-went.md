# 0084. A moved idea keeps where it went, so what was on its way follows it into the build

Status: Accepted. Builds on [0076](0076-the-app-finds-the-build-a-print-belongs-to.md)'s `merged_into` and the moved-attempt retry of PR 738 (issue 737).

**Decision:** "Tidy up later" (`POST /items/:id/move`) sets `merged_into` on the idea it deletes to the build it went into, and `POST /items/:id/unmove` and `POST /items/:id/restore` clear it. Photos and a create retry then follow the idea:

- A create retry (`POST /items`, same id) for an idea that was moved meanwhile is answered `200` with the build it is in now, rather than `409 deleted`. The outbox takes that as saved, sends no edits to the moved idea, and refetches. An idea deleted outright (not moved) still answers `409 deleted`.
- A photo `PUT` to the moved idea lands in the build (also one that landed before the move and is sent again). A photo for an idea deleted outright is still `404`.
- A photo arriving after the move lands in the build as a photo of the build, not of the attempt the move went into, if it went into one.
- **Undo of the move** takes back the photos it moved (the ones the undo lists), and nothing else: a photo that reached the build after the move stays there, once, and is not duplicated. Photos sent after the undo land on the idea again.
- A moved idea is no longer listed in Recently deleted: it is in its build, and bringing it back there would only duplicate it (Undo is the way back). `GET /items/:id` for it is still `404`.
