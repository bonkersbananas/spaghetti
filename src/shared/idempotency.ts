/**
 * A write sent again after its answer was lost carries the same key as the first send, and the server answers it
 * with the first answer instead of doing it again (worker/idempotency.ts; the client's side is lib/resend.ts).
 */
export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";
/** On an answer the server gave from memory: the request had already been done, this send did nothing. */
export const REPLAYED_HEADER = "Idempotent-Replayed";
/** A key: 8 to 100 letters, digits, `-`, `_`, `:` or `.` (a UUID is fine). */
export const IDEMPOTENCY_KEY = /^[\w.:-]{8,100}$/;

/**
 * Routes whose answers carry what is shown once and kept only hashed or sealed (agent tokens, webhook secrets,
 * passkeys and sign-in links, OAuth codes, the bridge's pairing): they are never answered from memory, so their
 * answers are never stored. A resend there is done again, as before.
 */
export const NOT_KEPT = /^\/api\/(agents|webhooks|account|oauth|bridge)(\/|$)/;
