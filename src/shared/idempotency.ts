/**
 * A write sent again after its answer was lost carries the same key as the first send, and the server answers it
 * with the first answer instead of doing it again (worker/idempotency.ts; the client's side is lib/api.ts).
 */
export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";
/** On an answer the server gave from memory: the request had already been done, this send did nothing. */
export const REPLAYED_HEADER = "Idempotent-Replayed";
/** A key: 8 to 100 letters, digits, `-`, `_`, `:` or `.` (a UUID is fine). */
export const IDEMPOTENCY_KEY = /^[\w.:-]{8,100}$/;

/**
 * Paths under /api whose writes are never answered from memory, so the browser neither keys nor resends them: one
 * list for both sides, so they can't drift.
 *
 * - Mounted before the middleware (worker/app.ts): signing in and links (`/session`), joining (`/join`), the bridge's
 *   pairing (`/bridge`). Their one-time codes are used up by the first send, and a resend would be refused.
 * - Answers that carry what is shown once and kept only hashed or sealed (agent tokens, webhook secrets, passkeys and
 *   sign-in links, OAuth codes), and writes with effects outside the database (a webhook's test or retry delivery,
 *   a password change that checks the current password): `/agents`, `/webhooks`, `/account`, `/oauth`.
 *
 * The paths are without `/api`, as the client calls them (`/account/password`).
 */
export const UNKEYED = /^\/(health|session|join|bridge|agents|webhooks|account|oauth)(\/|\?|$)/;
