import type { AttemptSettings, Outcome, SettingChange, TagKind } from "./attempts.ts";
import type { BridgeStatus } from "./bridge.ts";
import type { Coach } from "./coach.ts";
import type { ItemDraft } from "./draft.ts";
import type { Insights } from "./insights.ts";
import type { JournalKind, JournalSummary } from "./journal.ts";
import type { LabelField, LabelRead } from "./label-read.ts";
import type { AttemptPart, Part } from "./parts.ts";
import type { PersonColor } from "./people.ts";
import type { PhotoRead } from "./photo-read.ts";
import type { MatchReason } from "./print-match.ts";
import type { PriceSuggestion, ShoppingPrices, SuggestState } from "./prisjakt.ts";
import type { Reaction } from "./reactions.ts";
import type { SlicingDefaults, SlicingSettings } from "./slicing/settings.ts";
import type { FileKind, FileSlice, PreviousSlice } from "./slicing/types.ts";
import type { PrinterSetup, Remaining } from "./spools.ts";
import type { TwistChange, TwistSourceFields } from "./twists.ts";

/** A person as the client sees them: never includes credentials. */
export interface Person {
  id: string;
  username: string;
  name: string;
  color: PersonColor;
  /** Their profile picture (square WebP or JPEG), versioned so a new one has a new address; null shows initials. */
  photoUrl: string | null;
}

/** A profile picture is uploaded at most this big: the browser sends 256 px, a few KB. */
export const MAX_PROFILE_PHOTO_BYTES = 512 * 1024;

export interface SessionResponse {
  user: Person;
}

/** Changing your own password: the new one must be at least this long (no other rules). */
export const MIN_PASSWORD_LENGTH = 10;

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface ChangePasswordResponse {
  /** How many other devices were signed out. */
  signedOut: number;
}

export interface PeopleResponse {
  people: Person[];
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}

export type { AttemptPart, Part } from "./parts.ts";

export type ItemStage = "idea" | "building" | "done" | "shelved";

/** A photo of an item. Its pixels are at /api/photos/<id>/large and /thumb. */
export interface Photo {
  id: string;
  itemId: string;
  position: number;
  width: number;
  height: number;
  /** Average color (#rrggbb), the placeholder while it loads. */
  color: string;
  /** Epoch ms from the photo's EXIF data, when there was any. */
  takenAt: number | null;
  /** The print attempt it shows, or null for the item's own photos. */
  attemptId: string | null;
  /**
   * Arrived without a browser to resize it: stored at full size with a placeholder color until a signed-in
   * browser resizes it and uploads the real variants (`lib/photo-resize.ts`).
   */
  needsResize: boolean;
  /** The printer's own camera frame, not a picture a person took. */
  fromPrinter?: boolean;
  createdBy: string;
  createdAt: number;
}

/**
 * One go at printing a build. Printing while `outcome` is null; finished with
 * an outcome, now or later.
 */
export interface Attempt {
  id: string;
  itemId: string;
  outcome: Outcome | null;
  /** When it was printed (or started printing), epoch ms. */
  printedAt: number;
  /** When an outcome was given. */
  finishedAt: number | null;
  /**
   * When the print stopped on the printer, told by the printer bridge. With no `outcome` yet it is a print that
   * is off the bed and waiting for someone to say how it went.
   */
  endedAt: number | null;
  /** A failure tag the printer suggests (a failed or cancelled print, spaghetti seen). A suggestion, not a verdict. */
  suggestedFailureTag: string | null;
  /**
   * What Claude made of the attempt's photo (decision 0023): "Looking at the photo…" while it reads, then a
   * suggested outcome with tags and a reason. Never an outcome of its own; null when there is nothing to show.
   */
  photoRead: PhotoRead | null;
  /**
   * What Claude suggests trying next, after a Partly or Spaghetti answer (decision 0027): "thinking" while it works,
   * then two or three short suggestions. Only suggestions: nothing in the attempt is set by them. Null when there is
   * nothing to show (it worked, nothing useful to say, no key).
   */
  coach: Coach | null;
  /** The one-line note. */
  note: string;
  /** Slugs of failure tags (built in or people's own). */
  failureTags: string[];
  /** Slugs of success notes. */
  successNotes: string[];
  settings: AttemptSettings;
  /** What it printed of the build's parts, with good pieces counted; empty for a build without parts. */
  parts: AttemptPart[];
  /** What changed since the attempt before it; empty for the first. */
  changes: SettingChange[];
  /** The slicer file it was printed from, if one was added. */
  file: AttemptFile | null;
  createdBy: string;
  /** The agent it was logged through ("via Claude for Alex"), if any; `createdBy` is then its owner. */
  createdVia: string | null;
  /** Who gave it its outcome; null while printing, and for attempts finished before this was kept. */
  finishedBy: string | null;
  /** The agent that finished it, if any. */
  finishedVia: string | null;
  /**
   * The printer bridge recorded it: the printer's print, not the person who paired the bridge (`createdBy`), so no
   * person is named for it until someone says who started it (decision 0076). Absent in a copy saved by an older version.
   */
  fromPrinter?: boolean;
  /** Who started a print from the printer, as a person said afterwards; null until then, and for everything else. */
  startedBy?: string | null;
  createdAt: number;
  updatedAt: number;
  /**
   * How the printer bridge placed it, when the bridge filed it (decision 0076). Absent in a copy saved by an older
   * version.
   */
  print?: AttemptPrint | null;
  /** The last time someone moved it here from another build; absent or null when it never moved. */
  moved?: AttemptMoved | null;
}

