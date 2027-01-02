# 0112. The outbox sends its deletes and Undos, in order

Status: Accepted (Jan 1, 2027)

**The rule:** what the server has, or may have, gets its delete or its Undo sent, in the order they were asked for, and tried until it is answered.

An outbox entry keeps them in `asks` (`lib/outbox.ts`), saved on the device with the rest. Each goes before anything else of the same idea, build, print, photo or file, and holds up nothing that isn't about it. One that was never sent makes way for the next. Anything of an item with something in the outbox is deleted and brought back there too, rather than past it: the item, a saved print, a photo or a slicer file.

**They don't wait for uploads.** They go before every entry's saves, and beside one that is on its way (a big photo on a slow line), unless it is the save of that very thing, as a delete that overtook it would find nothing. What reaches the server after its build was deleted is refused there, and that "not found" drops nothing here when a delete or an Undo crossed it: it is sent again after the Undo.

**An Undo is always sent, whoever's delete it was.** The person asked to have it back, and the other can delete it again. Telling whose delete it was lost work: a delete that landed but was answered 500, or whose key the server had forgotten, looked like the other person's. What keeps a late retry of an Undo from undoing a later delete of the other person's is its own `Idempotency-Key`, for the two days the server remembers it.

**A delete asked for more than an hour ago isn't carried out any more.** The other person may have gone on with the thing since. The server is asked whether it is still there: gone is done; still there, it stays, with what waited in it, and that is said once. A capture, print or photo of this device's own whose first save was never confirmed is the exception: nobody else knows it yet, so its delete always goes.

**What a deleted build or idea refuses is tried once more, after two minutes.** The other person may delete a build and tap Undo seconds later, and what this phone sent in between was dropped for good. It is held (`refused`, kept with the entry), goes again under a new key, and is only dropped, and said, when it is refused a second time.

**What is said:** an Undo that takes more than five seconds, once, and not while there is no signal or for a capture that is still to be sent; a delete called off as above; and something typed or photographed that is dropped because the other person deleted what it belongs to, once for all that is dropped together. Words typed on after a first save count as well; the words of that save don't, as they are in Deleted.

**Why:** deletes used to go out beside the queue, and each way an Undo could cross one had a guard of its own. Every guard fixed one order and left another: 986 and 988 took four rounds of review, and prints, photos and ideas could still be lost or come back.

**How it is kept:** `test/unit/outbox-runs.test.ts` makes up saves, deletes, Undos, reloads, days away and the other person's deletes over a bad connection, through the functions the screens call, the same ones every time. They type on while a save is on its way, too. Change the outbox only with it green, and with `OUTBOX_RUNS=7000` once (about 35 seconds and 400 MB, within Node's own limit; `OUTBOX_FIRST=7001` goes on with the next ones).

**Not covered:** an item with nothing in the outbox is still deleted directly, with its own error message. A request from a page just closed that reaches the server after the next page's delete can't be ordered by either page. Going back to an older version of the app forgets the deletes and Undos that wait at that moment. A build's own page, search and the Journal still show what a waiting delete hides in the lists.
