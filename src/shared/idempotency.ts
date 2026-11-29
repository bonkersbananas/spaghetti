/**
 * A write sent again after its answer was lost carries the same key as the first send, and the server answers it
 * with the first answer instead of doing it again (worker/idempotency.ts; the client's side is lib/resend.ts).
 */
export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";
/** On an answer the server gave from memory: the request had already been done, this send did nothing. */
export const REPLAYED_HEADER = "Idempotent-Replayed";
/** A key: 8 to 100 letters, digits, `-`, `_`, `:` or `.` (a UUID is fine). */
export const IDEMPOTENCY_KEY = /^[\w.:-]{8,100}$/;