/** A print the printer bridge filed, and how the app placed it (decision 0076). */
export interface AttemptPrint {
  /** The job's name as the printer said it ("UOBF-fit-test-ring(2)"). */
  name: string | null;
  /** The plate of the file it printed, when the printer said. */
  plate?: number | null;
  /** "matched": put in a build because it fitted; "new": a build of its own. */
  placed: "matched" | "new";
  /** Why it was put in the build it is in: empty once someone moved it, and for a build of its own. */
  reasons: MatchReason[];
  /** A build of its own that still asks "which build is this?", until someone answers. */
  asking: boolean;
  /** Answered how it went while the matcher had a guess: the build still holds its question (decision 0104, 0107). */
  unsure?: boolean;
  /**
   * The build the printer made for it: its own, or (matched) the one it would have had, which "a new build" brings
   * back rather than making another.
   */
  ownItemId: string;
  /** That build's title when the printer filed the print: renamed since, it is someone's and stays with a move. */
  ownTitle: string | null;
}

/** An attempt moved from another build (decision 0076): "Moved here from UOBF-fit-test-ring(2) by Carl Oscar". */
export interface AttemptMoved {
  fromItemId: string;
  /** The build's name when it left; that build may be gone. */
  fromTitle: string | null;
  by: string;
  via: string | null;
  at: number;
}

/** POST /api/attempts/:id/move: into another build or idea (`targetId`), or into a new build (`newBuild`). */
export interface MoveAttemptRequest {
  targetId?: string;
  newBuild?: { id: string; title?: string | null };
}

/** POST /api/attempts/:id/move and /unmove: the attempt where it is now, and both builds as they are. */
export interface MoveAttemptResponse {
  attempt: Attempt;
  /** The build it left; null when that went with it (a printer's build left empty). */
  from: Item | null;
  to: Item;
}

/** GET /api/attempts/:id/suggestions: the builds and ideas it may belong to, best first, with why. */
export interface PrintSuggestionsResponse {
  suggestions: Array<{ itemId: string; score: number; reasons: MatchReason[] }>;
}

/** PUT /api/attempts/:id/print: answer the printer's "which build is this?" with "a new one" (or take it back). */
export interface UpdatePrintRequest {
  asking: boolean;
}

/** What the printer bridge says about a print it files with its attempt (decision 0076; bridges from 0.2). */
export interface PrintFactsRequest {
  name?: string | null;
  gcodeFile?: string | null;
  plate?: number | null;
  estimateMinutes?: number | null;
  /** The Spaghetti file the print's .gcode.3mf says it was sliced from, when the bridge read the file. */
  fileId?: string | null;
  /** The printer's active trays when the print began ("A2", "Ext"); the app puts the pantry's spool in each on the attempt. */
  trays?: string[] | null;
}

/**
 * A slicer file (.3mf or .gcode.3mf) on an attempt. Read in the browser; the
 * Worker only keeps the bytes (at /api/files/<id>, when `stored`) and the
 * plate's thumbnail (/api/files/<id>/thumb, when `hasThumb`).
 */
export interface AttemptFile {
  id: string;
  name: string;
  /** Bytes. */
  size: number;
  /** False when it was over MAX_SLICER_FILE_BYTES: only what it said is kept. */
  stored: boolean;
  hasThumb: boolean;
  /** The plate printed, from 1, of `plateCount`. */
  plate: number;
  plateCount: number;
  slicer: string | null;
  /** The settings read from the file: values still equal to these show as "from the file". */
  prefill: AttemptSettings;
  /** The names of the objects on that plate, as the file spells them (for parts). */
  objects: string[];
  /**
   * "slicer" (a slicer's own file) or "model" (an .stl or plain .3mf Spaghetti slices: the file is the original, and
   * the sliced .gcode.3mf is at /api/files/<id>/sliced once `slice.status` is "sliced"). Absent in a copy saved by
   * an older version: a slicer file.
   */
  kind?: FileKind;
  /** A model's slicing: null until it is sliced, or until slicing fails (shared/slicing/types.ts). */
  slice?: FileSlice | null;
  /**
   * The slicing settings people chose for a model (decision 0047), what its next slice uses: null until someone
   * changed one. `slice.settings.slicing` is what the slice there was made with.
   */
  slicing?: SlicingSettings | null;
  /** The slice a re-slice replaced, kept for one undo (POST /api/files/:id/sliced/restore). */
  previous?: PreviousSlice | null;
  /**
   * The agent that added it ("via Claude for Alex"), if any. A model an agent added is sliced by the next browser that
   * opens the app (lib/model-read.ts), which draws its picture and saves the slice.
   */
  createdVia?: string | null;
  createdAt: number;
}

/** PUT/POST /api/items/:id/files/:fileId (and restore): a file kept with an idea or build. */
export interface ItemFileResponse {
  file: AttemptFile;
}

/** The largest slicer file kept (and a model's sliced .gcode.3mf). Above it, only what the file said is saved. */
export const MAX_SLICER_FILE_BYTES = 250 * 1024 * 1024;
/** Plate thumbnails are small PNGs; this is generous. */
export const MAX_FILE_THUMB_BYTES = 4 * 1024 * 1024;
/** The largest model (.stl or plain .3mf) kept to be sliced: the original is the point, so it is refused above it. */
export const MAX_MODEL_FILE_BYTES = 250 * 1024 * 1024;
/**
 * A file up to this size goes in one request (the form that carries its details). A bigger one is sent in parts of
 * UPLOAD_PART_BYTES (POST /api/uploads), because one request body may hold 100 MB at most.
 */
export const ONE_REQUEST_FILE_BYTES = 32 * 1024 * 1024;
/** The size of each part of a big upload: every part but the last is exactly this (R2 needs equal parts, 5 MiB or more). */
export const UPLOAD_PART_BYTES = 32 * 1024 * 1024;

