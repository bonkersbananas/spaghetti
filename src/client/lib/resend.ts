/**
 * Idempotency keys for writes (the server's side is worker/idempotency.ts). Every write carries an
 * `Idempotency-Key`. When its answer is lost (the fetch rejects: the page closed on a keepalive request, the Wi-Fi
 * dropped the answer, the tab was killed) the key is kept on this device, and the next send of the same request (the
 * same method, path and body, with no other write to the same thing in between) goes with the same key. The server
 * then answers it with the first answer instead of doing it again, so a resend whose first send had landed neither
 * makes a second row nor puts back what the other device changed since.
 *
 * "The same thing" is the path's first two parts (`/items/<id>`, `/comments/<id>`): a write to it with another body
 * (a newer title, the Undo of a delete) means the earlier request is no longer the one to repeat, and repeating its
 * body later is a new request, done again.
 */
const STORE = "spaghetti:resend";
/** The server keeps answers two days; after a day a send is not taken for a resend. */
const KEEP_MS = 24 * 60 * 60 * 1000;

interface Pending {
  method: string;
  path: string;
  /** A hash of the body, or null for one that can't be compared (an upload): never the same request again. */
  body: string | null;
  key: string;
  at: number;
}

let memory: Record<string, Pending> | null = null;

function load(): Record<string, Pending> {
  if (memory) return memory;
  try {
    memory = JSON.parse(localStorage.getItem(STORE) ?? "{}") as Record<string, Pending>;
  } catch {
    memory = {};
  }
  return memory;
}

function save(all: Record<string, Pending>) {
  const now = Date.now();
  for (const [root, pending] of Object.entries(all)) if (now - pending.at > KEEP_MS) delete all[root];
  try {
    if (Object.keys(all).length) localStorage.setItem(STORE, JSON.stringify(all));
    else localStorage.removeItem(STORE);
  } catch {
    // Private mode or storage full: a resend after a reload is then done again, as before.
  }
}

// Other tabs write too: read their keys afresh when they change them.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === STORE) memory = null;
  });
}

/** `/items/abc/photos/x?y` → `/items/abc` */
export function rootOf(path: string) {
  const parts = (path.split("?")[0] ?? path).split("/").filter(Boolean);
  return `/${parts.slice(0, 2).join("/")}`;
}

/** FNV-1a over the text, with its length: enough to tell two bodies to one path apart. */
function hash(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${text.length}:${(h >>> 0).toString(36)}`;
}

const bodyHash = (body: unknown) =>
  body === undefined || body === null ? "" : typeof body === "string" ? hash(body) : null;

/**
 * The key to send a write with: the one its earlier, unanswered send went with if this is that request again, a new
 * one otherwise. Either way it is remembered for the path's thing until `answered` says the server replied.
 */
export function keyFor(method: string, path: string, body: unknown): string {
  const all = load();
  const root = rootOf(path);
  const verb = method.toUpperCase();
  const content = bodyHash(body);
  const before = all[root];
  const again =
    before &&
    content !== null &&
    before.body === content &&
    before.method === verb &&
    before.path === path &&
    Date.now() - before.at <= KEEP_MS;
  const key = again ? before.key : crypto.randomUUID();
  all[root] = { method: verb, path, body: content, key, at: again ? before.at : Date.now() };
  save(all);
  return key;
}

/** The server answered the send that went with `key` (any status): nothing is left to resend under it. */
export function answered(path: string, key: string) {
  const all = load();
  const root = rootOf(path);
  if (all[root]?.key !== key) return;
  delete all[root];
  save(all);
}
