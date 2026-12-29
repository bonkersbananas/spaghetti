# Deploying

Spaghetti is live at **https://spaghetti.day**. This page says what exists there, how it was set up, and how to deploy, roll back, back up and add people. Deploys are run by hand from a session, never from CI ([decision 0011](decisions/0011-no-ci-deploys.md)).

## What exists

| What | Name | Notes |
| --- | --- | --- |
| Worker | `spaghetti` | Hono API plus the built React app as static assets, the daily cron (04:00 UTC) and observability, all from `cloudflare.config.ts` (the Vite plugin and `cf deploy` read it) |
| D1 database | `spaghetti` | binding `DB`; its id is in `cloudflare.config.ts` and `wrangler.jsonc` |
| R2 bucket | `spaghetti-photos` | binding `PHOTOS`: photos and slicer files |
| Custom domain | `spaghetti.day` | the Worker's only way in: `workers_dev` and `preview_urls` are off |
| `www.spaghetti.day` | | a proxied placeholder DNS record and a redirect rule: 301 to the apex, path and query kept |
| workers.dev subdomain | `spaghetti-bb4` | the account has one, because Cloudflare refuses to register a cron trigger without it. Spaghetti's own workers.dev and preview URLs stay off, and the account has no other Workers that it could expose |
| Zone settings | | Always Use HTTPS on, minimum TLS 1.2 |

Two files describe the Worker: `cloudflare.config.ts`, which the Vite plugin (2.x) writes into the build and `cf deploy` uploads, and `wrangler.jsonc`, which the Wrangler commands that need a config read (`wrangler d1 …`, `wrangler types`, the Worker tests, `wrangler secret put`). Change a binding, route, cron or var in both: `test/unit/config-match.test.ts` fails when they differ. Wrangler can't deploy what Vite plugin 2 builds; `pnpm ship` uses `cf deploy`. `wrangler.jsonc` also keeps a `preview_database_id`, the old all-zero placeholder: local development (`vite.config.ts` hands the dev server the same id), the e2e servers and the container key their local database by it, so local state didn't move. Nothing remote uses it.

The session cookie is `Secure` whenever the request is https, which is the case on the domain. The API's CSRF check compares the `Origin` header with the request's own origin, so `https://spaghetti.day` is accepted and other sites are not.

## The API token