/** POST /api/uploads: starts a big file's upload. */
export interface StartUploadBody {
  /** The file's id (the one its row will have). */
  id: string;
  /** "file" is the original's bytes; "sliced" a model's sliced .gcode.3mf. */
  part: "file" | "sliced";
  kind: FileKind;
  name: string;
  size: number;
}
export interface StartUploadResponse {
  uploadId: string;
  partSize: number;
}
export interface UploadedPart {
  n: number;
  etag: string;
}

/** A file's bytes (a model's original), its plate picture, or a model's sliced .gcode.3mf. */
export function fileUrl(id: string, part: "file" | "thumb" | "original-thumb" | "sliced" = "file"): string {
  return part === "file" ? `/api/files/${id}` : `/api/files/${id}/${part}`;
}

/**
 * A file's plate picture on the server, at an address of its slice (`?v=` its time): a model sliced again, or its
 * re-slice undone, gets a new one, so a device that only hears of it through the change feed shows the new picture.
 */
export function fileThumbUrl(file: { id: string; slice?: { at: number } | null }): string {
  const at = file.slice?.at;
  return `${fileUrl(file.id, "thumb")}${at ? `?v=${at}` : ""}`;
}

/**
 * The plate's picture in a model's own colours (before the colours were matched to filaments), where its slice kept
 * one (`slice.originalPicture`), at an address of its slice like `fileThumbUrl`.
 */
export function fileOriginalThumbUrl(file: { id: string; slice?: { at: number; originalPicture?: boolean } | null }) {
  return file.slice?.originalPicture ? `${fileUrl(file.id, "original-thumb")}?v=${file.slice.at}` : null;
}

/** Where Claude is with naming an untitled idea (`Item.titleJob`). */
export interface TitleJobState {
  status: "naming" | "done";
  /** When the job began (epoch ms): the screens stop showing "Naming…" a while after it. */
  since: number;
}

/** An idea, and the build it grows into: one record that moves through stages. Titles are optional. */
export interface Item {
  id: string;
  stage: ItemStage;
  title: string | null;
  note: string;
  /** The person who captured it. */
  createdBy: string;
  /** The agent it was captured through ("via Claude for Alex"), if any; `createdBy` is then its owner. */
  createdVia: string | null;
  /** A build the printer made for a print (decision 0076): the printer's, not the person who paired the bridge. */
  fromPrinter?: boolean;
  createdAt: number;
  updatedAt: number;
  /** When it became a build. */
  startedAt: number | null;
  /** When it was marked done or shelved. */
  finishedAt: number | null;
  /** The final photo, picked when a build is finished. */
  coverPhotoId: string | null;
  /** Its place in the Up next queue (1 is first), or null. Only ideas are queued; starting a build takes it off. */
  upNext: number | null;
  /** When it was archived (decision 0094), or null: an archived idea is out of the lists and found by search. Absent in a copy saved by an older version. */
  archivedAt?: number | null;
  /** Who archived it. */
  archivedBy?: string | null;
  /** Who it is for ("Mila"), if anyone. */
  forWhom: string | null;
  /** The twist this build prints, if it prints one. */
  twistId: string | null;
  /**
   * That twist's model (its newest, while the twist is live): the build's cover falls back to its plate picture when
   * the build has no photo and no file of its own (shared/cover.ts). Absent on items this device made.
   */
  twistModel?: AttemptFile | null;
  /** The photo that twist leads with (from the idea it came from, while that has it): the cover's next fallback. */
  twistPhoto?: Photo | null;
  /** What the build is made of, in order; empty for a simple build (and for ideas). */
  parts: Part[];
  /** In order: the first is the cover. Includes the attempts' photos (they have an attemptId). */
  photos: Photo[];
  /** Slicer files kept with the idea (and its build), oldest first; an attempt's own file is on the attempt. Absent in a copy saved by an older version. */
  files?: AttemptFile[];
  /** Oldest first: the first is attempt 1. Always empty for ideas. */
  attempts: Attempt[];
  /** Claude's draft from a model page, while it is being read or after; null when there is none. */
  draft: ItemDraft | null;
  /**
   * The title Claude gave an idea saved without one (decision 0070), while the title still says it: a person's edit
   * makes it theirs. Null otherwise; absent on items this device made.
   */
  claudeTitle?: string | null;
  /**
   * An untitled idea's naming (decision 0072): "naming" while Claude works on its title (since: when the job began),
   * "done" once it ran, whatever came of it. Null when it was never asked, and for an idea with a title.
   */
  titleJob?: TitleJobState | null;
  /**
   * What the link an untitled thing's note starts with is called (shared/link-name.ts): its page's title once the
   * Worker has read that page, else its address's words. What it is called by (shared/item-name.ts). Null otherwise;
   * absent on items this device made.
   */
  linkTitle?: string | null;
  /**
   * MakerWorld's own print-time prediction for the model the note's first link names (decision 0105), in minutes; from:
   * its profiles differ and this is the shortest. Null when none is kept. What an idea's card says when no kept file
   * has a slicer estimate (shared/print-estimate.ts). Absent on items this device made.
   */
  modelTime?: { minutes: number; from: boolean } | null;
  /** Who reacted to it, and how (shared/reactions.ts). Absent in a copy saved by an older version. */
  reactions?: Reaction[];
  /**
   * Its tags (decision 0100, shared/idea-tags.ts): short words to narrow the inbox by ("40C3"), as first typed, in the
   * order they were added. Absent in a copy saved by an older version.
   */
  tags?: string[];
  /** Claude's tag offers from its photos still standing (decision 0101): one tap takes one. Absent in older copies. */
  tagOffers?: Array<{ label: string; why: string | null }>;
  /** The tags (keys) someone dismissed on it: never offered again there. Absent in older copies. */
  dismissedTags?: string[];
}

