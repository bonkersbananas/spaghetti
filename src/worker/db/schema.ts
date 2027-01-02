import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { AgentScope } from "../../shared/agents.ts";
import type { AttemptSettings, Outcome, TagKind } from "../../shared/attempts.ts";
import type { BridgeStatusData } from "../../shared/bridge.ts";
import type { ChangeAction, ChangeActorKind, ChangeEntity } from "../../shared/changes.ts";
import type { CoachItem } from "../../shared/coach.ts";
import type { DraftFailure, DraftFindings, ItemDraft } from "../../shared/draft.ts";
import type { LabelField } from "../../shared/label-read.ts";
import type { ModelSiteId } from "../../shared/model-links.ts";
import type { AttemptPart } from "../../shared/parts.ts";
import type { PersonColor } from "../../shared/people.ts";
import type { MatchReason, SendHow } from "../../shared/print-match.ts";
import type { PriceSuggestion, ShoppingPrices } from "../../shared/prisjakt.ts";
import type { ShareKind } from "../../shared/shares.ts";
import type { SlicingSettings } from "../../shared/slicing/settings.ts";
import type { FileKind, FileSlice, PreviousSlice } from "../../shared/slicing/types.ts";
import type { PrinterSetup, Remaining } from "../../shared/spools.ts";
import type { TwistChange } from "../../shared/twists.ts";
import type { DeliveryStatus, WebhookKind, WebhookState } from "../../shared/webhooks.ts";
import type { WrappedDocument } from "../../shared/wrapped/document.ts";

/** The two people who share the workspace. Made with `pnpm user:add`. */
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  username: text("username").notNull().unique(),
  name: text("name").notNull(),
  color: text("color").$type<PersonColor>().notNull(),
  passwordHash: text("password_hash").notNull(),
  /** R2 key of the profile picture (people/<id>/<version>); null means initials. */
  photoKey: text("photo_key"),
  /** Their wishlist is shared with the others who sign in unless they keep it to themselves. */
  wishlistPrivate: integer("wishlist_private", { mode: "boolean" }).notNull().default(false),
  /** When they waved off the offer to turn notifications on (decision 0079): for good, on every device. */
  pushOfferDismissedAt: integer("push_offer_dismissed_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

/**
 * Signed-in devices. The cookie holds a random token; only its SHA-256 hash
 * is stored, so a leaked database can't be used to sign in.
 */
export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
    userAgent: text("user_agent"),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

/**
 * Wrong current passwords typed when changing one, per person, so the change-password route
 * can't be used to guess. Rows older than the window are ignored and cleared on success.
 */
export const passwordFailures = sqliteTable(
  "password_failures",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    at: integer("at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("password_failures_user_idx").on(table.userId, table.at)],
);

export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;

/**
 * A passkey (WebAuthn credential) that signs one person in on one device. `id` is the credential id
 * (base64url), `publicKey` the COSE key (base64url): nothing in here can sign in without the device.
 * `counter` and `backedUp` are checked and kept up to date at every sign-in (docs/decisions/0026).
 */
export const passkeys = sqliteTable(
  "passkeys",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    publicKey: text("public_key").notNull(),
    counter: integer("counter").notNull().default(0),
    transports: text("transports", { mode: "json" }).$type<string[]>(),
    deviceType: text("device_type").notNull(),
    backedUp: integer("backed_up", { mode: "boolean" }).notNull(),
    /** What the person calls it ("iPhone"); they can rename it. */
    name: text("name").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  },
  (table) => [index("passkeys_user_idx").on(table.userId)],
);

/**
 * The random challenge of one WebAuthn ceremony. Single use (taken with DELETE ... RETURNING), short-lived,
 * and bound to what it was made for: `purpose`, plus the person (adding a passkey) or the invite (accepting
 * one). A sign-in's challenge belongs to no one yet.
 */
export const webauthnChallenges = sqliteTable("webauthn_challenges", {
  id: text("id").primaryKey(),
  challenge: text("challenge").notNull(),
  purpose: text("purpose").$type<"register" | "authenticate" | "invite">().notNull(),
  userId: text("user_id"),
  inviteId: text("invite_id"),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

/**
 * "Sign in on another device": a single-use link (and a short code) a signed-in person makes. Only hashes
 * are stored. `usedAt` is set by the one redeeming it, with the device they redeemed it on.
 */
export const signInLinks = sqliteTable(
  "sign_in_links",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    codeHash: text("code_hash").notNull().unique(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    usedAt: integer("used_at", { mode: "timestamp_ms" }),
    /** The device that used it, from its user agent ("iPhone"). */
    usedOn: text("used_on"),
  },
  (table) => [index("sign_in_links_user_idx").on(table.userId)],
);

/**
 * A single-use link that adds one new person. Any signed-in person can make or withdraw one (everyone is
 * equal); `usedBy` is the person it made.
 */
export const invites = sqliteTable("invites", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  usedAt: integer("used_at", { mode: "timestamp_ms" }),
  usedBy: text("used_by"),
  withdrawnAt: integer("withdrawn_at", { mode: "timestamp_ms" }),
});

/** One try at something an anonymous caller could guess at (a code, a passkey sign-in), for rate limits. */
export const authHits = sqliteTable(
  "auth_hits",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    bucket: text("bucket").notNull(),
    at: integer("at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("auth_hits_bucket_idx").on(table.bucket, table.at)],
);

export type Passkey = typeof passkeys.$inferSelect;
export type SignInLink = typeof signInLinks.$inferSelect;
export type Invite = typeof invites.$inferSelect;

/**
 * Where an item is in its life. A build is the same record as the idea it
 * grew from, moved on; print attempts point at it.
 */
export const ITEM_STAGES = ["idea", "building", "done", "shelved"] as const;
export type ItemStage = (typeof ITEM_STAGES)[number];

/**
 * An idea, and later the build it grows into. Ids are made by the client, so
 * a capture can be shown, queued and retried before the server has it.
 * Deleting sets `deletedAt` (undo clears it); the daily purge removes rows
 * and their photos for good after a while.
 */
export const items = sqliteTable(
  "items",
  {
    id: text("id").primaryKey(),
    stage: text("stage").$type<ItemStage>().notNull().default("idea"),
    title: text("title"),
    note: text("note").notNull().default(""),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    /** The agent it was made through, when it was ("via Claude for Alex"); `createdBy` is then the agent's owner. */
    createdVia: text("created_via"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    /** When it became a build; cleared if it goes back to being an idea. */
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    /** When it was marked done or shelved. */
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    /** The photo picked as the build's final one (checked by the API, not a foreign key). */
    coverPhotoId: text("cover_photo_id"),
    /** Its place in the Up next queue (1 is first), or null when it isn't queued. Only ideas are queued. */
    upNext: integer("up_next"),
    /**
     * When it was put away (decision 0094): an idea nobody wants now, kept but out of every list of ideas to do and
     * found again by search. Only ideas are archived; a trigger clears it (and `archivedBy`) when the item stops being
     * an idea, so starting an archived idea brings it back whichever route starts it.
     */
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    archivedBy: text("archived_by").references(() => users.id),
    /** Who it is for ("Mila"): optional, shown quietly under the title and searchable. */
    forWhom: text("for_whom"),
    /** The twist this build prints (decision 0043). Not a foreign key: the twist may go, and the link goes quiet. */
    twistId: text("twist_id"),
    /**
     * The build this one went into (decision 0076): set on a printer's build that a moved print left empty, which
     * goes with it (deleted). Its address then leads to that build (GET /api/items/:id answers 308), so the bridge
     * that made it still finds its print.
     */
    mergedInto: text("merged_into"),
  },
  (table) => [index("items_stage_created_idx").on(table.stage, table.createdAt)],
);

/**
 * An idea's tags (decision 0100): short words people give it ("40C3", "Gifts") to narrow the inbox by. `key` is the
 * tag in lower case, which is what matches; `label` is how it reads, the first spelling any idea used (the API keeps
 * one spelling per key). A tag exists while an idea uses it. Removing one deletes its row (no undo: adding it again is
 * one tap). The item keeps its tags when it becomes a build.
 */
export const itemTags = sqliteTable(
  "item_tags",
  {
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.itemId, table.key] }), index("item_tags_key_idx").on(table.key)],
);

export type ItemTagRow = typeof itemTags.$inferSelect;

/**
 * Suggested tags kept on an idea (decision 0101): Claude's offers from its photos, and every dismissal, whatever its
 * source (the words and burst sources are worked out by the screens, so only their dismissals are stored). A row with
 * `dismissedAt` is never offered again for that idea.
 */
export const tagOffers = sqliteTable(
  "tag_offers",
  {
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    /** Who offered it: "claude", or the source a dismissal was of ("words", "burst"). */
    source: text("source").$type<"words" | "burst" | "claude">().notNull(),
    /** Claude's reason, a few words. */
    why: text("why"),
    dismissedAt: integer("dismissed_at", { mode: "timestamp_ms" }),
    dismissedBy: text("dismissed_by"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.itemId, table.key] })],
);