Deploys use `CLOUDFLARE_API_TOKEN` (fctl's project secret). It is deliberately narrow: Workers Scripts Write, D1 Write and Account Settings Read on the account, and Workers Routes Write on the spaghetti.day zone only. It was made as an account-owned token and checked with `pnpm ship`, remote migrations, `pnpm db:export --remote` and `pnpm user:add --check --remote`; no R2 permission and no `CLOUDFLARE_ACCOUNT_ID` were needed (wrangler finds the one account). If a deploy ever asks for more, add that permission rather than using a broad token.

One-time setup (the bucket, the domain's `www` record and redirect rule, the zone settings) was done with a broader token. Changing those again needs one too.

## Routine deploys

```sh
pnpm ship
```

(pnpm has its own `deploy` command, as it has `doctor`, so ours is `ship`. It is `scripts/ship.ts`.) It runs `pnpm build`, applies the remote migrations (`wrangler d1 migrations apply DB --remote`) and then `cf deploy --prebuilt --force` (the build is in `.cloudflare/output/v1`; `cf deploy --dry-run` builds and checks without uploading). `pnpm ship --help` prints the usage and deploys nothing; `--message "<text>"` sets the version message, `--note "<sentence>"` says what changed for the two people (below), and any other argument is refused. It ends with `✓ Live at https://spaghetti.day` and a line `Migrations applied: <names>` (or `none`, or `unknown (check d1_migrations)` when the list couldn't be read), made by reading `d1_migrations` before and after applying; quote that line in a ship's report instead of reading wrangler's output. Migrations go first, so a schema change must keep the running version working (add, don't rename or drop in one step).

Why `--force`: with `CI=1` (which `pnpm ship` sets) `cf deploy` is stricter than `wrangler deploy` was. It stops when the Worker was last changed from the dashboard or the API, and when a var shares a secret's name, where wrangler warned and went on. The migrations have already been applied by then, so a stop would leave a migrated database under the old Worker. `--force` restores wrangler's behaviour (it also replaces an active traffic split without asking, which a deploy did anyway). `cf` has no narrower option that skips only the "last deployed from" check.

### What browsers keep

The built files under `/assets/` are kept for a year (`public, max-age=31536000, immutable`, `public/_headers`), and so is the slicing engine under `/slicer/`: their names change when their content does. Anything missing there is a 404 with `no-store`, so an app left open across a deploy never keeps a miss. The pages (`index.html`), `sw.js`, `whats-new.json` and the files in `public/` without a hash in their name are asked about again each visit (`og.jpg` is kept for a day). A new file under `/assets/` must have a hash of its content in its name (`e2e/asset-caching.spec.ts`). `pnpm ship` also compares every built file under `/assets/` with the live one of the same name, after the build and before the migrations: other content where the live file is kept (`immutable`) stops the ship, as a browser that has the old one would never ask again. A site that doesn't answer is reported and doesn't stop it.

### The note: what changed for the two people

The update toast ("A new version is ready") says in one sentence what is new. The sentence is written when you ship, with `--note`, not per pull request:

```sh
pnpm ship --note "You can react to comments now."
```

Write it the same way every time:

- One sentence, at most about 60 characters, in plain words about what the two people can now do or what got better: "You can react to comments now.", "Photos open faster on phones."
- No jargon (PR, CI, e2e, refactor, bundle), no names, no issue numbers.
- Leave out what people can't notice (tests, tooling, docs). When nothing visible changed since the last ship, ship without `--note`: the version is still recorded, with no sentence, so pages on it or later never see an older note.
- Several visible changes: pick the one they will care about most, or join two short ones.

The ship adds the version to `whats-new.json` in the build (every ship, with or without a sentence), made from the live site's current file plus the new entry (the last 30 are kept, each named by the build's entry script, `/assets/index-<hash>.js`). A page several versions behind shows the notes newer than its own version (the newest two joined); a page whose version isn't listed (older than the last 30) shows only the newest entry, if it has a sentence. If the live file can't be read the ship starts a new one, and if the file can't be written it deploys without it. Without any note (local builds, Docker, a failed fetch) the toast keeps its old words, "Refresh to get it. Nothing you captured is lost."

Check a deploy with `curl https://spaghetti.day/api/health`, which answers `{"ok":true}`.

## Rolling back

- The code: `pnpm exec wrangler rollback` returns to the previous version (`pnpm exec wrangler deployments list` shows them). It doesn't touch the database.
- The data: D1 Time Travel restores the database to any minute of the last 30 days: `pnpm exec wrangler d1 time-travel info DB`, then `pnpm exec wrangler d1 time-travel restore DB --timestamp=<unix time>`. That replaces the live data, so take a backup first.

## Backups

```sh
pnpm db:export --remote --output backup.sql
```

This exports the schema (tables, indexes, views, triggers and the search index) as the database holds it, every table's rows and the search index's rows (see `scripts/lib/db-backup.ts`; `test/unit/db-backup.test.ts` restores one into an empty database and compares). Restore into an empty D1 with `wrangler d1 execute DB --file backup.sql`. Photos live in R2 and aren't in the export.

## Adding or resetting a person

**In the app (the usual way):** account menu → Invite someone makes a single-use link, good for a week; the new person opens it, picks a name, a username, a color and a passkey or a password, and is signed in ([0026](decisions/0026-passkeys-sign-in-links-and-invites.md)). Pending invites are listed there and can be withdrawn. Someone who can't sign in but still has a signed-in device makes "Sign in on another device" there (a QR code or a code, good for ten minutes).

**From a session (resets, or when nobody can sign in):** `pnpm user:add` keeps working. Passwords come from an environment variable, never from the command line. Running the command again for an existing username changes their name, color and password and signs them out everywhere, which is how a forgotten password is reset. People change their own in the app (account menu → Change password). A reset leaves their passkeys alone; remove those in the app (account menu → Passkeys) if a device is lost.

```sh
SPAGHETTI_PASSWORD="$SPAGHETTI_PASSWORD_KALASPUFF" pnpm user:add --remote --username kalaspuff --name "Carl Oscar" --color tomato
SPAGHETTI_PASSWORD="$SPAGHETTI_PASSWORD_XIXA" pnpm user:add --remote --username xixa --name Marie --color sea
```

`pnpm user:add --check --remote` writes nothing and only proves the token can reach the database.

## Passkeys

Passkeys are tied to the site they were made on: `WEBAUTHN_RP_ID` (`spaghetti.day`) and `WEBAUTHN_ORIGINS` in `cloudflare.config.ts` and `wrangler.jsonc`. Don't change them after people have passkeys: every passkey stops working (passwords keep working, and new ones can be made). Locally (`pnpm dev`, `pnpm start`, the e2e tests) the relying party is `localhost`, so open the app as `http://localhost:…`, not `127.0.0.1`. No secrets are involved.

## Push notifications

The "how did it go?" nudges ([0016](decisions/0016-web-push-nudges.md)) are Web Push signed with a VAPID key pair. The public half is `VAPID_PUBLIC_KEY` in `cloudflare.config.ts` and `wrangler.jsonc` (not secret); the private half is the `VAPID_PRIVATE_KEY` secret on the Worker, which a deploy keeps (`cf deploy` uploads with the secrets kept, as `wrangler deploy` did). Without it the app works as before (subscribing still works, nothing is sent). To make or replace the pair (replacing it makes every device's subscription useless: people turn notifications on again):

```sh
pnpm vapid:generate --out /tmp/vapid.key        # writes the private key to the file (mode 600) and prints the public key
pnpm exec wrangler secret put VAPID_PRIVATE_KEY < /tmp/vapid.key && rm /tmp/vapid.key
# put the printed public key in cloudflare.config.ts and wrangler.jsonc (VAPID_PUBLIC_KEY), then `pnpm types` and `pnpm ship`
```

The script never prints the private key and refuses to overwrite a file. The deploy token can set secrets. For local development, `pnpm vapid:generate --dev-vars` appends a fresh pair (both lines) to `.dev.vars`, which is never committed; the dev server has no service worker, so a real subscription needs `pnpm build && pnpm start`, and a browser that can reach its push service (Chrome uses Google's).

The nudges run from a cron every 5 minutes (`*/5 * * * *`, next to the daily purge at 04:00 UTC): an open attempt that the bridge saw come off the bed, or whose slicer estimate plus ten minutes has passed. "Your week" ([0030](decisions/0030-the-week-is-computed-with-one-paragraph-by-claude.md)) goes out from the same cron: on Sunday between 19:00 and 22:00 Stockholm time, once per person and week, to devices with its switch on (the default); no extra trigger is needed. iPhone and iPad only get web push for an app added to the Home Screen (iOS 16.4 or later): the settings say so.

## Webhooks

Webhooks ([0025](decisions/0025-webhooks-signed-from-the-cron.md)) keep their signing secrets encrypted under a key made from the `WEBHOOK_SECRET_KEY` secret, and from nothing else (not the VAPID key, so redoing push can never break them). Without it the Agents page says "Webhooks need a key on the server; see docs/deploy.md" and every `/api/webhooks` endpoint answers `503 webhooks_unavailable`. Set it once, before the first webhook is added; this generates and sets it without ever printing it, and a deploy keeps it. Never change it afterwards (webhooks made under another key fail until they are added again):

```sh
openssl rand -base64 32 | pnpm exec wrangler secret put WEBHOOK_SECRET_KEY
```

A write that records a change also starts a delivery pass (`waitUntil`), and the 5-minute cron sends what that missed and the retries. The e2e tests and screenshots set `WEBHOOKS_ALLOW_LOCAL` (webhooks may then go to 127.0.0.1, where the stand-in receiver in `scripts/lib/fake-claude.ts` listens); never set it on a real Worker.

## Claude drafting ideas

"Open in Bambu Studio" ([0058](decisions/0058-open-in-bambu-studio-by-a-signed-link.md)) signs its short-lived links with a key derived from the same `WEBHOOK_SECRET_KEY` (no new secret). Without it the endpoint answers `503 open_unavailable` and the action shows "Couldn't open it just now". `/open/*` is in `run_worker_first`, so nothing else to set up.

Drafting an idea from a model page ([0019](decisions/0019-claude-drafts-ideas-from-model-pages.md)) uses the `ANTHROPIC_API_KEY` secret, already set on the live Worker (`pnpm exec wrangler secret put ANTHROPIC_API_KEY`; it is kept across `pnpm ship`). Without it the feature is hidden. Locally, put `ANTHROPIC_API_KEY=sk-ant-…` in `.dev.vars` (never committed). The e2e tests and screenshots don't need a key: they point `ANTHROPIC_BASE_URL` at a stand-in server (`scripts/lib/fake-claude.ts`). The 5-minute cron also finishes drafts whose request was lost.

The same key lets Claude suggest what to try after a failed print ([0027](decisions/0027-failure-coach-suggests-what-to-try-next.md)); every run is a row in `coach_runs`: `pnpm exec wrangler d1 execute spaghetti --remote --command "SELECT status, run_outcome, detail, created_at FROM coach_runs ORDER BY created_at DESC LIMIT 10"` says why an attempt got no ideas. The same key lets Claude suggest how a print went from its photo ([0023](decisions/0023-claude-reads-a-print-from-its-photo.md)). Every read is a row in `photo_reads`: `pnpm exec wrangler d1 execute spaghetti --remote --command "SELECT status, run_outcome, detail, created_at FROM photo_reads ORDER BY created_at DESC LIMIT 10"` says why a photo got no suggestion (`unsure`, `refusal`, `api_error` with its HTTP status in `detail`, `timeout`, `cap`, `too_large`).

And reading a spool's label ([0031](decisions/0031-claude-reads-a-spool-label-from-its-photo.md)) is a row in `label_reads`: `SELECT status, run_outcome, detail, created_at FROM label_reads ORDER BY created_at DESC LIMIT 10` says why a label filled nothing (`unreadable`, `refusal`, `api_error`, `timeout`, `cap`, `too_large`, `bad_shape`). Its cap is 20 a day, apart from the photo reads.

If a real link doesn't draft, read why from the runs (never the page's content or the key, only statuses and codes):

```sh
pnpm exec wrangler d1 execute spaghetti --remote --command \
  "SELECT datetime(at/1000,'unixepoch') AS at, item_id, outcome, detail FROM draft_runs ORDER BY at DESC LIMIT 10"
```

`outcome` is `drafted`, `refusal`, `not_readable` (Claude said the page wasn't a readable model page), `not_found` (Printables' API said there is no such model, so Claude's answer wasn't used, [0071](decisions/0071-printables-models-are-read-from-its-public-api.md)), `max_tokens` or another `stop:…`, `bad_json` or `bad_shape` (the answer didn't match the schema; `detail` names the fields), `timeout`, `api_error` or `exception`. `detail` is JSON: `source` (`worker_fetch`: the Worker read the page; `worker_api`: it read the site's API, MakerWorld's design API because the page was challenged or Printables' GraphQL API; `web_fetch_api`: Anthropic's tool read Printables' API for the Worker, which Printables throttles; `web_fetch`: Anthropic's tool read the page, because the Worker could not), `pageStatus` (the HTTP status of the Worker's own fetch; `null` = no answer; 403 on a Cloudflare challenge page), `pictures` (`found`, `stored` and a short `refused` reason per picture: host not allowed, not a JPEG or WebP, a download status), `pageUnreadable` (the Worker got a page with nothing in it to read), `unread` (why the Worker read nothing: `challenge`, `not_found`, `no_model`, `unreachable`, `http_<status>`, `not_html`), `apiUnread` (why the site's API gave the Worker nothing, in the same words; `http_429` is Printables throttling Workers), `apiFetch` (Printables: what Claude's web fetch made of the API address it was handed: `read`, its error code such as `url_too_long` or `unsupported_content_type`, or `not_tried`), `asked: 2` (Claude's fetch read Printables' API but Claude called it unreadable, so it was asked again with the model as data), `httpStatus`, `errorType` and the SDK's `message` for an API error (401 is a wrong key, 404 a model the key can't use, 400 a request the API refused), `stopReason`, and `fetchErrors`, the web fetch tool's codes (`url_not_allowed`, `url_not_accessible`, `unsupported_content_type`, `too_many_requests` …). A draft that failed before calling Claude (the day's cap) has no run.