/** GET /api/features: what this Worker can do beyond the basics. */
export interface FeaturesResponse {
  /** Claude can draft an idea from a model page (the Worker has an ANTHROPIC_API_KEY). */
  drafts: boolean;
  /** Claude can suggest how a print went from its photo (decision 0023); the same key. */
  photoReads: boolean;
  /** Claude can read a spool's label from a photo (decision 0031); the same key. */
  labelReads: boolean;
  /** Claude can look for the Prisjakt page of a shopping list thing in a search engine's results (decision 0041); the same key. */
  priceSuggestions: boolean;
  /** Claude can suggest what to try after a failed attempt (decision 0027); the same key. */
  coach: boolean;
  /** Claude scouts three models a week for the two of them (decision 0040); the same key. */
  scout: boolean;
  /** Claude names an idea saved without a title, from its photos and note (decision 0070); the same key. */
  titles: boolean;
  /** The Worker has a WEBHOOK_SECRET_KEY, so webhooks can be added (decision 0025). */
  webhooks: boolean;
}

/** POST and DELETE /api/items/:id/draft. */
export interface DraftResponse {
  draft: ItemDraft | null;
  /** POST /api/items/:id/draft/pictures: how many pictures it stored. */
  stored?: number;
}

export interface ItemsResponse {
  items: Item[];
}

export interface ItemResponse {
  item: Item;
}

/** What GET /api/deleted lists: things deleted in the last 30 days that can still be restored. */
export interface DeletedItem {
  id: string;
  stage: ItemStage;
  title: string | null;
  note: string;
  deletedAt: number;
  /** The first photo that is shown, for a small picture. */
  photoId: string | null;
}

export interface DeletedAttempt {
  id: string;
  itemId: string;
  /** The idea or build it belongs to (its title, or null when it has none). */
  itemTitle: string | null;
  outcome: Outcome | null;
  /** When the printer saw it stop: with no outcome, it was off the bed, not printing. */
  endedAt: number | null;
  printedAt: number;
  deletedAt: number;
}

/** The idea, build or twist a deleted thing lived on, for its name and its link. */
export type DeletedHome =
  | { type: "item"; id: string; stage: ItemStage; title: string | null; note: string }
  | { type: "twist"; id: string; name: string };

/**
 * What else a person can delete and miss (decision 0006): each kind has its own restore endpoint. Things that go
 * with a parent (a deleted build's photos) are not listed: the parent is, and brings them back.
 */
export type DeletedThing = { id: string; deletedAt: number } & (
  | {
      kind: "photo";
      home: DeletedHome;
      /** Its attempt's number in the build (Attempt 2), when it showed an attempt. */
      attemptNo: number | null;
      width: number;
      height: number;
      color: string;
    }
  | {
      kind: "file";
      home: DeletedHome;
      /** Where its restore lives: an idea or build's files, an attempt's file (`ownerId` is the attempt) or a twist's. */
      from: "item" | "attempt" | "twist";
      ownerId: string;
      name: string;
      fileKind: FileKind;
      hasThumb: boolean;
    }
  | { kind: "twist"; name: string }
  | {
      kind: "spool";
      title: string;
      detail: string;
      colorHex: string | null;
      colors: string[] | null;
    }
  | { kind: "recipe"; name: string; material: string; colorHex: string | null }
  | { kind: "comment"; home: DeletedHome; body: string }
  | { kind: "upkeep"; name: string }
);

export interface DeletedResponse {
  items: DeletedItem[];
  attempts: DeletedAttempt[];
  /** Everything else, newest first. */
  things: DeletedThing[];
}

/** POST /api/items/:id/unscrap: what the build was like before it was scrapped back to an idea. */
export interface UnscrapRequest {
  stage: Exclude<ItemStage, "idea">;
  startedAt: number;
  finishedAt: number | null;
  coverPhotoId: string | null;
  attemptIds: string[];
}

/** POST /api/capture: the idea a share became, and its link. */
export interface CaptureResponse {
  id: string;
  url: string;
  photos: number;
  /** One plain sentence: "Saved to Spaghetti: Drawer bins". */
  message: string;
}

export interface PhotoResponse {
  photo: Photo;
}

/** POST /api/items. The client picks the id so captures can be retried safely. */
export interface CreateItemRequest {
  id: string;
  title?: string | null;
  note?: string;
  /** When it was captured (epoch ms), which can be before an offline upload. */
  createdAt?: number;
  /** "building" for a build started from scratch. */
  stage?: "idea" | "building";
}

/** PATCH /api/items/:id */
export interface UpdateItemRequest {
  title?: string | null;
  note?: string;
  /** Moves an idea to a build, finishes or shelves it, or takes that back. */
  stage?: ItemStage;
  /** One of the item's photos, or null. */
  coverPhotoId?: string | null;
}

/**
 * POST /api/items/:id/attempts. The client picks the id. Without `settings`,
 * the attempt starts from the previous attempt's ("same as last time").
 * Logging an attempt on an idea makes it a build.
 */
export interface CreateAttemptRequest {
  id: string;
  /** Left out or null: still printing. */
  outcome?: Outcome | null;
  printedAt?: number;
  note?: string;
  failureTags?: string[];
  successNotes?: string[];
  settings?: AttemptSettings;
  /** What it printed of the build's parts, with good pieces counted. */
  parts?: AttemptPart[];
  /** The printer bridge's: what the printer said about the print, so the app can place it (decision 0076). */
  print?: PrintFactsRequest;
}

/** PATCH /api/attempts/:id. `settings` replaces the whole object. */
export interface UpdateAttemptRequest {
  outcome?: Outcome | null;
  printedAt?: number;
  /** The printer bridge's: when the print stopped, and the failure tag it suggests (null clears them). */
  endedAt?: number | null;
  suggestedFailureTag?: string | null;
  note?: string;
  failureTags?: string[];
  successNotes?: string[];
  settings?: AttemptSettings;
  /** What it printed of the build's parts (replaces the list). */
  parts?: AttemptPart[];
  /** The printer bridge's: the trays that fed the print ("A2", "Ext"); the app puts the pantry's spools on the attempt. */
  trays?: string[];
  /** Change the outcome only if the attempt has none, or one of these that you gave; otherwise nothing is written. */
  over?: Outcome[];
  /** Change some settings and leave the rest as the server has them. */
  settingsMerge?: { set?: AttemptSettings; unset?: Array<keyof AttemptSettings> };
}

