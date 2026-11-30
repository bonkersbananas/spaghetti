# 0084. A moved idea keeps where it went, so what was on its way follows it into the build

Status: Accepted. Builds on the moved-attempt retry of PR 738 (issue 737).

**Decision:** "Tidy up later" (`POST /items/:id/move`) records the move in `idea_moves` (the idea, the build, the time, and what came after). It does not touch `merged_into`, which belongs to the printer's merged builds ([0076](0076-the-app-finds-the-build-a-print-belongs-to.md)): a moved idea stays in Recently deleted, as before, and restoring it brings back its files. The undo (`/unmove`) and a restore (`/restore`) end the record. What the phone that made the idea still had on its way follows it:

- **A create retry** (`POST /items`, same id) answers `200` with the build, not `409 deleted`. The outbox takes it as saved and refetches. Words typed on the idea meanwhile (they wait in the outbox) are added to the build's note after its words, as a move adds them, with a toast that says so (an error toast if the note would be too long). An idea deleted outright still answers `409`.
- **A photo** `PUT` to the moved idea lands in the build after its own photos (also a retry of one that landed before the move). One whose upload raced the move (it checked the idea live, the move committed before its row was written) is carried over once written. A photo for an idea deleted outright is still `404`.
- **A slicer file** `PUT` to the moved idea is kept with the build. The move itself leaves the idea's files on it ([0045](0045-an-idea-keeps-slicer-files-and-they-stay-with-it-as-a-build.md)).
- **A print** (`POST /items/:id/attempts`) is logged in the build; its photos and file follow the attempt as with PR 738.
- A photo that came after a move into an attempt lands on the build, not the attempt: only the build is recorded.

**Undo:** takes back the photos the move carried (its list), and also what followed it into the build (photos and files, noted in `idea_moves.followed`), so one capture is not split between the idea and the build. Sent after the undo, photos land on the idea again. A print logged in the build stays there: it is a print, not part of the idea.

**Move, then delete the build:** the idea's record then points at a deleted build, and what follows finds no home (404 for photos and files, `409 deleted` for the create), as for an idea that was deleted.
