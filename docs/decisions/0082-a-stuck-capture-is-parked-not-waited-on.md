# 0082. A capture the server keeps refusing is parked, so the ones behind it still go

Status: Accepted. Amends [0005](0005-offline-read-only-with-outbox.md).

**Decision:** the outbox sends entries (one per item, each with its own create, attempts, finishes, files and photos in that order) from the oldest, one request at a time. An entry whose send fails on its own account three times in a row (`PARK_AFTER` in `lib/outbox.ts`: an answer with a status, or an exception while building the request) is **parked**: it stays in the outbox and IndexedDB exactly as it is, with its photos' Idempotency-Keys, and the next entry goes. It is tried again on its own backoff (2, 4, 8, 15, 30, 60 s by its failure count), goes through as soon as the server takes it, and falls due at once when the connection returns or the tab is shown.

**Not parked, wait on the head as before:** anything that would hit every entry alike, since skipping ahead only adds requests: offline (a request that never got an answer, a timeout, `lib/connection.ts` saying offline), 401/403 (signed out), 408/429 and 502/503/504 (the platform). **When the server fails for everyone** (a bad deploy answers 500 to anything): once every entry has failed since anything last got through, or three different ones have, the queue backs off as a whole as it did before parking, one request per step (an entry not yet tried first, else the one that waited longest), instead of each entry on its own clock. A new capture is a try of its own. A reconnect, the tab being shown or a retry tap makes one entry due, not all of them. A client exception (not a failed request) is the entry's own and parks it.

**So the order is no longer strict across items:** a capture can reach the server before an older one that is parked. Within an entry nothing is reordered. No entry depends on another (attempts, finishes, files and photos are queued under the item they belong to), so this is safe; an entry that ever needs another to go first must say so here and be passed over until it has.

**Why three:** one bad answer (a deploy, one 502) clears within the 2 s and 4 s backoffs and keeps a healthy queue in order; an entry still failing after about 6 s is not a blip, and every minute it was waited on was a minute every newer capture on that phone waited too, with no sign why.

Taking out the step that kept failing (a photo removed, an attempt deleted) forgives the entry at once. Parking is in memory: a reload tries every entry again in queue order. Nothing is dropped, which is principle 7.