export interface AttemptResponse {
  attempt: Attempt;
}

/**
 * POST /api/attempts/:id/finish: how a print finished away from a connection
 * reaches the server (queued on the device). Safe to repeat. If the attempt is
 * still printing it is finished with this outcome, the note is added to its
 * line and the tags set. If someone else finished it first, their outcome
 * stands and only the note is added (`finished` is false); photos are
 * uploaded separately either way.
 */
export interface FinishAttemptRequest {
  outcome: Outcome;
  /** When it came off the bed, epoch ms (never later than now). */
  finishedAt?: number;
  note?: string;
  failureTags?: string[];
  successNotes?: string[];
  /** Good pieces per part, set when this finishes the print. Left out, the plate's counts stand (a spaghetti zeroes them). */
  parts?: AttemptPart[];
}

export interface FinishAttemptResponse {
  attempt: Attempt;
  /** False when someone else had already given it an outcome that differs from this one. */
  finished: boolean;
}

/** A failure tag or success note someone added; the built-in ones live in shared/attempts.ts. */
export interface Tag {
  kind: TagKind;
  slug: string;
  label: string;
}

export interface TagsResponse {
  tags: Tag[];
}

/** POST /api/tags. The slug is made from the label; adding one that exists returns it. */
export interface CreateTagRequest {
  kind: TagKind;
  label: string;
}

export interface TagResponse {
  tag: Tag;
}

/** One thing that happened, in the journal. */
export interface JournalEntry {
  /** Unique within the journal: "attempt:<id>", "finished:<item id>"… */
  key: string;
  kind: JournalKind;
  itemId: string;
  /** For kind "attempt". */
  attemptId: string | null;
  /** When it happened, epoch ms. */
  at: number;
  /**
   * Who logged the attempt or captured the item; for a print from the printer, whoever a person said started it, and
   * null until then (decision 0076). Null for a build the printer made, too.
   */
  by: string | null;
  /** The agent it was made through, if any. */
  via: string | null;
}

/**
 * GET /api/journal?outcome=&material=&person=&cursor=. Newest first, a page at
 * a time; `items` holds every item the entries mention, with their attempts
 * and photos.
 */
export interface JournalResponse {
  entries: JournalEntry[];
  items: Item[];
  /** Pass as `cursor` for the next page; null at the end. */
  next: string | null;
}

/** GET /api/insights?year=&zone=&tz= (the year so far; zone is a name such as Europe/Stockholm, tz minutes behind UTC). */
export interface InsightsResponse {
  insights: Insights;
}

/** GET /api/journal/summary?from=&to= (epoch ms, the month in local time). */
export interface JournalSummaryResponse {
  summary: JournalSummary;
}

/** What has been used and tagged, most often first: filter chips and search suggestions. */
export interface FacetsResponse {
  /** Filament types, uppercase ("PLA", "PETG"). */
  materials: Array<{ value: string; count: number }>;
  tags: Array<{ kind: TagKind; slug: string; count: number }>;
}

/** An attempt without "what changed" or its file (search results and suggestions show it on its own). */
export type AttemptSummary = Omit<Attempt, "changes" | "file" | "photoRead" | "coach">;

/** An attempt found by search or offered as "what worked last time". */
export interface AttemptHit {
  attempt: AttemptSummary;
  /** Its number in its build: 1 for the first. */
  number: number;
  item: { id: string; title: string | null; stage: ItemStage };
  /** What it printed, as names ("Hull half ×2, Deck"), for a build with parts. */
  partsLabel: string | null;
  /** The attempt's first photo, else its build's. */
  photo: Photo | null;
  /** In search: the failure coach's suggestion that matched the words (not saved on the attempt). */
  coachIdea?: string | null;
  /** The name the printer gave this attempt's print ("gnome_hat(2)-7"), when it came from the printer: search shows it when only it matched. */
  printName?: string | null;
  /** The plate of that print's file, when the printer said: another plate is another thing (shared/same-print.ts). */
  printPlate?: number | null;
  /** A person took a photo of this attempt (not only the printer's camera): it is never folded with others like it. */
  photographed?: boolean;
  /** The names of this attempt's model files and of the objects in them: search shows one when only it matched. */
  fileNames?: string[];
}

/**
 * "What fixed it": an attempt that went better after a failure the search found ("warping"), without the problem
 * coming back (`pickFix` in shared/fixes.ts). It needn't match the words itself.
 */
export interface FixHit extends AttemptHit {
  /** The failure it came after: the latest of them on its build, when the search found several. */
  after: {
    attemptId: string;
    number: number;
    outcome: "failed" | "partial";
    printedAt: number;
    /** That failure's tags that the words matched ("warping"), as slugs; empty when only its note did. */
    tags: string[];
  };
  /** How many of the failures found it came after (on its own build). */
  failures: number;
  /** What changed since that failure, as the build's story says it: "bed 60 → 65 °C", "dried the filament". */
  changes: string[];
}