export type TagOfferRow = typeof tagOffers.$inferSelect;

/**
 * Claude looking at an idea's photos for a tag (decision 0101): the job and the record of its run, one row per idea
 * (an idea is read once). What the day's cap counts (rows with `ranAt`). `runOutcome` and `detail` say why a run
 * proposed nothing: Claude's own words in `detail.why`, or the call's failure.
 */
export const tagReads = sqliteTable("tag_reads", {
  itemId: text("item_id")
    .primaryKey()
    .references(() => items.id, { onDelete: "cascade" }),
  /** reading: waiting or running; offered: a tag is on offer; none: Claude saw nothing a tag would name; failed. */
  status: text("status").$type<"reading" | "offered" | "none" | "failed">().notNull(),
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  tries: integer("tries").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  ranAt: integer("ran_at", { mode: "timestamp_ms" }),
  runOutcome: text("run_outcome"),
  detail: text("detail"),
});

export type TagReadRow = typeof tagReads.$inferSelect;

/**
 * One go at printing a build: what was printed, how, and how it went. The
 * client picks the id. `outcome` is null while it is still printing.
 * Deleting is soft, like items; the purge removes it (and its photos) later.
 */
export const attempts = sqliteTable(
  "attempts",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    outcome: text("outcome").$type<Outcome>(),
    printedAt: integer("printed_at", { mode: "timestamp_ms" }).notNull(),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    /**
     * When the print stopped on the printer (the printer bridge says so), before anyone said how it went.
     * `finishedAt` stays "when an outcome was given".
     */
    endedAt: integer("ended_at", { mode: "timestamp_ms" }),
    /** A failure tag the printer suggests (a failed or cancelled print, spaghetti seen): a suggestion, never a verdict. */
    suggestedFailureTag: text("suggested_failure_tag"),
    note: text("note").notNull().default(""),
    /** Slugs: built in (shared/attempts.ts) or from the tags table. */
    failureTags: text("failure_tags", { mode: "json" }).$type<string[]>().notNull().default([]),
    successNotes: text("success_notes", { mode: "json" }).$type<string[]>().notNull().default([]),
    settings: text("settings", { mode: "json" }).$type<AttemptSettings>().notNull().default({}),
    /** What it printed of the build's parts, with good pieces counted (shared/parts.ts). */
    parts: text("parts", { mode: "json" }).$type<AttemptPart[]>().notNull().default([]),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    /** Who gave it its outcome (for "Sam had already finished attempt 3"). */
    finishedBy: text("finished_by").references(() => users.id),
    /** The agent it was made / finished through, if any. */
    createdVia: text("created_via"),
    finishedVia: text("finished_via"),
    /**
     * Who started a print the printer recorded, as a person said afterwards (decision 0076). A print from the printer
     * is the printer's, not whoever paired the bridge (`createdBy`): until someone says who started it, it is nobody's.
     */
    startedBy: text("started_by").references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    index("attempts_item_printed_idx").on(table.itemId, table.printedAt),
    // The "how did it go?" nudges look at prints with no outcome, every few minutes: that is a handful of rows.
    index("attempts_open_idx").on(table.printedAt).where(sql`${table.outcome} is null and ${table.deletedAt} is null`),
  ],
);

/**
 * What a build is made of, when it is more than one thing ("Hull half ×2"). Hard-deleted (the client's undo puts
 * the row back under the same id), so attempts' counts for a part that is gone are simply not shown.
 */
export const parts = sqliteTable(
  "parts",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    quantity: integer("quantity").notNull().default(1),
    position: integer("position").notNull().default(0),
    /** One of the build's photos (not a foreign key: a removed photo just stops showing). */
    photoId: text("photo_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("parts_item_idx").on(table.itemId, table.position)],
);

/**
 * Photos, stored in R2 as two WebP or JPEG variants made in the browser:
 * `photos/<id>/large` (about 2048 px) and `photos/<id>/thumb` (about 480 px).
 * Every photo belongs to an item, and optionally to one of its print attempts.
 */
export const photos = sqliteTable(
  "photos",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    /** Order within the item; the lowest is the cover. */
    position: integer("position").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    /** The photo's average color (#rrggbb), shown while it loads. */
    color: text("color").notNull(),
    contentType: text("content_type").notNull(),
    /** When the picture was taken, from its EXIF data, if the browser could read it. */
    takenAt: integer("taken_at", { mode: "timestamp_ms" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    /** The print attempt it shows, or null for the item's own photos. */
    attemptId: text("attempt_id").references(() => attempts.id, { onDelete: "cascade" }),
    /**
     * It arrived without a browser to resize it (an agent, later the printer bridge): the bytes in R2 are
     * the original, stored as both variants, and `color` is a placeholder. The next signed-in browser
     * that sees it resizes it and uploads the real variants, which clears this.
     */
    needsResize: integer("needs_resize", { mode: "boolean" }).notNull().default(false),
    /** When a browser took the job of resizing it, so two people's browsers don't both do it. */
    resizeClaimedAt: integer("resize_claimed_at", { mode: "timestamp_ms" }),
    /** The printer bridge added it: a frame from the printer's camera, which a person's photo outranks as a cover. */
    fromPrinter: integer("from_printer", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [index("photos_item_idx").on(table.itemId, table.position)],
);

/** Named settings of an attempt that worked (docs/decisions/0017). */
export const recipes = sqliteTable("recipes", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  note: text("note").notNull().default(""),
  /** Uppercase filament type of the attempt it came from. */
  material: text("material").notNull(),
  /** The finish of the spool it was printed on, if it had one. */
  finish: text("finish"),
  /** The attempt's chosen settings (shared/recipes.ts recipeSettings); never edited, a newer recipe replaces it. */
  settings: text("settings", { mode: "json" }).$type<AttemptSettings>().notNull().default({}),
  /**
   * The slicing settings its attempt's model was sliced with by Spaghetti (decision 0051), the kind of filament and
   * not the spool; null for a recipe from a slicer's own file, or older than them.
   */
  slicing: text("slicing", { mode: "json" }).$type<SlicingSettings>(),
  /** The attempt and build it came from. Not foreign keys: the recipe outlives them (the link just goes quiet). */
  sourceAttemptId: text("source_attempt_id"),
  sourceItemId: text("source_item_id"),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
});

/**
 * A model we print our own way (decision 0043). The ids that point at an idea, a photo or a recipe are not foreign
 * keys: a twist outlives them and the link just goes quiet, like a recipe's.
 */
export const twists = sqliteTable("twists", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  note: text("note").notNull().default(""),
  sourceUrl: text("source_url"),
  sourceTitle: text("source_title"),
  designer: text("designer"),
  license: text("license"),
  /** One of the idea's photos, to lead with. */
  sourcePhotoId: text("source_photo_id"),
  fromItemId: text("from_item_id"),
  recipeId: text("recipe_id"),
  /** shared/twists.ts TwistChange[], in the order people wrote them. */
  changes: text("changes", { mode: "json" }).$type<TwistChange[]>().notNull().default(sql`'[]'`),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
});
export type TwistRow = typeof twists.$inferSelect;

/**
 * Public links (decision 0075): one idea, build or twist that anyone with the link can look at, read-only, without
 * signing in. `kind` says which table `targetId` is in ("item" for ideas and builds, "twist"). The token is the
 * link's secret (shared/shares.ts): it is kept so either person can copy the link again, and looked up only by its
 * SHA-256, so the time a lookup takes says nothing about it. Stopping sets `revokedAt`; its Undo clears it again.
 * At most one live link per thing.
 */
export const shares = sqliteTable(
  "shares",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<ShareKind>().notNull(),
    targetId: text("target_id").notNull(),
    token: text("token").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    index("shares_target_idx").on(table.kind, table.targetId),
    uniqueIndex("shares_live_target_idx").on(table.kind, table.targetId).where(sql`${table.revokedAt} is null`),
  ],
);
export type ShareRow = typeof shares.$inferSelect;

/**
 * Failure tags and success notes people added to the built-in ones. The slug
 * is made from the label and is what attempts store.
 */
export const tags = sqliteTable(
  "tags",
  {
    kind: text("kind").$type<TagKind>().notNull(),
    slug: text("slug").notNull(),
    label: text("label").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.slug] })],
);

