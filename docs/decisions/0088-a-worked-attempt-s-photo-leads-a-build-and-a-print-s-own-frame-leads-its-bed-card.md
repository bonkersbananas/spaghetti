# 0088. A worked attempt's photo leads a build, and a print's own photo leads its bed card

Status: Accepted (found in walks on Nov 27 and Nov 30, 2026)

**Decision:** the one cover rule (`bestPhoto` in `shared/cover.ts`, used by the browser and the Worker) now orders a build's photos: 1. its final photo (`coverPhotoId`, chosen when it is done); 2. the newest photo of the latest attempt that worked; 3. its own first photo (an idea's inspiration picture, kept when the build was started); 4. the newest photo of any attempt. An idea has only its own photos and is unchanged. A build with no photo still falls to its plate picture, then its note card.

A bed card (a print on the bed or waiting for its answer: `PrintingCard` on Today, the Printer page and the build page, the answer sheet's header, and the sidebar's `NowPrinting`) leads with that attempt's own newest photo (the printer's camera frame, or one a person took) when it has one (`printCoverOf`), else the plate render of its own file, else a calm tile with the build's glyph (the same size as a picture, so cards side by side stay even). It never falls back to the build's cover or another attempt's photo: under the "Printing" badge that would read as a picture of what is on the bed (amended Dec 2, 2026, found in the evening printer-loop walk). The answer run shows the same picture for each print.

**Why:** a build whose Attempt 2 worked kept leading with its own first photo, often a picture from the idea or Attempt 1's. And after a print was moved into a build, its card showed the build's photo while Claude's line under it described the print's camera frame. Photos come first, and the photo that matters is the one of the print itself.

**Amended Dec 17, 2026:** a build's page, while a print is on the bed or off it waiting for its answer, leads with that attempt's own newest photo (the printer's camera frame) as the large picture, so a frame that arrives on an open page is the hero, not one more thumbnail; once the print is answered the page leads by the rule above again.

**Amended Dec 22, 2026:** the printer's own camera frame (`Photo.fromPrinter`) is not a photo somebody chose. Since [0107](0107-an-identical-reprint-joins-the-printers-build-that-still-asks.md) a build may hold seven prints of one thing, each with one dim frame, and the newest of those took the cover from the idea's good photos. So step 2 is the newest photo *a person took* of the latest attempt that worked and has one; a frame comes after the build's own photos (and still leads when there is nothing else, or when someone makes it the cover). "Finish build" follows: with only frames beside photos of the build's own it picks no final photo, and the build keeps the cover it had, without the "Final print" chip. A print on the bed still leads with its own frame, as above.

**Not changed:** a failed attempt never outranks the build's own photo; "Finish build" still picks the final photo as before (`finalPhoto`).