/** An idea or a build found by search. */
export interface ItemHit {
  item: Pick<
    Item,
    | "id"
    | "stage"
    | "title"
    | "note"
    | "createdBy"
    | "createdAt"
    | "startedAt"
    | "finishedAt"
    | "linkTitle"
    | "archivedAt"
  >;
  /** The item's tags (decision 0100), as first typed: search says "Tagged 40C3" when only a tag matched. */
  tags?: string[];
  /** How many attempts it has, and how the last one went. */
  attempts: number;
  lastOutcome: Outcome | null;
  /** When the last attempt stopped on the printer, if it did: with no outcome, it is off the bed, not printing. */
  lastEndedAt: number | null;
  /** The part of a long note (or of the comment) that matched, with SNIPPET_OPEN/CLOSE around matched words. */
  snippet: string | null;
  /** Set when the hit is a comment in its thread, not the item's own words: the snippet is that comment's. */
  comment: { id: string; authorId: string; via: string | null; createdAt: number } | null;
  photo: Photo | null;
  /** The names the printer gave this build's prints, newest first: search shows one when only it matched. */
  printNames?: string[];
  /** The names of this idea's or build's model files (and its attempts') and of the objects in them: shown when only one matched. */
  fileNames?: string[];
}

/** GET /api/search?q=&outcome=&material=&tag=&person= */
export interface SearchResponse {
  builds: ItemHit[];
  ideas: ItemHit[];
  attempts: AttemptHit[];
  /** Recipes whose name, note or material match; none while an outcome or tag filter is on. */
  recipes: Recipe[];
  /** Twists whose name, note, source or changes match; none while an outcome or tag filter is on. */
  twists: Twist[];
  /** Spools on the shelf whose material, brand, colour or finish match (a few); none while a filter is on. */
  spools: Spool[];
  /** When the words name a problem that failures had: the attempts that fixed it, best answer first. */
  fixes?: FixHit[];
  /** The words the answer is for, as the server read the question (filler dropped, typos mended, synonyms added): what to mark. */
  terms?: Array<{ text: string; prefix: boolean }>;
  /** The question with its mistyped words mended ("petgg" → "petg") when nothing matched as typed. */
  corrected?: string | null;
  /** Nothing had every word: these have the most of them, best first (each word searched alone, merged). The words it ran on, filler dropped. */
  closest?: string[] | null;
  /** "what worked" or "what failed" in the question: attempts that did are first. */
  intent?: "worked" | "failed" | null;
  /** For a "what went wrong" question with no outcome picked: whether any failed or partly attempt matches the words (not just among those listed). */
  failureFound?: boolean;
  /** A time phrase in the question ("last week"); `weekMonday` is set for weeks, to link the week's page. */
  when?: { label: string; weekMonday: string | null } | null;
}

/** Where a recipe came from: the attempt that worked, while it and its build still exist. */
export interface RecipeSource {
  attemptId: string;
  itemId: string;
  /** The build's title. */
  title: string | null;
  /** The attempt's number in its build. */
  number: number;
  /** The attempt's photo (else its build's): recipes lead with the picture. */
  photo: Photo | null;
}

/**
 * "This is how we print silk PLA now": the settings of an attempt that worked, named. The settings are fixed (a
 * newer attempt makes a newer recipe); only the name and note change.
 */