### The idea scout

The weekly idea scout ([0040](decisions/0040-the-idea-scout-suggests-three-models-a-week.md), its link check [0067](decisions/0067-the-scout-sees-a-link-alive-through-the-api-or-claudes-fetch.md)) uses the same key. Each week is a row in `scout_rounds`:

```sh
pnpm exec wrangler d1 execute spaghetti --remote --command \
  "SELECT monday, status, run_outcome, detail, datetime(ran_at/1000,'unixepoch') AS ran FROM scout_rounds ORDER BY monday DESC LIMIT 5"
```

`run_outcome` is `done`, `nothing` (Claude found nothing), `all_dead` (every link was dropped), `cap`, `refusal`, `timeout`, `api_error` or `exception`. `detail` counts what Claude gave (`asked`, `malformed`, `repeated`, `dead`, `kept`), how many searches and page reads it made (`searches`, `fetches`), how the kept ones were seen alive (`aliveBy`: `api` MakerWorld's design API, `page` the Worker read the page, `web_fetch` Claude's own fetch read it in that answer), and why the others were dropped (`deadBy` and `dropped`, each link with its reason and `inSearch`, whether Claude's search had returned it): `not_found` (the site says there's no such model), `no_model` (a page that names no model, like Thingiverse's soft "not found"), `challenge` (a bot challenge, and Claude hadn't read it either), `http_<status>`, `unreachable`, `not_html`, `no_why`.