/**
 * What a link in a note points at: its page's title and site name, kept so a
 * note's link cards cost one fetch per address, not one per look. A page that
 * couldn't be read is remembered too (`failed`), for a day.
 */
export const linkPreviews = sqliteTable("link_previews", {
  url: text("url").primaryKey(),
  title: text("title"),
  site: text("site"),
  failed: integer("failed", { mode: "boolean" }).notNull().default(false),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
});

/**
 * MakerWorld's own print-time prediction for the model an idea links (decision 0105), one row per idea: kept when the
 * Worker reads the model page (a draft, or the backfill that visits ideas a few at a time). `link` is the cleaned
 * address it was read for: a row for another link than the note's now leads is ignored and read again. `minutes` null
 * means nothing was found, and `reason` says why (no_prediction, not_found, no_model, unreachable, challenge,
 * http_<status>), for anyone reading D1. `tries` and `checkedAt` pace the retries.
 */
export const modelTimes = sqliteTable("model_times", {
  itemId: text("item_id")
    .primaryKey()
    .references(() => items.id, { onDelete: "cascade" }),
  link: text("link").notNull(),
  minutes: integer("minutes"),
  /** The profiles differ: the minutes are the shortest ("est. 1 h+"). */
  differs: integer("differs", { mode: "boolean" }).notNull().default(false),
  reason: text("reason"),
  /** How it was read: "api" or "page". */
  via: text("via"),
  tries: integer("tries").notNull().default(1),
  checkedAt: integer("checked_at", { mode: "timestamp_ms" }).notNull(),
});

/**
 * Claude's draft of an idea from a model page (decision 0019). One row per idea, made when the draft is asked
 * for; `status` is "reading" until a worker has finished (`claimedAt` says which worker is on it, so the cron
 * can pick up one that was lost), then "drafted" or "failed". `result` is what Claude wrote and `applied` which
 * of the idea's empty fields it filled, so undo and the "drafted" mark know what to take back.
 */
