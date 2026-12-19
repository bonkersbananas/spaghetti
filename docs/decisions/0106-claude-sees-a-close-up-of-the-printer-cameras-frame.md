# 0106: Claude sees a close-up of the printer camera's frame

**Decision:** a photo read of the X2D's own camera frame (1920x1080, from the printer's door) sends Claude two pictures: the whole frame and a close-up of the plate's middle (`CLOSE_UP` in `src/worker/photo-read/crop.ts`, cut in the Worker with jpeg-js and enlarged to 1560 px wide). Photos of any other size or type go as before. People keep the original frame; the close-up is made for each call and never stored.

**Why:** 26 of the 47 frames the bridge had uploaded by Dec 19 read "unsure", nearly all because the print is small and far off in the wide frame. Claude shrinks a 1920 px image to about 1568, so a print loses a fifth of its detail before it is looked at; the close-up keeps the same pixels at 1.08x instead.

**This reverses part of [0004](0004-photos-resized-in-the-browser.md)** ("the Worker never decodes an image"), which is amended: the exception is narrow (one frame size, one library, output never stored) and costs about 0.15 s of CPU a frame, a few frames a day. The browser can't do it: nobody is there when a print ends, and the read runs in the Worker.

**Not chosen:** the Images binding (local miniflare ignores `trim`, so a test would pass on an uncropped frame), a crop in the bridge (a release and a reinstall), and a crop instead of the frame (a print near the plate's edge would be cut). `diagnosis.closeUp` in `photo_reads.detail` marks the reads that had one, so the unsure share can be compared.