export interface Recipe {
  id: string;
  name: string;
  note: string;
  /** Uppercase filament type, "PLA". */
  material: string;
  /** The finish of the spool it was printed on ("silk", "matte"), if known. */
  finish: string | null;
  settings: AttemptSettings;
  /**
   * The slicing settings that worked, when the attempt's model was sliced by Spaghetti (decision 0051): what "Slice
   * with a recipe" uses whole. Null for a recipe from a slicer's own file.
   */
  slicing: SlicingSettings | null;
  /** Null once the attempt or its build is deleted: the recipe stays. */
  source: RecipeSource | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

/** GET /api/recipes?material=&finish= (matched like the pantry does) */
export interface RecipesResponse {
  recipes: Recipe[];
}

export interface RecipeResponse {
  recipe: Recipe;
}

/**
 * GET /api/what-worked?item=&material=: the latest attempts that worked with
 * this material, the build's own first.
 */
export interface WhatWorkedResponse {
  matches: Array<AttemptHit & { sameBuild: boolean }>;
  /** The recipes for this material, when one was asked for. */
  recipes: Recipe[];
}

/** A spool on the shelf. */
export interface Spool {
  id: string;
  material: string;
  brand: string | null;
  colorName: string | null;
  /** #rrggbb. Null for a dual- or tri-colour spool: its colours are in `colors`, so nothing matches it as one colour. */
  colorHex: string | null;
  /** Two or three #rrggbb, in order, for a co-extruded spool whose colour shifts with the angle; else null. */
  colors: string[] | null;
  /** The product line the maker puts before the material: "PolyTerra", "Panchroma". */
  line: string | null;
  finish: string | null;
  /**
   * The level. With gram data (`gramsLeft` not null) it is derived from the grams over `netGrams`, whatever was
   * set by hand or reported by the AMS; without, it is the hand-set (or AMS) level.
   */
  remaining: Remaining;
  /** What it held when new; null: no gram data (decision 0009). */
  netGrams: number | null;
  /** What the empty spool weighs, for weighing on a scale. */
  tareGrams: number | null;
  /** About how many grams are left: the latest weighing (else the net weight) minus what finished attempts used since. Null without gram data. */
  gramsLeft: number | null;
  /** Some of what was counted since was a guess (a failed print). */
  gramsApproximate: boolean;
  /** The last weighing, epoch ms. */
  weighedAt: number | null;
  note: string;
  /** When it was last dried, epoch ms. */
  driedAt: number | null;
  /** Its photo (usually the label), at /api/photos/<id>/large and /thumb. */
  photo: { id: string; width: number; height: number; color: string } | null;
  /** Where it is loaded: "A1" to "D4", "Ext", or null. */
  slot: string | null;
  /** The RFID tray UUID of a Bambu spool, as the AMS reports it; the printer bridge finds the spool by it. */
  trayUuid: string | null;
  /** From the label (decision 0031), or typed. Millimetres: 1.75 or 2.85. */
  diameterMm: number | null;
  /** The filament's printing range in °C, as the label gives it. */
  nozzleTempMin: number | null;
  nozzleTempMax: number | null;
  bedTempMin: number | null;
  bedTempMax: number | null;
  /** How hot and how long to dry it, as the label says. */
  dryTempC: number | null;
  dryHours: number | null;
  /** Bambu's RFID or product code, when the label prints one (not the AMS's tray UUID). */
  productCode: string | null;
  /**
   * The fields Claude filled in from a label photo and nobody has touched since; each is shown as "from the label".
   * A person's edit to a field takes it off this list.
   */
  fromLabel: LabelField[];
  /** A label read in progress, waiting for a tap, or that didn't work out; null otherwise. */
  labelRead: LabelRead | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

export interface SpoolsResponse {
  spools: Spool[];
}

export interface SpoolResponse {
  spool: Spool;
}

/** POST /api/spools. The client picks the id; a retry gets the same spool back. */
export interface CreateSpoolRequest {
  id: string;
  material: string;
  brand?: string | null;
  colorName?: string | null;
  colorHex?: string | null;
  /** Two or three colours: sets `colorHex` to null. A single `colorHex` clears them. */
  colors?: string[] | null;
  line?: string | null;
  finish?: string | null;
  remaining?: Remaining;
  /** Grams when new (Bambu spools: 1000). */
  netGrams?: number | null;
  tareGrams?: number | null;
  note?: string;
  driedAt?: number | null;
  trayUuid?: string | null;
  diameterMm?: number | null;
  nozzleTempMin?: number | null;
  nozzleTempMax?: number | null;
  bedTempMin?: number | null;
  bedTempMax?: number | null;
  dryTempC?: number | null;
  dryHours?: number | null;
  productCode?: string | null;
  createdAt?: number;
}

/**
 * POST /api/spools/:id/label-read: reads the label in the spool's photo (people only). `placeholders` are the fields
 * the person hadn't set when the spool was made (the sheet's starting material and weight), which the label may
 * replace; any other field that already has a value is left alone.
 */
export interface ReadLabelRequest {
  placeholders?: Array<"material" | "netGrams">;
}

/** POST /api/spools/:id/label-read and /accept, DELETE /api/spools/:id/label-read. */
export interface LabelReadResponse {
  spool: Spool;
  /** The other spools a confirmed read made (accept only). */
  created?: Spool[];
}

/** PUT /api/spools/:id/weight: what it held when new, and what the empty spool weighs. Either can be null to clear (back to a hand-set level). */
export interface SpoolWeightRequest {
  netGrams?: number | null;
  tareGrams?: number | null;
}

/**
 * POST /api/spools/:id/weighings. Give what the scale said (`onScale`, the empty spool's `tareGrams` is
 * taken off) or the filament left (`gramsLeft`). The client picks the id; a retry is the same weighing.
 */
export interface WeighSpoolRequest {
  id: string;
  onScale?: number;
  gramsLeft?: number;
  /** Remember what the empty spool weighs. */
  tareGrams?: number | null;
  /** Epoch ms; defaults to now. */
  at?: number;
}

export interface SpoolWeighing {
  id: string;
  gramsLeft: number;
  onScale: number | null;
  at: number;
}

/** One print that took filament off a spool. */
export interface SpoolUsageEntry {
  attemptId: string;
  itemId: string;
  /** The build's title (null: untitled). */
  title: string | null;
  /** The attempt's number in its build. */
  number: number;
  outcome: Outcome;
  grams: number;
  /** A failed print counted by a guess. */
  approximate: boolean;
  at: number;
  /** Whether it came off the grams left (false: it finished before the last weighing, which already included it). */
  counted: boolean;
}

/** GET /api/spools/:id/usage: what used it, newest first, and its weighings. */
export interface SpoolUsageResponse {
  usage: SpoolUsageEntry[];
  weighings: SpoolWeighing[];
}

/** PATCH /api/spools/:id */
export type UpdateSpoolRequest = Partial<Omit<CreateSpoolRequest, "id" | "createdAt">>;

/** GET /api/spools/:id/attempts: what was printed with it, newest first. */
export interface SpoolAttemptsResponse {
  attempts: AttemptHit[];
}

/** PUT /api/printer: any part of the setup; what is left out stays as it is. */
export interface UpdatePrinterRequest {
  nozzles?: Partial<PrinterSetup["nozzles"]>;
  plates?: string[];
  amsUnits?: number;
  /** Days each material stays dry; sent whole, and a material not listed goes back to its starting value. */
  dryingDays?: Record<string, number>;
  /** How a model nobody set up is sliced here (decision 0051), sent whole; null goes back to Spaghetti's own. */
  slicing?: SlicingDefaults | null;
}

/** GET /api/printer: how the printer is set up, and what is loaded where (slot → spool id). */
export interface PrinterResponse {
  setup: PrinterSetup;
  slots: Record<string, string>;
  /** What the printer bridge last said; null while none has ever been set up. */
  bridge: BridgeStatus | null;
}

/**
 * PUT /api/printer/bridge: what the printer bridge sends (heartbeat, progress, trays it couldn't match). Whatever is
 * left out stays as it was; `progress: null` says there is no print going.
 */
export interface UpdateBridgeRequest {
  printerState?: BridgeStatus["printerState"];
  progress?: {
    attemptId: string;
    percent: number;
    remainingMinutes?: number | null;
    layer?: number | null;
    totalLayers?: number | null;
  } | null;
  unknownTrays?: BridgeStatus["unknownTrays"];
  version?: BridgeStatus["version"];
  platform?: BridgeStatus["platform"];
  problems?: BridgeStatus["problems"];
}

/** PUT /api/printer/slots/:slot. Loading a spool takes it out of the slot it was in. */
export interface SetSlotRequest {
  spoolId: string | null;
  /** A spool dragged onto a full slot: what that slot held goes into this slot, in the same write. */
  displaceTo?: string;
}

/** PUT /api/items/:id/photos/order */
export interface ReorderPhotosRequest {
  photoIds: string[];
}

export type PhotoVariant = "large" | "thumb";
export const PHOTO_VARIANTS: readonly PhotoVariant[] = ["large", "thumb"];
/** Most the Worker accepts for one variant. The browser's large WebP is far smaller. */
/** POST /api/photos/:id/resize-claim: whether this browser now has the job of resizing the photo. */
export interface ResizeClaimResponse {
  claimed: boolean;
}

/** POST /api/files/:id/read-claim: whether this browser now has the job of slicing a model an agent added. */
export interface ReadClaimResponse {
  claimed: boolean;
}

export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
export const PHOTO_CONTENT_TYPES = ["image/webp", "image/jpeg"] as const;

export function photoUrl(id: string, variant: PhotoVariant): string {
  return `/api/photos/${id}/${variant}`;
}

/** GET /api/links/preview?url=: what a link's page calls itself, when it could be read (null when not). */
export interface LinkPreviewResponse {
  url: string;
  title: string | null;
  site: string | null;
}

/** One "Done" on an upkeep task. */
export interface UpkeepLog {
  id: string;
  taskId: string;
  /** The person who did it (an agent's work is its owner's). */
  doneBy: string;
  /** The agent it was logged through, if any. */
  via: string | null;
  doneAt: number;
  /** The printer's total print hours at that moment. */
  printerHours: number;
  note: string;
  /** At /api/photos/<id>/large and /thumb. */
  photo: { id: string; width: number; height: number; color: string } | null;
}

export interface UpkeepTask {
  id: string;
  name: string;
  note: string;
  /** Print hours between two "Done"s; null: only the days count. */
  intervalHours: number | null;
  /** Days between two "Done"s; null: only the print hours count. */
  intervalDays: number | null;
  createdAt: number;
  /** Print hours and days since it was last done (or added, for one never done). */
  sinceHours: number;
  sinceDays: number;
  /** How far through the interval (1 is due), and which limit is the nearer one. */
  fraction: number;
  due: boolean;
  by: "hours" | "days" | null;
  lastDone: UpkeepLog | null;
  /** The latest few, newest first. */
  history: UpkeepLog[];
}

/** GET /api/printer/upkeep: the tasks, most due first, and the printer's running total of print hours. */
export interface UpkeepResponse {
  printHours: number;
  tasks: UpkeepTask[];
}

/** POST /api/printer/upkeep. The client picks the id; a retry gets the same task back. */
export interface CreateUpkeepRequest {
  id: string;
  name: string;
  note?: string;
  intervalHours?: number | null;
  intervalDays?: number | null;
}

/** PATCH /api/printer/upkeep/:id. */
export interface UpdateUpkeepRequest {
  name?: string;
  note?: string;
  intervalHours?: number | null;
  intervalDays?: number | null;
}

/** POST /api/printer/upkeep/:id/done. The client picks the log's id, so a retry records one. */
export interface LogUpkeepRequest {
  id: string;
  note?: string;
  /** When it was done, epoch ms (not in the future); the printer's hours are those at that moment. Default: now. */
  at?: number;
}

/** /api/shopping-items: things to buy for the printer. */
export interface ShoppingItem {
  id: string;
  /** May be empty when there is a link; show `shoppingName` (shared/shopping.ts). */
  name: string;
  /** The shop's page. */
  link: string | null;
  /** A price comparison page (Prisjakt). */
  priceLink: string | null;
  /** The thing's picture: from its Prisjakt page, else its shop's page. `url` includes a version, so it can be cached. */
  picture: { url: string; source: "prisjakt" | "shop" } | null;
  /** The cheapest offers found on its Prisjakt page, as found at `checkedAt`; null until it is read. */
  prices: ShoppingPrices | null;
  /** A Prisjakt page that might be it, waiting for a yes ("Use it") or a no ("Not this one"); never used before that. */
  suggestion: PriceSuggestion | null;
  /** Null until anyone looked for a Prisjakt page for it. */
  suggestState: SuggestState | null;
  /** The last time reading the Prisjakt page was tried (epoch ms); null if never. A failed try leaves older prices. */
  pricesTriedAt: number | null;
  /** Its place among what's still to buy, smallest first. */
  position: number;
  /** When it was ticked off, epoch ms; null while it's still to buy. */
  boughtAt: number | null;
  boughtBy: string | null;
  /** The pantry spool it became ("Add to pantry"); null when none, or once that spool is deleted. */
  spoolId: string | null;
  createdBy: string;
  /** The agent that added it, if one did. */
  createdVia: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ShoppingItemsResponse {
  shoppingItems: ShoppingItem[];
}

export interface ShoppingItemResponse {
  shoppingItem: ShoppingItem;
}

/**
 * A model we print our own way (decision 0043): where it came from, what we changed, and the picture to lead with.
 * Links to the idea, recipe and builds are plain ids: a twist outlives them, and the link goes quiet.
 */
export interface Twist {
  id: string;
  name: string;
  note: string;
  source: TwistSourceFields & {
    /** "MakerWorld", "STL file": where the link points, from its address alone. */
    place: string | null;
    /** The picture the twist leads with, while the idea it came from still has it. */
    photo: Photo | null;
  };
  changes: TwistChange[];
  /** The idea it was made from, while that idea is still there. */
  fromItemId: string | null;
  /** The recipe that says how to print it. */
  recipeId: string | null;
  /**
   * The model it keeps (decision 0053): what "Adapt an STL" made, sliced in the browser like an idea's. Null until
   * it has one.
   */
  model: AttemptFile | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

/** GET /api/twists */
export interface TwistsResponse {
  twists: Twist[];
}
export interface TwistResponse {
  twist: Twist;
}