To run a week's round again (after a fix), delete its row if it has no picks (`status` `nothing` or `failed`); the next 5-minute cron (from 07:00 Stockholm time) makes a new round and asks Claude again. Picks are never deleted: they are what the scout remembers.

```sh
pnpm exec wrangler d1 execute spaghetti --remote --command "DELETE FROM scout_rounds WHERE monday = '2026-11-16' AND status <> 'done'"
```

The cap of 3 Claude runs a UTC day counts rows by `ran_at`, so deleting a round frees its run.

## Where agents and the bridge point

- MCP server: `https://spaghetti.day/mcp` ([mcp.md](mcp.md)). Claude's apps add it as a custom connector and sign in with OAuth: `/oauth/*`, `/.well-known/oauth-*` and the consent page `/authorize` are on the same domain. That needs no new binding or secret: `pnpm ship` applies migration `0028_oauth` and deploys, and `runWorkerFirst` in cloudflare.config.ts sends the OAuth paths to the Worker. After a ship, check `curl https://spaghetti.day/.well-known/oauth-authorization-server` and that `curl -i -X POST https://spaghetti.day/mcp` answers 401 with a `resource_metadata` challenge.
- API base for tokens and the printer bridge (`BRIDGE_APP_URL`): `https://spaghetti.day` ([api.md](api.md), [bridge.md](bridge.md)). Make a token with `pnpm agent:add --remote ...` or in the app (Account menu, Agents). To revoke a production agent token, use D1: `pnpm exec wrangler d1 execute spaghetti --remote` with `UPDATE agent_tokens SET revoked_at=<ms> WHERE id=<token row>`, reading the row with the same condition first; the token then answers 401. The `SPAGHETTI_PASSWORD_*` env passwords no longer sign in on spaghetti.day and must not be retried: wrong tries spend the person's sign-in allowance.
