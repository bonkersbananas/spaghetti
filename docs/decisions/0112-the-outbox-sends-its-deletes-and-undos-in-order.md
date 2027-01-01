# 0112. The outbox sends its deletes and Undos, in order

Status: Accepted (Jan 1, 2027)

**The rule:** what the server has, or may have, gets its delete or its Undo sent, in the order they were asked for, and tried until it is answered.

An outbox entry keeps them in `asks` (`lib/outbox.ts`), saved on the device with the rest. Each goes before anything else of the same idea, build, print, photo or file, and holds up nothing that isn't about it. A delete and an Undo of which neither has gone cancel out. An item with something in the outbox is deleted and brought back there too, rather than past it.

**A whole idea's or build's delete doesn't wait for something in it** that is being sent (a big photo on a slow line), and neither does its Undo. What reaches the server after the delete is refused there, and that "not found" drops nothing here when a delete or an Undo crossed it: it is sent again after the Undo. The first save of an idea and single prints, photos and files do wait for their own request, as a delete that overtook it would find nothing.

**Your Undo brings back your own delete only.** Every try of a delete has the same `Idempotency-Key`, so its answer says whose it was even when an earlier answer was lost: done means this device's, and its Undo is sent; "not found" means there was nothing of ours to delete, and its Undo is dropped.

**An Undo that takes more than five seconds is said**, once, and what it brings back stays on screen meanwhile.

**Why:** deletes used to go out beside the queue, and each way an Undo could cross one had a guard of its own. Every guard fixed one order and left another: 986 and 988 took four rounds of review, and prints, photos and ideas could still be lost or come back.

**How it is kept:** `test/unit/outbox-runs.test.ts` makes up saves, deletes, Undos and reloads over a bad connection, the same ones every time. Change the outbox only with it green, and with `OUTBOX_RUNS=20000` once.

**Not covered:** an item with nothing waiting is still deleted directly, with its own error message. A request from a page just closed that reaches the server after the next page's delete can't be ordered by either page.