export const itemDrafts = sqliteTable("item_drafts", {
  itemId: text("item_id")
    .primaryKey()
    .references(() => items.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  site: text("site").$type<ModelSiteId>().notNull(),
  status: text("status").$type<ItemDraft["status"]>().notNull(),
  failure: text("failure").$type<DraftFailure>(),
  /** When a worker took the job (null: nobody yet); a claim older than a few minutes is abandoned. */
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  /** How many times a worker took it, so a page that keeps timing out isn't tried for ever. */
  tries: integer("tries").notNull().default(0),
  /** A title that arrived with a share (the page's own title): not written by a person, so the draft may replace it while it is still there. */
  sharedTitle: text("shared_title"),
  result: text("result", { mode: "json" }).$type<DraftResult>(),
  applied: text("applied", { mode: "json" }).$type<ItemDraft["applied"]>().notNull().default(sql`'[]'`),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  draftedAt: integer("drafted_at", { mode: "timestamp_ms" }),
});

/** One call to Claude, kept for the day's cap (the whole workspace shares it). */
export const draftRuns = sqliteTable("draft_runs", {
  id: text("id").primaryKey(),
  itemId: text("item_id").notNull(),
  at: integer("at", { mode: "timestamp_ms" }).notNull(),
  /** How it ended: "drafted", or why not (see RunDiagnosis in worker/draft/claude.ts). Null while it runs or if the Worker was lost. */
  outcome: text("outcome"),
  /** The rest of the diagnosis as JSON: HTTP status, error type, stop reason, web fetch error codes, the SDK's message. */
  detail: text("detail"),
});

/**
 * Claude naming an idea saved without a title (decision 0070): the job, its answer and the record of the run, one row
 * per idea (an idea is named once). Also what the day's cap counts (rows with `ranAt`).
 */
export const itemTitles = sqliteTable("item_titles", {
  itemId: text("item_id")
    .primaryKey()
    .references(() => items.id, { onDelete: "cascade" }),
  /**
   * naming: waiting or running; titled: Claude's title is in the idea; kept: a person's title was there first (or the
   * idea got a model link); none: Claude found nothing to call it; failed: the call didn't work.
   */
  status: text("status").$type<"naming" | "titled" | "kept" | "none" | "failed">().notNull(),
  /** What Claude called it, once it did. */
  title: text("title"),
  /** When a worker took the job; a claim older than a few minutes is abandoned (the cron picks it up). */
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  tries: integer("tries").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  /** When the call to Claude was made (what the cap counts); null when it never got that far. */
  ranAt: integer("ran_at", { mode: "timestamp_ms" }),
  /** How it ended: "titled", or why not (see worker/title/claude.ts). */
  runOutcome: text("run_outcome"),
  /** The rest of the diagnosis as JSON: model, what it read, stop reason, HTTP status, error type, how long it took. */
  detail: text("detail"),
});

export type ItemTitleRow = typeof itemTitles.$inferSelect;

/**
 * Claude looking at one attempt photo (decision 0023): the job, its answer and the record of the run, in one row per
 * photo (a photo is never read twice). Also what the day's cap counts (rows with `ranAt`).
 */
export const photoReads = sqliteTable(
  "photo_reads",
  {
    photoId: text("photo_id")
      .primaryKey()
      .references(() => photos.id, { onDelete: "cascade" }),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull(),
    /** reading: waiting or running; read: a suggestion; unsure: Claude couldn't tell; failed: the call didn't work; skipped: the attempt had its outcome first. */
    status: text("status").$type<"reading" | "read" | "unsure" | "failed" | "skipped">().notNull(),
    outcome: text("outcome").$type<Outcome>(),
    failureTags: text("failure_tags", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    successNotes: text("success_notes", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    reason: text("reason"),
    /** When a worker took the job; a claim older than a few minutes is abandoned (the cron picks it up). */
    claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
    tries: integer("tries").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    /** When the call to Claude was made (what the cap counts); null when it never got that far. */
    ranAt: integer("ran_at", { mode: "timestamp_ms" }),
    /** How it ended: "read", or why not (see worker/photo-read/claude.ts). */
    runOutcome: text("run_outcome"),
    /** The rest of the diagnosis as JSON: model, stop reason, HTTP status, error type, the SDK's message, how long it took. */
    detail: text("detail"),
  },
  (table) => [index("photo_reads_attempt_idx").on(table.attemptId, table.createdAt)],
);

export type PhotoReadRow = typeof photoReads.$inferSelect;

/**
 * Claude reading a spool's label photo (decision 0031): the job, what it found when there are several spools, and the
 * record of the run, one row per photo. Also what the label cap counts (rows with `ranAt`). A retry reuses the row.
 */
export const labelReads = sqliteTable(
  "label_reads",
  {
    photoId: text("photo_id").primaryKey(),
    spoolId: text("spool_id")
      .notNull()
      .references(() => spools.id, { onDelete: "cascade" }),
    /** reading: waiting or running; multiple: several labels, waiting for a tap; done: the spool was filled (or the others added); unreadable, failed, cap: nothing was filled; dismissed: the person put it away. */
    status: text("status")
      .$type<"reading" | "multiple" | "done" | "unreadable" | "failed" | "cap" | "dismissed">()
      .notNull(),
    /** The fields the person hadn't set, which the label may replace. */
    placeholders: text("placeholders", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** The spools found, as JSON, when there are several. */
    found: text("found"),
    claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
    tries: integer("tries").notNull().default(0),
    createdBy: text("created_by"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    /** When the call to Claude was made (what the cap counts). */
    ranAt: integer("ran_at", { mode: "timestamp_ms" }),
    /** How it ended: "read", or why not (worker/label-read/claude.ts). */
    runOutcome: text("run_outcome"),
    /** The rest of the diagnosis as JSON: model, stop reason, HTTP status, error type, how long it took. Never the photo. */
    detail: text("detail"),
    /** What Claude found when the photo had one label, as the code cleaned it (JSON): to tell a field it left empty from one a person changed. */
    answer: text("answer"),
  },
  (table) => [index("label_reads_spool_idx").on(table.spoolId)],
);

export type LabelReadRow = typeof labelReads.$inferSelect;

/**
 * The failure coach for one attempt (decision 0027): the job, what Claude suggested for the next try and the record of
 * the run, one row per attempt (an attempt is coached once). Also what the day's cap counts (rows with `ranAt`).
 */
export const coachRuns = sqliteTable("coach_runs", {
  attemptId: text("attempt_id")
    .primaryKey()
    .references(() => attempts.id, { onDelete: "cascade" }),
  itemId: text("item_id").notNull(),
  /** thinking: waiting or running; done: suggestions; nothing: Claude had nothing useful to say; failed: the call didn't work; skipped: the attempt wasn't Partly or Spaghetti by then. */
  status: text("status").$type<"thinking" | "done" | "nothing" | "failed" | "skipped">().notNull(),
  /** `[{ id, title, why, settings, note }]` (shared/coach.ts CoachItem without `dismissed`). */
  suggestions: text("suggestions", { mode: "json" })
    .$type<Array<Omit<CoachItem, "dismissed">>>()
    .notNull()
    .default(sql`'[]'`),
  /** Ids of suggestions someone dismissed. */
  dismissed: text("dismissed", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  tries: integer("tries").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  /** How many times Claude was asked (at most two: once the answer is quiet, once more if it grew after that). */
  runs: integer("runs").notNull().default(0),
  /** What the last run was given (note, tags, photos), to tell whether the answer grew after it. */
  basis: text("basis"),
  /** When the call to Claude was made (what the cap counts). */
  ranAt: integer("ran_at", { mode: "timestamp_ms" }),
  /** "done", or why not: nothing, refusal, api_error, timeout, cap… (worker/coach/claude.ts). */
  runOutcome: text("run_outcome"),
  /** Model, stop reason, HTTP status, error type, how long it took; never the prompt. */
  detail: text("detail"),
});

export type CoachRunRow = typeof coachRuns.$inferSelect;
export type ItemDraftRow = typeof itemDrafts.$inferSelect;

export type Item = typeof items.$inferSelect;
export type RecipeRow = typeof recipes.$inferSelect;
export type Photo = typeof photos.$inferSelect;
export type Attempt = typeof attempts.$inferSelect;
export type Tag = typeof tags.$inferSelect;

/**
 * The spools on the shelf: the filament library. The client picks the id.
 * A spool's photo (usually its label) is stored like other photos, in R2 as
 * `photos/<photoId>/large` and `/thumb`. Deleting is soft, with undo.
 */
export const spools = sqliteTable(
  "spools",
  {
    id: text("id").primaryKey(),
    /** "PLA", "PETG"… as people (or a slicer file) say it. */
    material: text("material").notNull(),
    brand: text("brand"),
    colorName: text("color_name"),
    /** Lowercase #rrggbb. Null for a multi-colour spool: its colours are in `colors`. */
    colorHex: text("color_hex"),
    /** A dual- or tri-colour spool's colours, as JSON: ["#1a1a1a", "#7b2fbe"] (two or three, lowercase #rrggbb). */
    colors: text("colors"),
    /** The product line said before the material: "PolyTerra", "Panchroma". */
    line: text("line"),
    /** "matte", "silk"… (shared/spools.ts), or people's own word. */
    finish: text("finish"),
    /** The level set by hand (or reported by the AMS). Once the spool has gram data, the level follows the grams instead. */
    remaining: text("remaining").$type<Remaining>().notNull().default("full"),
    /** What the spool held when new, in grams. Null: no gram data, the level stays hand-set (decision 0009). */
    netGrams: integer("net_grams"),
    /** What the empty spool weighs, so a weighing on a scale can leave it out. */
    tareGrams: integer("tare_grams"),
    note: text("note").notNull().default(""),
    driedAt: integer("dried_at", { mode: "timestamp_ms" }),
    photoId: text("photo_id"),
    photoWidth: integer("photo_width"),
    photoHeight: integer("photo_height"),
    photoColor: text("photo_color"),
    /** The RFID tray UUID of a Bambu spool, as the AMS reports it, so the printer bridge finds it again. */
    trayUuid: text("tray_uuid"),
    /** What the label says (decision 0031), or what people typed: all optional. */
    diameterMm: real("diameter_mm"),
    nozzleTempMin: integer("nozzle_temp_min"),
    nozzleTempMax: integer("nozzle_temp_max"),
    bedTempMin: integer("bed_temp_min"),
    bedTempMax: integer("bed_temp_max"),
    dryTempC: integer("dry_temp_c"),
    dryHours: integer("dry_hours"),
    productCode: text("product_code"),
    /** The fields a label read filled in and no person has touched since. */
    labelFields: text("label_fields", { mode: "json" }).$type<LabelField[]>().notNull().default(sql`'[]'`),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  },
  (table) => [index("spools_material_idx").on(table.material)],
);

/**
 * A weighing: filament left on a spool at a moment, the baseline the usage after it counts down from.
 * The client picks the id, so a retry is the same weighing. Removing one (the undo) is a delete.
 */
export const spoolWeighings = sqliteTable(
  "spool_weighings",
  {
    id: text("id").primaryKey(),
    spoolId: text("spool_id")
      .notNull()
      .references(() => spools.id, { onDelete: "cascade" }),
    /** Grams of filament left: the scale's figure minus the empty spool. */
    gramsLeft: integer("grams_left").notNull(),
    /** What the scale said, when it was entered that way. */
    onScale: integer("on_scale"),
    weighedAt: integer("weighed_at", { mode: "timestamp_ms" }).notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
  },
  (table) => [index("spool_weighings_spool_idx").on(table.spoolId, table.weighedAt)],
);

/**
 * What is loaded where: AMS slots ("A1" to "D4") and the external spool
 * holder ("Ext"). A spool sits in one slot at most. A deleted spool keeps
 * its row, so undo puts it back where it was; it reads as an empty slot.
 */
export const amsSlots = sqliteTable("ams_slots", {
  slot: text("slot").primaryKey(),
  spoolId: text("spool_id")
    .notNull()
    .unique()
    .references(() => spools.id, { onDelete: "cascade" }),
  updatedBy: text("updated_by")
    .notNull()
    .references(() => users.id),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

/** The printer as it's set up here: one row (id "x2d"), its setup as JSON. */
export const printer = sqliteTable("printer", {
  id: text("id").primaryKey(),
  setup: text("setup", { mode: "json" }).$type<PrinterSetup>().notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

/**
 * What the printer bridge last told the app: one row (id "bridge"). `status` holds the printer's progress and the
 * trays it couldn't match to a spool; `lastSeenAt` moves with every message, so "last heard" is honest.
 */
export const bridge = sqliteTable("bridge", {
  id: text("id").primaryKey(),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
  status: text("status", { mode: "json" }).$type<BridgeStatusData>().notNull(),
  /** The agent whose token sent the last message: what "Disconnect" revokes. */
  agentId: text("agent_id"),
});

/**
 * A short-lived, single-use pairing code for the printer bridge's installer (decision 0033). Only the code's hash is
 * kept. Exchanged once for an agent token; `agentId` is the agent that was made (or reused) for it.
 */
export const bridgePairings = sqliteTable("bridge_pairings", {
  id: text("id").primaryKey(),
  codeHash: text("code_hash").notNull().unique(),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  usedAt: integer("used_at", { mode: "timestamp_ms" }),
  agentId: text("agent_id"),
});

/**
 * The slicer file an attempt was printed from (.3mf or .gcode.3mf): what the
 * browser read from it (`prefill`), its plate's thumbnail, and the file itself
 * in R2 (`files/<id>/file`, `/thumb`) when it was under the size cap. One live per
 * attempt (a soft-deleted one may remain beside it); deleting is soft (undo), and the purge removes the bytes.
 */
export const attemptFiles = sqliteTable(
  "attempt_files",
  {
    id: text("id").primaryKey(),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    size: integer("size").notNull(),
    /** The bytes are in R2; false when the file was over the cap and only what it said is kept. */
    stored: integer("stored", { mode: "boolean" }).notNull(),
    hasThumb: integer("has_thumb", { mode: "boolean" }).notNull(),
    /** Which plate was printed (from 1), of how many. */
    plate: integer("plate").notNull(),
    plateCount: integer("plate_count").notNull(),
    /** "BambuStudio 02.01.00.00" */
    slicer: text("slicer"),
    /** The settings read from the file, so the app can mark the values that came from it. */
    prefill: text("prefill", { mode: "json" }).$type<AttemptSettings>().notNull(),
    /** The object names on that plate, as the file spells them: where a build's parts can come from. */
    objects: text("objects", { mode: "json" }).$type<string[]>().notNull().default([]),
    /** "slicer", or "model": an .stl or plain .3mf Spaghetti slices (the bytes are the original; decision 0046). */
    kind: text("kind").$type<FileKind>().notNull().default("slicer"),
    /** A model's slicing, once it is sliced or failed; the sliced .gcode.3mf is in R2 at `files/<id>/sliced`. */
    slice: text("slice", { mode: "json" }).$type<FileSlice>(),
    /**
     * The slicing settings people chose for a model (decision 0047), what its next slice uses: null until someone
     * changed one (its first slice took the defaults and its file's own). `slice.settings.slicing` says what the
     * slice there was made with, which differs while a change is being sliced.
     */
    slicing: text("slicing", { mode: "json" }).$type<SlicingSettings>(),
    /** The slice this one replaced, for its undo; its .gcode.3mf and picture are `files/<id>/previous` and `previous-thumb`. */
    previousSlice: text("previous_slice", { mode: "json" }).$type<PreviousSlice>(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    /** The agent it came through ("via Claude for Alex"), if any; `createdBy` is then its owner. */
    createdVia: text("created_via"),
    /** When a browser took the job of slicing a model an agent added (so two devices don't both); it lapses (decision 0078). */
    readClaimedAt: integer("read_claimed_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  },
  (table) => [index("attempt_files_attempt_idx").on(table.attemptId)],
);

/**
 * A slicer file (.3mf or .gcode.3mf) kept with an idea or a build, before or beside any attempt. Same fields, R2 keys
 * (`files/<id>/…`) and serving (`/api/files/:id`) as `attempt_files`; several may be live at once. Soft delete is the
 * undo; the purge removes the bytes.
 */
export const itemFiles = sqliteTable(
  "item_files",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    size: integer("size").notNull(),
    stored: integer("stored", { mode: "boolean" }).notNull(),
    hasThumb: integer("has_thumb", { mode: "boolean" }).notNull(),
    plate: integer("plate").notNull(),
    plateCount: integer("plate_count").notNull(),
    slicer: text("slicer"),
    prefill: text("prefill", { mode: "json" }).$type<AttemptSettings>().notNull(),
    objects: text("objects", { mode: "json" }).$type<string[]>().notNull().default([]),
    kind: text("kind").$type<FileKind>().notNull().default("slicer"),
    slice: text("slice", { mode: "json" }).$type<FileSlice>(),
    slicing: text("slicing", { mode: "json" }).$type<SlicingSettings>(),
    previousSlice: text("previous_slice", { mode: "json" }).$type<PreviousSlice>(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    /** The agent it came through ("via Claude for Alex"), if any; `createdBy` is then its owner. */
    createdVia: text("created_via"),
    /** When a browser took the job of slicing a model an agent added (so two devices don't both); it lapses (decision 0078). */
    readClaimedAt: integer("read_claimed_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  },
  (table) => [index("item_files_item_idx").on(table.itemId)],
);

/**
 * A print the printer bridge filed (decision 0076): what the printer called it, and how the app placed it. `matched`:
 * straight into the build that fitted, with the reasons why; `new`: a build of its own, `asking` "which build is
 * this?" while some builds might be it, until someone answers (picks one, moves it, or says it is new). One row per
 * attempt; `itemId` is the build it was placed in, so the reasons are shown only while it is still there.
 */
export const printJobs = sqliteTable("print_jobs", {
  attemptId: text("attempt_id")
    .primaryKey()
    .references(() => attempts.id, { onDelete: "cascade" }),
  /** The job's name as the printer said it ("UOBF-fit-test-ring(2)"). */
  name: text("name"),
  /** "Metadata/plate_1.gcode" and the like; the plate comes from it. */
  gcodeFile: text("gcode_file"),
  plate: integer("plate"),
  /** The printer's own estimate at the start, when the bridge sent it. */
  estimateMinutes: integer("estimate_minutes"),
  /** The Spaghetti file the print's .gcode.3mf says it was sliced from, when the bridge could read the file. */
  fileId: text("file_id"),
  /** The printer's active trays when the print began, with the pantry's spool in each then (bridges that send them). */
  trays: text("trays", { mode: "json" }).$type<Array<{ slot: string; spoolId: string | null }>>(),
  /** What the app's fill put on the attempt (see print-fill.ts), so a move can take it out again and fill afresh. */
  filled: text("filled", { mode: "json" }).$type<AttemptSettings>(),
  /** The bridge sent the settings of the print's own file with it: complete, so the fill adds no other attempt's keys. */
  ownSettings: integer("own_settings", { mode: "boolean" }).notNull().default(false),
  placed: text("placed").$type<"matched" | "new" | "calibration">().notNull(),
  reasons: text("reasons", { mode: "json" }).$type<MatchReason[]>().notNull().default(sql`'[]'`),
  itemId: text("item_id").notNull(),
  /** The build the bridge made for it, when it was matched into another (merged away, and brought back by "a new build"). */
  ownItemId: text("own_item_id"),
  /** The printer's build's title when the print was filed: a title changed since is someone's, and keeps the build. */
  ownTitle: text("own_title"),
  asking: integer("asking", { mode: "boolean" }).notNull().default(false),
  /** The match started an idea as a build: moving the print out makes it an idea again, if nothing else was printed. */
  startedIdea: integer("started_idea", { mode: "boolean" }).notNull().default(false),
  /** That idea's place in Up next before the match started it, given back when it is an idea again. */
  ideaUpNext: integer("idea_up_next"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  /**
   * The question was settled only by someone saying how the print went (decision 0104), and the matcher had a guess
   * for it: the card stops asking, but to the matcher the print is still unplaced (its name says nothing about its
   * build) until someone picks a build, moves it or keeps it as its own.
   */
  answeredUnsure: integer("answered_unsure", { mode: "boolean" }).notNull().default(false),
  /** The question was settled by someone saying how the print went (and nothing since): clearing that outcome undoes it. */
  settledByAnswer: integer("settled_by_answer", { mode: "boolean" }).notNull().default(false),
  /** When someone answered: picked a build, moved it or kept it as a new build. */
  settledAt: integer("settled_at", { mode: "timestamp_ms" }),
  settledBy: text("settled_by"),
});

export type PrintJobRow = typeof printJobs.$inferSelect;

/**
 * Claude's second opinion on which build a print belongs to (decision 0080), asked once per print the matcher couldn't
 * place: what it was shown, what it picked and why, and how the run went. Its pick is only ever the first "Is this…?";
 * a person's Yes places the print. Also what the day's cap counts (rows with `ranAt`).
 */
export const printMatchRuns = sqliteTable(
  "print_match_runs",
  {
    attemptId: text("attempt_id")
      .primaryKey()
      .references(() => attempts.id, { onDelete: "cascade" }),
    /** asking: running; picked: Claude named a build; none: it named none; failed: the call didn't work; cap: none left today. */
    status: text("status").$type<"asking" | "picked" | "none" | "failed" | "cap">().notNull(),
    /** The builds and ideas it was shown, in the order it saw them (their ids). */
    candidateIds: text("candidate_ids", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** The one it picked. */
    itemId: text("item_id"),
    /** Its few words of why. */
    reason: text("reason"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    /** When the call to Claude was made (what the cap counts); null when it never got that far. */
    ranAt: integer("ran_at", { mode: "timestamp_ms" }),
    /** How it ended: "picked", or why not (see worker/print-match/claude.ts). */
    runOutcome: text("run_outcome"),
    /** The rest of the diagnosis as JSON: model, stop reason, HTTP status, error type, how long it took. */
    detail: text("detail"),
  },
  (table) => [index("print_match_runs_ran_idx").on(table.ranAt)],
);

export type PrintMatchRunRow = typeof printMatchRuns.$inferSelect;

/**
 * An attempt moved from one build to another (decision 0076): who moved it, from where (the build's name then, which
 * may be gone), and what the undo needs (the photos' places, the parts it counted, whether the build it left went
 * with it, whether it was still asking which build it was). The newest row of an attempt is the line its card shows.
 */
export const attemptMoves = sqliteTable(
  "attempt_moves",
  {
    id: text("id").primaryKey(),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    fromItemId: text("from_item_id").notNull(),
    toItemId: text("to_item_id").notNull(),
    fromTitle: text("from_title"),
    /** The build it left had nothing else, was the printer's, and went with it (merged into the other). */
    fromRemoved: integer("from_removed", { mode: "boolean" }).notNull().default(false),
    /** The build it went to was an idea and became a build by it. */
    toStarted: integer("to_started", { mode: "boolean" }).notNull().default(false),
    /** The build it went to was made (or brought back) for it: a new build, which goes again with the undo. */
    toMade: integer("to_made", { mode: "boolean" }).notNull().default(false),
    photos: text("photos", { mode: "json" }).$type<Array<{ id: string; position: number }>>().notNull().default([]),
    parts: text("parts", { mode: "json" }).$type<AttemptPart[]>().notNull().default([]),
    /** The print's question before the move, for the undo: null for an attempt the printer didn't file. */
    wasAsking: integer("was_asking", { mode: "boolean" }),
    movedBy: text("moved_by")
      .notNull()
      .references(() => users.id),
    movedVia: text("moved_via"),
    movedAt: integer("moved_at", { mode: "timestamp_ms" }).notNull(),
    /** The idea's place in Up next before the move started it, given back by the undo. */
    toUpNext: integer("to_up_next"),
    /**
     * The move of the print that was answered, when this one went along with it (decision 0107): the printer's build
     * held an identical reprint, which goes where the print goes. That move's undo brings back exactly these rows.
     */
    withMoveId: text("with_move_id"),
  },
  (table) => [index("attempt_moves_attempt_idx").on(table.attemptId, table.movedAt)],
);

export type AttemptMoveRow = typeof attemptMoves.$inferSelect;

/**
 * A file someone took away to print (decision 0076): a download from a build or idea, or Bambu Studio fetching it
 * through "Open in Bambu Studio". What the matcher reads as "downloaded 3 min before the print began"; kept a month.
 */
export const fileDownloads = sqliteTable(
  "file_downloads",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id").notNull(),
    itemId: text("item_id").notNull(),
    how: text("how").$type<SendHow>().notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    at: integer("at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("file_downloads_item_at_idx").on(table.itemId, table.at)],
);

/**
 * The model a twist keeps (decision 0053): what "Adapt an STL" made, or any .stl or plain .3mf, `kind` "model" and
 * sliced in the browser like an idea's. Same fields, R2 keys (`files/<id>/…`) and serving (`/api/files/:id`) as
 * `item_files`; a twist keeps one live model at a time. Soft delete is the undo; the purge removes the bytes.
 */
export const twistFiles = sqliteTable(
  "twist_files",
  {
    id: text("id").primaryKey(),
    twistId: text("twist_id")
      .notNull()
      .references(() => twists.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    size: integer("size").notNull(),
    stored: integer("stored", { mode: "boolean" }).notNull(),
    hasThumb: integer("has_thumb", { mode: "boolean" }).notNull(),
    plate: integer("plate").notNull(),
    plateCount: integer("plate_count").notNull(),
    slicer: text("slicer"),
    prefill: text("prefill", { mode: "json" }).$type<AttemptSettings>().notNull(),
    objects: text("objects", { mode: "json" }).$type<string[]>().notNull().default([]),
    kind: text("kind").$type<FileKind>().notNull().default("slicer"),
    slice: text("slice", { mode: "json" }).$type<FileSlice>(),
    slicing: text("slicing", { mode: "json" }).$type<SlicingSettings>(),
    previousSlice: text("previous_slice", { mode: "json" }).$type<PreviousSlice>(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    /** The agent it came through ("via Claude for Alex"), if any; `createdBy` is then its owner. */
    createdVia: text("created_via"),
    /** When a browser took the job of slicing a model an agent added (so two devices don't both); it lapses (decision 0078). */
    readClaimedAt: integer("read_claimed_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  },
  (table) => [index("twist_files_twist_idx").on(table.twistId)],
);

export type TwistFileRow = typeof twistFiles.$inferSelect;
export type ItemFileRow = typeof itemFiles.$inferSelect;
export type Spool = typeof spools.$inferSelect;
export type AmsSlot = typeof amsSlots.$inferSelect;
export type Part = typeof parts.$inferSelect;
export type AttemptFileRow = typeof attemptFiles.$inferSelect;

/**
 * The change feed: one row for every write anyone made (`GET /api/changes`),
 * written in the same D1 batch as the write itself, so it never misses a
 * change or invents one. `seq` is the cursor. Rows are old news after
 * CHANGES_KEEP_MS and are pruned by the daily cron.
 */
export const changes = sqliteTable(
  "changes",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    /** What kind of thing changed: see CHANGE_ENTITIES in shared/changes.ts. */
    entity: text("entity").$type<ChangeEntity>().notNull(),
    /** The thing's id ("A1" for a slot, "failure:warping" for a tag). */
    entityId: text("entity_id").notNull(),
    /** The idea or build it belongs to (an item's own id for an item); null for the pantry and the printer. */
    itemId: text("item_id"),
    action: text("action").$type<ChangeAction>().notNull(),
    /** Who did it: "person" with their user id; "agent" later, with the agent's name. */
    actorKind: text("actor_kind").$type<ChangeActorKind>().notNull(),
    actorId: text("actor_id").notNull(),
    at: integer("at", { mode: "timestamp_ms" }).notNull(),
    /** Which fields a spool edit touched, as a JSON list of names (never values); null where not recorded. */
    fields: text("fields"),
  },
  (table) => [index("changes_at_idx").on(table.at)],
);

/**
 * A named identity that acts for one of the two people: "Claude for Alex",
 * "Printer bridge". It reaches the API with a bearer token (`agent_tokens`);
 * what it writes is recorded as the owner's (so avatars and "captured by" work
 * as they do) with `created_via` / `finished_via` naming the agent, and in the
 * change feed with the actor `{ kind: "agent", id }`.
 */
export const agents = sqliteTable(
  "agents",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    /** Set for an agent that is an app connected by OAuth ("Claude"): its tokens are short-lived and renewed. */
    oauthClientId: text("oauth_client_id"),
    /**
     * The printer bridge's agent: what it records is the printer's, not its owner's (decision 0076). Set when a
     * bridge pairs or first reports as it, and kept after it disconnects, so its old prints stay the printer's.
     */
    printer: integer("printer", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [index("agents_owner_idx").on(table.ownerId)],
);

/**
 * An agent's tokens (`Authorization: Bearer spg_…`). Only the SHA-256 hash is
 * stored, plus the first characters (`prefix`) so a person can tell tokens apart.
 * Revoking sets `revokedAt` and takes effect on the next request.
 */
export const agentTokens = sqliteTable(
  "agent_tokens",
  {
    id: text("id").primaryKey(),
    agentId: text("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    hash: text("hash").notNull().unique(),
    prefix: text("prefix").notNull(),
    scopes: text("scopes", { mode: "json" }).$type<AgentScope[]>().notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    /** Updated at most every few minutes, not on every request. */
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
    /** Access tokens made by the OAuth flow last an hour; null (typed-in tokens) never expire. */
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  },
  (table) => [index("agent_tokens_agent_idx").on(table.agentId)],
);

/**
 * A one-time upload link an agent asked for (MCP `upload_link`, decision 0097): the URL's token is kept only by its
 * SHA-256. It is for one file, of one kind, to one target, from the agent token that minted it, and lapses in
 * minutes. `usedAt` is set by one atomic update, so two requests at once can't both take it.
 */
export const uploadLinks = sqliteTable(
  "upload_links",
  {
    id: text("id").primaryKey(),
    hash: text("hash").notNull().unique(),
    agentId: text("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    /**
     * The agent token that asked, kept as plain text: a connected app's access token lasts an hour and is deleted by
     * the daily tidy, and its link must outlive that for its own 15 minutes.
     */
    tokenId: text("token_id").notNull(),
    /** "model" (an .stl or .3mf) or "photo". */
    kind: text("kind").notNull(),
    /** The idea or build (a model or photo), or null for an attempt's or twist's model alone. */
    itemId: text("item_id"),
    attemptId: text("attempt_id"),
    twistId: text("twist_id"),
    /** The name the file will have (a model's; a photo's is only for show). */
    name: text("name").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    /** When a request took the link; with `doneAt` empty it is in flight (or was cut off: stale after two minutes). */
    usedAt: integer("used_at", { mode: "timestamp_ms" }),
    /** Set when the link is spent for good: the file was kept, or an error came after it may have been written. */
    doneAt: integer("done_at", { mode: "timestamp_ms" }),
    /** Uploads that arrived but were no good (garbled, wrong type): a few are let through again, then the link is spent. */
    tries: integer("tries").notNull().default(0),
  },
  (table) => [index("upload_links_expires_idx").on(table.expiresAt)],
);

/**
 * An app registered through OAuth dynamic client registration (RFC 7591), such as Claude's connector. Public,
 * unauthenticated registration, so the table is capped and tidied (oauth/clients.ts). `secretHash` only for a
 * client that asked for a client secret.
 */
export const oauthClients = sqliteTable("oauth_clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  redirectUris: text("redirect_uris", { mode: "json" }).$type<string[]>().notNull(),
  secretHash: text("secret_hash"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

/** An authorization code, kept by its SHA-256, good for one exchange within minutes. Bound to the PKCE challenge. */
export const oauthCodes = sqliteTable("oauth_codes", {
  hash: text("hash").primaryKey(),
  clientId: text("client_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  scopes: text("scopes", { mode: "json" }).$type<AgentScope[]>().notNull(),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

/** A connected app's refresh token (SHA-256 only). Used once: each refresh makes the next one. */
export const oauthRefreshTokens = sqliteTable(
  "oauth_refresh_tokens",
  {
    hash: text("hash").primaryKey(),
    agentId: text("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    scopes: text("scopes", { mode: "json" }).$type<AgentScope[]>().notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("oauth_refresh_agent_idx").on(table.agentId)],
);

export type OauthClient = typeof oauthClients.$inferSelect;
export type Agent = typeof agents.$inferSelect;
export type AgentToken = typeof agentTokens.$inferSelect;

/**
 * A device that gets web push: one browser's push subscription for one person. `endpoint` is the push service's
 * address for it (unique; a 404 or 410 from it removes the row). `timeZone` is the device's, for quiet hours.
 * `alsoOthers`: also tell this person about the other person's prints.
 */
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    timeZone: text("time_zone").notNull(),
    alsoOthers: integer("also_others", { mode: "boolean" }).notNull().default(false),
    /** Also tell this device when printer upkeep is due (at most one nudge a day, shared/upkeep.ts). */
    upkeepNudges: integer("upkeep_nudges", { mode: "boolean" }).notNull().default(false),
    /** Also send "Your week" on Sunday evening (decision 0030): on unless switched off. */
    weekNudges: integer("week_nudges", { mode: "boolean" }).notNull().default(true),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("push_subscriptions_user_idx").on(table.userId)],
);

/**
 * The week's one paragraph by Claude, written once per week and kept (decision 0030). `monday` is the week's Monday
 * as YYYY-MM-DD in the workspace's time zone.
 */
export const weeks = sqliteTable("weeks", {
  monday: text("monday").primaryKey(),
  /** thinking: claimed, being written; done: `text` is the paragraph; nothing: Claude had nothing to add; failed: the call didn't work. */
  status: text("status").$type<"thinking" | "done" | "nothing" | "failed">().notNull(),
  text: text("text"),
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  tries: integer("tries").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  /** When the call to Claude was made (what the cap counts). */
  ranAt: integer("ran_at", { mode: "timestamp_ms" }),
  /** "done", or why not: nothing, refusal, api_error, timeout, cap… */
  runOutcome: text("run_outcome"),
  /** Model, stop reason, HTTP status, error type, how long it took; never the prompt. */
  detail: text("detail"),
});

export type WeekRow = typeof weeks.$inferSelect;

/** "Your week" went to this person for this week: the once-a-week guard, claimed before sending. */
export const weekPushes = sqliteTable(
  "week_pushes",
  {
    monday: text("monday").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sentAt: integer("sent_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.monday, table.userId] })],
);

/** A "how did it go?" nudge that went out (or was claimed) for an attempt and a person: at most one each, ever. */
export const pushNudges = sqliteTable(
  "push_nudges",
  {
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"off_the_bed" | "overdue">().notNull(),
    sentAt: integer("sent_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.attemptId, table.userId] })],
);

/** The one reminder for an unanswered print that went out (or was claimed) for a person: never a second (decision 0079). */
export const pushReminders = sqliteTable(
  "push_reminders",
  {
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sentAt: integer("sent_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.attemptId, table.userId] })],
);

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

/**
 * A printer upkeep task ("Clean the build plate") with its interval in print hours and/or days, whichever
 * comes first. The starting list is seeded on first read (shared/upkeep.ts). `nudgedAt` is when its "due" nudge
 * went out (cleared by Done), so it is nudged once. Deleting is soft, with undo.
 */
export const upkeepTasks = sqliteTable("upkeep_tasks", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  note: text("note").notNull().default(""),
  intervalHours: integer("interval_hours"),
  intervalDays: integer("interval_days"),
  position: integer("position").notNull(),
  nudgedAt: integer("nudged_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
});

/** One "Done" on a task: who, when, the printer's hours at that moment, an optional note and photo (in R2 like any photo). */
export const upkeepLogs = sqliteTable(
  "upkeep_logs",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => upkeepTasks.id, { onDelete: "cascade" }),
    doneBy: text("done_by")
      .notNull()
      .references(() => users.id),
    doneVia: text("done_via"),
    doneAt: integer("done_at", { mode: "timestamp_ms" }).notNull(),
    printerHours: real("printer_hours").notNull(),
    note: text("note").notNull().default(""),
    photoId: text("photo_id"),
    photoWidth: integer("photo_width"),
    photoHeight: integer("photo_height"),
    photoColor: text("photo_color"),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  },
  (table) => [index("upkeep_logs_task_idx").on(table.taskId, table.doneAt)],
);

/** What Claude wrote for a draft: the text, the findings, and the pictures it pointed at. */
export interface DraftResult {
  title: string | null;
  note: string | null;
  findings: DraftFindings;
  /** The photos it stored on the idea, so undo can take them off again. */
  photoIds: string[];
  /** The picture addresses the page named, so "Get the pictures" can try again without reading the page. */
  imageUrls?: string[];
}

/**
 * A comment in the short thread under an idea or build. The client picks the id (so sending is idempotent and
 * optimistic), `authorId` is the person it counts as (an agent's comment is its owner's, with `via` naming the
 * agent), `editedAt` is set once the body changed. Deleting is soft with an undo; the daily purge removes it
 * after 30 days (decision 0006). `notifiedAt` is when a push for it was claimed (null: not yet), so a burst of
 * comments is told in one push.
 */
export const comments = sqliteTable(
  "comments",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    via: text("via"),
    body: text("body").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    editedAt: integer("edited_at", { mode: "timestamp_ms" }),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    notifiedAt: integer("notified_at", { mode: "timestamp_ms" }),
  },
  (table) => [index("comments_item_idx").on(table.itemId, table.createdAt)],
);

/**
 * How far one person has read one thread: the comments of the other person created after `readAt` are unread
 * for them. Per person, never shared (decision 0024).
 */
export const commentReads = sqliteTable(
  "comment_reads",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    readAt: integer("read_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.itemId] })],
);

export type CommentRow = typeof comments.$inferSelect;

/**
 * Each person's wishlist: the ideas they would print first, ranked (`position`, 1 is the top).
 * Only ideas count: an entry whose item is deleted or became a build is hidden, not removed,
 * so restoring the idea or undoing "start building" brings it back in its place.
 */
export const wishlistEntries = sqliteTable(
  "wishlist_entries",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    addedAt: integer("added_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.itemId] })],
);

/**
 * A webhook: the change feed POSTed to `url`, signed with a secret (decision 0025). The secret is stored
 * encrypted (`secretEnc`: AES-GCM under a key derived from a Worker secret), because the HMAC key has to
 * be recoverable to sign; a copy of the database alone can't sign anything. `cursor` is the last change
 * (`changes.seq`) already turned into a delivery.
 */
export const webhooks = sqliteTable(
  "webhooks",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    kinds: text("kinds", { mode: "json" }).$type<WebhookKind[]>().notNull(),
    agentId: text("agent_id").references(() => agents.id, { onDelete: "set null" }),
    secretEnc: text("secret_enc").notNull(),
    secretPrefix: text("secret_prefix").notNull(),
    state: text("state").$type<WebhookState>().notNull().default("active"),
    lastError: text("last_error"),
    lastErrorAt: integer("last_error_at", { mode: "timestamp_ms" }),
    lastDeliveredAt: integer("last_delivered_at", { mode: "timestamp_ms" }),
    cursor: integer("cursor").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  },
  (table) => [index("webhooks_owner_idx").on(table.ownerId)],
);

/**
 * One change (or a test event) on its way to one webhook. `payload` is the JSON that is sent, kept so a retry
 * sends the same bytes (the change feed only holds ids, nothing personal). `nextAt` is when it is due while
 * pending; a lease on it keeps two runs from sending it twice.
 */
export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    id: text("id").primaryKey(),
    webhookId: text("webhook_id")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    /** The change's `seq`; null for a test event. */
    seq: integer("seq"),
    payload: text("payload").notNull(),
    status: text("status").$type<DeliveryStatus>().notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    httpStatus: integer("http_status"),
    error: text("error"),
    nextAt: integer("next_at", { mode: "timestamp_ms" }),
    lastAttemptAt: integer("last_attempt_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    /** Retrying stops at this time (a day after `createdAt`; a manual retry starts a new window). */
    giveUpAt: integer("give_up_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("webhook_deliveries_due_idx").on(table.status, table.nextAt),
    index("webhook_deliveries_webhook_idx").on(table.webhookId, table.createdAt),
    // A change becomes a delivery once per webhook, however often the fan-out runs.
    uniqueIndex("webhook_deliveries_seq_idx").on(table.webhookId, table.seq),
  ],
);

export type Webhook = typeof webhooks.$inferSelect;
export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;

/**
 * Reactions to an idea or build (`commentId` null) or to one of its comments: one row per person, thing and emoji
 * (`kind` is the emoji itself, validated by `isEmoji` in `shared/reactions.ts`). `targetId` is the item's or the comment's id, so the key is the
 * same for both; they go with the item or the comment when it is purged. Taking one back deletes the row.
 */
export const reactions = sqliteTable(
  "reactions",
  {
    targetId: text("target_id").notNull(),
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    commentId: text("comment_id").references(() => comments.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.targetId, table.userId, table.kind] }),
    index("reactions_item_idx").on(table.itemId),
  ],
);

export type ReactionRow = typeof reactions.$inferSelect;

/**
 * The shopping list: things to buy for the printer (filament, glue, a spare nozzle). People sort what's still to
 * buy (`position`, smallest first); ticking one off sets `boughtAt`/`boughtBy` and untick clears them. `link` is
 * the shop's page, `priceLink` a price comparison page (Prisjakt). The client picks the id. Deleting is soft, with
 * undo; the daily purge removes rows deleted a month ago.
 */
export const shoppingItems = sqliteTable("shopping_items", {
  id: text("id").primaryKey(),
  /** May be empty when there is a link: the app shows the page's title instead. */
  name: text("name").notNull().default(""),
  link: text("link"),
  priceLink: text("price_link"),
  /** Where the picture came from ("prisjakt" or "shop"); the bytes are in R2 at `shoppingPictureKey`. Null: none. */
  pictureSource: text("picture_source").$type<"prisjakt" | "shop">(),
  /** When the picture was stored (its version in the address). */
  pictureAt: integer("picture_at", { mode: "timestamp_ms" }),
  /** The shop link whose picture was last tried, so a page without one isn't asked again and again. */
  pictureTried: text("picture_tried"),
  /** The cheapest offers found on the Prisjakt page (decision 0041). */
  prices: text("prices", { mode: "json" }).$type<ShoppingPrices>(),
  /** A Prisjakt page a search found, waiting for a person to confirm it (never used before). */
  suggestion: text("suggestion", { mode: "json" }).$type<PriceSuggestion>(),
  /** When a search for it started, and when it ended; started without ended and recent means it's on its way. */
  suggestionClaimedAt: integer("suggestion_claimed_at", { mode: "timestamp_ms" }),
  suggestionDoneAt: integer("suggestion_done_at", { mode: "timestamp_ms" }),
  /** The name the search was made for: a thing is searched for once per name unless asked again. */
  suggestionTried: text("suggestion_tried"),
  /** Pages people said "not this one" to, so they aren't suggested again. */
  suggestionRejected: text("suggestion_rejected", { mode: "json" }).$type<string[]>(),
  /** The last try at reading the Prisjakt page, successful or not. */
  pricesTriedAt: integer("prices_tried_at", { mode: "timestamp_ms" }),
  position: integer("position").notNull(),
  boughtAt: integer("bought_at", { mode: "timestamp_ms" }),
  boughtBy: text("bought_by").references(() => users.id),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  /** The agent that added it, if one did. */
  createdVia: text("created_via"),
  /** The spool this bought thing became in the pantry ("Add to pantry" on its row), so the row says so for both people. */
  spoolId: text("spool_id").references(() => spools.id, { onDelete: "set null" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
});

/** Claude looking for a Prisjakt page in search results (decision 0041): the record of the run, and what the day's cap counts. */
export const shoppingSearches = sqliteTable("shopping_searches", {
  id: text("id").primaryKey(),
  itemId: text("item_id").notNull(),
  at: integer("at", { mode: "timestamp_ms" }).notNull(),
  /** "found", "none", or why not (refusal, api_error, timeout, bad_shape, rejected_url…). Null while it runs. */
  outcome: text("outcome"),
  /** The rest of the diagnosis as JSON; never the answer's text. */
  detail: text("detail"),
});

export type ShoppingItemRow = typeof shoppingItems.$inferSelect;

/**
 * The idea scout's week (decision 0040): one row a week, claimed before Claude is asked, so a week costs one run
 * (a claim that went quiet is taken over once more). `monday` is the week's Monday in the workspace's time zone.
 */
export const scoutRounds = sqliteTable("scout_rounds", {
  monday: text("monday").primaryKey(),
  /** thinking: claimed, being scouted; done: picks were found; nothing: Claude (or the links) gave nothing worth showing; failed: the call didn't work. */
  status: text("status").$type<"thinking" | "done" | "nothing" | "failed">().notNull(),
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  tries: integer("tries").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  /** When the call to Claude was made. */
  ranAt: integer("ran_at", { mode: "timestamp_ms" }),
  /** "done", or why not: nothing, refusal, api_error, timeout, all_dead… */
  runOutcome: text("run_outcome"),
  /** Model, stop reason, HTTP status, how many links were dropped and why; never the prompt. */
  detail: text("detail"),
});

export type ScoutRoundRow = typeof scoutRounds.$inferSelect;

/**
 * One model the scout suggested. `key` (site and model number) is unique over all weeks, so a model that was kept or
 * dismissed is never suggested again. The picture lives in R2 at `scout/<id>`.
 */
export const scoutPicks = sqliteTable(
  "scout_picks",
  {
    id: text("id").primaryKey(),
    monday: text("monday").notNull(),
    position: integer("position").notNull(),
    key: text("key").notNull().unique(),
    url: text("url").notNull(),
    site: text("site").$type<"makerworld" | "thingiverse">().notNull(),
    title: text("title").notNull(),
    why: text("why").notNull(),
    pictureType: text("picture_type").$type<"image/jpeg" | "image/webp">(),
    pictureWidth: integer("picture_width"),
    pictureHeight: integer("picture_height"),
    status: text("status").$type<"suggested" | "kept" | "dismissed">().notNull().default("suggested"),
    /** The idea a kept pick became. */
    itemId: text("item_id"),
    decidedBy: text("decided_by"),
    decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("scout_picks_monday_idx").on(table.monday, table.position)],
);

export type ScoutPickRow = typeof scoutPicks.$inferSelect;

/**
 * The answers to writes sent with an `Idempotency-Key` header, so that the same request sent again (its first answer
 * was lost on the way back: a closed page, Wi-Fi that dropped) gets the same answer instead of being done twice or
 * undoing what landed since. Keyed by who sent it and the key; kept two days (worker/idempotency.ts).
 */
export const idempotentRequests = sqliteTable(
  "idempotent_requests",
  {
    /** `<actor kind>:<actor id>:<key>`: a key is only ever its sender's. */
    id: text("id").primaryKey(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    /** SHA-256 of the JSON body, or null for another kind of body (an upload), which isn't compared. */
    bodyHash: text("body_hash"),
    status: integer("status").notNull(),
    /** The JSON answer as sent, or null for an empty one. */
    body: text("body"),
    at: integer("at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idempotent_requests_at_idx").on(table.at)],
);

/**
 * An idea that "Tidy up later" moved into a build (decision 0084): where it went, so a create retry, photos, files and
 * prints still on their way from the phone that made it follow it there, and `followed` (what came after the move,
 * `{ kind: "photo" | "file", id }`) so the undo takes those back with the idea. The undo, or restoring the idea, ends it.
 */
export const ideaMoves = sqliteTable(
  "idea_moves",
  {
    id: text("id").primaryKey(),
    ideaId: text("idea_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    targetId: text("target_id").notNull(),
    movedAt: integer("moved_at", { mode: "timestamp_ms" }).notNull(),
    followed: text("followed", { mode: "json" })
      .$type<Array<{ kind: "photo" | "file"; id: string }>>()
      .notNull()
      .default([]),
    /** The photos the move itself carried (a phone that hadn't heard of one still gets it back with the undo). */
    carried: text("carried", { mode: "json" }).$type<string[]>().notNull().default([]),
    /** The words typed on the idea after the move that went into the build's note (once), and the text added. */
    typed: text("typed", { mode: "json" }).$type<{ title: string | null; note: string | null } | null>(),
    added: text("added"),
    /** The idea's note as the move took it (the row's own note is cleared): what its undo gives back. */
    tookNote: text("took_note").notNull().default(""),
    /** The tags (keys) the move gave the build, which it lacked (decision 0100): what its undo takes off again. */
    tookTags: text("took_tags", { mode: "json" }).$type<string[]>().notNull().default([]),
  },
  (table) => [index("idea_moves_idea_idx").on(table.ideaId)],
);

/**
 * The year's story (src/shared/wrapped): one document a year, made once by hand from the notebook. The row is the
 * switch: without it nobody sees a story.
 */
export const wrapped = sqliteTable("wrapped", {
  year: integer("year").primaryKey(),
  data: text("data", { mode: "json" }).$type<WrappedDocument>().notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});
