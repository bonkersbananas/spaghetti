import { and, desc, eq, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { type Context, Hono } from "hono";
import { z } from "zod";
import {
  type AttemptResponse,
  type ItemFileResponse,
  MAX_FILE_THUMB_BYTES,
  MAX_MODEL_FILE_BYTES,
  MAX_SLICER_FILE_BYTES,
  ONE_REQUEST_FILE_BYTES,
  type ReadClaimResponse,
} from "../../shared/api.ts";
import { type AttemptSettings, fillSettings } from "../../shared/attempts.ts";
import { type OpenLinkResponse, openName } from "../../shared/open-link.ts";
import type { SendHow } from "../../shared/print-match.ts";
import { cleanFileName, isStlName, slicedName } from "../../shared/slicing/files.ts";
import { SLICER_IDS } from "../../shared/slicing/settings.ts";
import type { PreviousSlice } from "../../shared/slicing/types.ts";
import { afterChange, fileOfAttempt, itemOfAttempt, recordChange } from "../changes.ts";
import type { Db } from "../db/index.ts";
import {
  type AttemptFileRow,
  attemptFiles,
  attempts,
  fileDownloads,
  type ItemFileRow,
  ideaMoves,
  itemFiles,
  items,
  type TwistFileRow,
  twistFiles,
  twists,
} from "../db/schema.ts";
import type { AppEnv } from "../env.ts";
import { apiError, toApiFile } from "../http.ts";
import { ideaHome, noteFollowed } from "../idea-moves.ts";
import { canSignLinks, signOpenLink } from "../open-link.ts";
import { type FilePart, fileKey, fileKeys } from "../photos.ts";
import { slicedOut } from "../sliced-out.ts";
import { slicingSettings } from "../slicing-schema.ts";
import { loadAttempt, settings } from "./attempts.ts";
import { openable } from "./open.ts";

/** How long a device keeps the job of slicing a model an agent added. */
const READ_CLAIM_MS = 10 * 60 * 1000;

const THUMB_TYPES = ["image/png", "image/jpeg", "image/webp"];

/** The 3MF package type: a slicer file, or a model's sliced .gcode.3mf. */
export const THREEMF_TYPE = "application/vnd.ms-package.3dmanufacturing-3dmodel+xml";

/** The most a file upload's body may hold before it is read: a model, its picture and the fields. */
const MAX_UPLOAD = ONE_REQUEST_FILE_BYTES + MAX_FILE_THUMB_BYTES + 256 * 1024;

/** A JSON form field, checked by `schema`. */
const jsonField = <T extends z.ZodType>(schema: T) =>
  z
    .string()
    .max(64_000)
    .transform((value, ctx) => {
      try {
        return JSON.parse(value) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "Not JSON." });
        return z.NEVER;
      }
    })
    .pipe(schema);

const millimetres = z.number().min(0).max(100_000);

/** How a model was sliced (shared/slicing/types.ts SliceSettings). */
const sliceSettings = z.object({
  machine: z.string().max(120),
  process: z.string().max(120),
  filaments: z.array(z.string().max(120)).max(16),
  layerHeight: z.number().min(0).max(10),
  materials: z.array(z.string().max(40)).max(16),
  bedType: z.string().max(80),
  supports: z.boolean(),
  scale: z.number().int().min(1).max(1000),
  project: z.enum(["own", "some"]).optional(),
  engine: z.string().max(40),
  orca: z.string().max(40),
  /** The settings it was sliced with, in people's words (decision 0047). */
  slicing: slicingSettings.optional(),
  slicer: z
    .enum(SLICER_IDS)
    .optional()
    .describe(
      "The slicer that made it (decision 0055): spaghetti, Spaghetti's own; orca, OrcaSlicer's engine (also when absent).",
    ),
  rust: z.string().max(40).optional().describe("Spaghetti's own slicer's release, when it made it."),
});

/** A model's slicing (shared/slicing/types.ts FileSlice), as the browser that sliced it says. */
const fileSlice = z.object({
  status: z.enum(["sliced", "failed"]),
  settings: sliceSettings,
  bytes: z.number().int().min(0).max(MAX_SLICER_FILE_BYTES).optional(),
  cautions: z
    .array(z.enum(["floating"]))
    .max(4)
    .optional(),
  problem: z
    .enum([
      "too-big",
      "too-tall",
      "too-many",
      "no-model",
      "unreadable",
      "memory",
      "engine",
      "orca",
      "too-large",
      "nozzle",
    ])
    .optional(),
  message: z.string().max(300).optional(),
  dimensions: z.tuple([millimetres, millimetres, millimetres]).optional(),
  volume: z.tuple([millimetres, millimetres, millimetres]).optional(),
  fitScale: z.number().int().min(1).max(1000).optional(),
  fitCopies: z.number().int().min(1).max(99).optional(),
  device: z.enum(["phone", "computer"]).optional(),
  skipped: z
    .boolean()
    .optional()
    .describe("For memory on a phone: not tried, the model having more triangles than a phone slices."),
  fallback: z
    .object({
      why: z.enum(["unsupported", "floating", "unloaded", "failed"]),
      what: z.string().trim().min(1).max(80).optional(),
    })
    .optional()
    .describe(
      "OrcaSlicer's engine made it where Spaghetti's own slicer was asked for: what ours can't slice yet (unsupported, `what` in its words), parts that may float (which ours can't check yet), ours not starting, or failing on this model.",
    ),
  notes: z
    .array(z.string().trim().min(1).max(120))
    .max(8)
    .optional()
    .describe("What Spaghetti's own slicer printed otherwise than asked, in its words."),
  originalPicture: z
    .boolean()
    .optional()
    .describe("The plate's picture in the model's own colours is kept too (`/api/files/:id/original-thumb`)."),
  colours: z
    .array(
      z.object({
        hex: z.string().regex(/^#[0-9a-f]{6}$/),
        name: z.string().trim().min(1).max(80).optional(),
        slot: z.number().int().min(1).max(32).optional(),
        material: z.string().trim().min(1).max(40).optional(),
        merged: z.array(z.string().trim().min(1).max(80)).max(16).optional(),
        share: z.number().int().min(0).max(100),
        filament: z.object({
          material: z.string().trim().min(1).max(40),
          colorHex: z
            .string()
            .regex(/^#[0-9a-f]{6}$/)
            .optional(),
          colorName: z.string().max(40).optional(),
          brand: z.string().max(60).optional(),
          finish: z.string().max(40).optional(),
          spoolId: z.string().max(64).optional(),
        }),
        inPantry: z.boolean(),
        chosen: z.boolean().optional(),
      }),
    )
    .max(16)
    .optional()
    .describe("A model with colours of its own: each, and the filament that printed it."),
  plate: z
    .object({
      index: z.number().int().min(1).max(99),
      count: z.number().int().min(2).max(99),
      height: z.number().min(0).max(10_000),
    })
    .optional()
    .describe("A 3MF project with several plates: the plate this slice is of, how many it has, and its height in mm."),
  copies: z
    .number()
    .int()
    .min(2)
    .max(99)
    .optional()
    .describe("How many copies of the plate's objects this slice printed, each its own object; absent: one."),
  size: z
    .tuple([millimetres, millimetres, millimetres])
    .optional()
    .describe(
      "What it prints, one copy: width (X), depth (Y) and height (Z) in mm, without brim, supports or prime tower.",
    ),
  ms: z
    .number()
    .int()
    .min(0)
    .max(24 * 3_600_000)
    .optional()
    .describe("How long the slicer took on the device that sliced it, in ms."),
  at: z.number().int().min(0),
});

/** The fields of PUT /api/files/:id/sliced (multipart, beside the `sliced` file and its `thumb`). */
const slicedFields = z.object({
  slice: jsonField(fileSlice),
  /** What the app's reader makes of the sliced file (attempt settings), when it was sliced. */
  prefill: jsonField(settings).optional(),
  objects: jsonField(z.array(z.string().trim().min(1).max(200)).max(500)).optional(),
  slicer: z.string().trim().max(80).optional(),
  /**
   * "previous": keep the slice this replaces (its file, picture and record) for one undo (POST …/sliced/restore). Left
   * aside for a sliced file sent in parts, which is in the bucket over the one it replaces already.
   */
  keep: z.enum(["previous"]).optional(),
  /** "1" when the sliced file was sent in parts first (POST /api/uploads). */
  uploaded: z.literal("1").optional(),
  /** "1" from a background read of a model an agent added (lib/model-read.ts): its failure never replaces a good slice. */
  quiet: z.literal("1").optional(),
});

/** PATCH /api/files/:id: the slicing settings people chose for a model (null: back to the defaults). */
const fileChange = z.object({ slicing: slicingSettings.nullable() });

const fileFields = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(200).transform(cleanFileName),
  size: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  plate: z.coerce.number().int().min(1).max(1_000),
  plateCount: z.coerce.number().int().min(1).max(1_000),
  slicer: z.string().trim().max(80).optional(),
  prefill: z
    .string()
    .max(64_000)
    .transform((value, ctx) => {
      try {
        return JSON.parse(value) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "Not JSON." });
        return z.NEVER;
      }
    })
    .pipe(settings),
  /** The object names on the plate (JSON array), for a build's parts; left out when the file said none. */
  objects: z
    .string()
    .max(64_000)
    .optional()
    .transform((value, ctx) => {
      if (value === undefined) return [];
      try {
        return JSON.parse(value) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "Not JSON." });
        return z.NEVER;
      }
    })
    .pipe(z.array(z.string().trim().min(1).max(200)).max(500)),
  /** "model" for an .stl or plain .3mf Spaghetti slices (its bytes are required, up to MAX_MODEL_FILE_BYTES). */
  kind: z.enum(["slicer", "model"]).default("slicer"),
  /** "1" when the bytes were sent in parts first (POST /api/uploads) and are in the bucket already. */
  uploaded: z.literal("1").optional(),
});

/**
 * A file row's values from its upload. A model sent again by its id (an outbox retry whose answer was lost) keeps
 * what its slice stored meanwhile (the picture, what it said): the upload carries the original only.
 */
function uploadValues(
  fields: z.infer<typeof fileFields>,
  sent: { stored: boolean; hasThumb: boolean },
  existing:
    | Pick<typeof itemFiles.$inferSelect, "kind" | "slice" | "hasThumb" | "slicer" | "prefill" | "objects">
    | undefined,
) {
  const sliced = existing?.kind === "model" && fields.kind === "model" && !!existing.slice;
  return {
    name: fields.name,
    size: fields.size,
    stored: sent.stored,
    hasThumb: sent.hasThumb || (sliced && existing.hasThumb),
    plate: fields.plate,
    plateCount: fields.plateCount,
    slicer: sliced ? existing.slicer : fields.slicer || null,
    prefill: sliced ? existing.prefill : fields.prefill,
    objects: sliced ? existing.objects : fields.objects,
    kind: fields.kind,
    deletedAt: null,
  };
}

/**
 * Why a file's upload can't be kept, or null: a slicer file is kept up to MAX_SLICER_FILE_BYTES (only what it said,
 * above), a model only with its bytes, up to MAX_MODEL_FILE_BYTES; the plate's picture is a small image.
 */
function uploadProblem(kind: "slicer" | "model", file: unknown, thumb: unknown, uploaded?: boolean) {
  if (kind === "model" && !uploaded && !(file instanceof File)) {
    return { status: 400 as const, message: "A model needs its file." };
  }
  const cap = kind === "model" ? MAX_MODEL_FILE_BYTES : MAX_SLICER_FILE_BYTES;
  if (file instanceof File && file.size > cap)
    return { status: 413 as const, message: "That file is too large to keep." };
  if (thumb instanceof File && (thumb.size > MAX_FILE_THUMB_BYTES || !THUMB_TYPES.includes(thumb.type))) {
    return { status: 415 as const, message: "The plate's picture couldn't be kept." };
  }
  return null;
}

/** How R2 keeps a file's bytes: a model as what it is, anything else as a 3MF. */
export function fileMetadata(kind: "slicer" | "model", name: string) {
  return {
    contentType: kind === "model" ? (isStlName(name) ? "model/stl" : "model/3mf") : THREEMF_TYPE,
    contentDisposition: disposition(name),
  };
}

/**
 * The answer for a file said to be uploaded in parts whose bytes aren't in the bucket whole (or aren't the size it
 * said), or null. The browser sends the upload again.
 */
async function unfinishedUpload(
  c: Context<AppEnv>,
  fields: { id: string; size: number; uploaded?: "1" | undefined; kind: "slicer" | "model" },
) {
  if (!fields.uploaded) return null;
  const cap = fields.kind === "model" ? MAX_MODEL_FILE_BYTES : MAX_SLICER_FILE_BYTES;
  const object = await c.env.PHOTOS.head(fileKey(fields.id, "file"));
  if (!object || object.size !== fields.size || object.size > cap) {
    return apiError(c, 409, "upload_incomplete", "That file didn't arrive whole. Send it again.");
  }
  return null;
}

/** An attempt that isn't deleted, of an item that isn't. */
function liveAttempt(c: { var: AppEnv["Variables"] }, attemptId: string) {
  return c.var.db
    .select({ attempt: attempts })
    .from(attempts)
    .innerJoin(items, eq(items.id, attempts.itemId))
    .where(and(eq(attempts.id, attemptId), isNull(attempts.deletedAt), isNull(items.deletedAt)))
    .get();
}

/** Whether a file id is taken by a file of another kind: every file keeps its bytes under `files/<id>/…`, whoever's it is. */
export async function idOfOtherFile(db: Db, id: string, own: FileTable | null): Promise<boolean> {
  const [onAttempt, onItem, onTwist] = await Promise.all([
    own === "attempt"
      ? null
      : db.select({ id: attemptFiles.id }).from(attemptFiles).where(eq(attemptFiles.id, id)).get(),
    own === "item" ? null : db.select({ id: itemFiles.id }).from(itemFiles).where(eq(itemFiles.id, id)).get(),
    own === "twist" ? null : db.select({ id: twistFiles.id }).from(twistFiles).where(eq(twistFiles.id, id)).get(),
  ]);
  return !!(onAttempt || onItem || onTwist);
}

const OTHERS_FILE = "That file id belongs to another file.";
const PERSONS_FILE =
  "A person added the file that is there, and an agent can't replace it. Ask them to remove it in the app first.";
const ANOTHER_AGENTS_FILE =
  "Another agent added that file, and an agent replaces only its own: send it under a new id.";

/**
 * /api/attempts/:id/file: the slicer file an attempt was printed from. The
 * browser reads the file and sends what it found with the bytes; the Worker
 * only stores and serves them.
 */
export const attemptFileRoutes = new Hono<AppEnv>()
  /**
   * Multipart: id, name, size, plate, plateCount, slicer, prefill (JSON), and
   * optionally `thumb` (the plate's picture) and `file` (the bytes, left out
   * when over MAX_SLICER_FILE_BYTES). Replaces the attempt's file; a retry
   * with the same id is harmless.
   */
  .put("/:id/file", async (c) => {
    const attemptId = c.req.param("id");
    const length = Number(c.req.header("content-length") ?? 0);
    if (length > MAX_UPLOAD) return apiError(c, 413, "too_large", "That file is too large to keep.");
    const found = await liveAttempt(c, attemptId);
    // 404 tells the outbox to drop the file: its attempt was deleted or never existed.
    if (!found) return apiError(c, 404, "not_found", "That attempt isn't here any more.");
    const form = await c.req.formData().catch(() => null);
    const parsed = fileFields.safeParse(
      form ? Object.fromEntries([...form.entries()].filter(([, value]) => typeof value === "string")) : null,
    );
    if (!parsed.success) return apiError(c, 400, "invalid", "That file's details couldn't be read.");
    const fields = parsed.data;
    const file = form?.get("file");
    const thumb = form?.get("thumb");
    const refused = uploadProblem(fields.kind, file, thumb, !!fields.uploaded);
    if (refused) return refuse(c, refused);
    const incomplete = await unfinishedUpload(c, fields);
    if (incomplete) return incomplete;
    const db = c.var.db;
    const existing = await db.select().from(attemptFiles).where(eq(attemptFiles.id, fields.id)).get();
    if (existing && existing.attemptId !== attemptId) {
      return apiError(c, 409, "conflict", "That file belongs to another attempt.");
    }
    if (!existing && (await idOfOtherFile(db, fields.id, "attempt"))) return apiError(c, 409, "conflict", OTHERS_FILE);
    // Nor does it send someone else's file again under its id (a person's, another agent's): that would replace the
    // bytes in place.
    if (c.var.via && existing && existing.createdVia !== c.var.via) {
      return apiError(c, 409, "conflict", existing.createdVia ? ANOTHER_AGENTS_FILE : PERSONS_FILE);
    }
    // An agent doesn't destroy what a person added: it can replace its own work, not theirs.
    if (c.var.via) {
      const theirs = await db
        .select({ id: attemptFiles.id })
        .from(attemptFiles)
        .where(
          and(
            eq(attemptFiles.attemptId, attemptId),
            isNull(attemptFiles.deletedAt),
            isNull(attemptFiles.createdVia),
            ne(attemptFiles.id, fields.id),
          ),
        )
        .get();
      if (theirs) return apiError(c, 409, "conflict", PERSONS_FILE);
    }

    const stored = file instanceof File || !!fields.uploaded;
    const hasThumb = thumb instanceof File;
    await Promise.all([
      file instanceof File
        ? c.env.PHOTOS.put(fileKey(fields.id, "file"), file.stream(), {
            httpMetadata: fileMetadata(fields.kind, fields.name),
          })
        : null,
      hasThumb
        ? c.env.PHOTOS.put(fileKey(fields.id, "thumb"), thumb.stream(), { httpMetadata: { contentType: thumb.type } })
        : null,
    ]);

    // The files it replaces. A person's new file replaces everything, as before: erased, row and bytes. A token
    // erases only its own earlier files; anyone else's (a person's they removed, another agent's such as the bridge's)
    // goes to Deleted, or stays there, where restore brings it back (below).
    const others = (await db.select().from(attemptFiles).where(eq(attemptFiles.attemptId, attemptId))).filter(
      (row) => row.id !== fields.id,
    );
    const erased = others.filter((row) => !c.var.via || row.createdVia === c.var.via);
    const movedOut = others.filter((row) => !erased.includes(row) && !row.deletedAt);
    if (erased.length) {
      await c.env.PHOTOS.delete(erased.flatMap((row) => fileKeys(row.id)));
    }

    const values = uploadValues(fields, { stored, hasThumb }, existing);
    const itemId = found.attempt.itemId;
    const statements: BatchItem<"sqlite">[] = [
      // The files it replaces, then the new one, its change and the item's date: together.
      ...erased.map((row) => db.delete(attemptFiles).where(eq(attemptFiles.id, row.id))),
      ...movedOut.flatMap((row) => [
        db
          .update(attemptFiles)
          .set({ deletedAt: new Date() })
          .where(and(eq(attemptFiles.id, row.id), isNull(attemptFiles.deletedAt))),
        recordChange(db, { entity: "file", id: row.id, itemId, action: "deleted", actor: c.var.actor }),
      ]),
      db
        .insert(attemptFiles)
        .values({
          id: fields.id,
          attemptId,
          ...values,
          createdBy: c.var.user.id,
          createdVia: c.var.via,
          createdAt: new Date(),
        })
        .onConflictDoUpdate({ target: attemptFiles.id, set: values }),
      recordChange(db, {
        entity: "file",
        id: fields.id,
        itemId,
        action: existing ? "updated" : "created",
        actor: c.var.actor,
      }),
      db
        .update(items)
        .set({ updatedAt: new Date() })
        .where(and(eq(items.id, itemId), afterChange)),
    ];
    // A file an agent sent fills in what the attempt has no value for yet (the time, the grams, the filaments the file
    // says), as the sheet does in the app; what a person typed is never replaced. Spools and parts stay for people.
    const filled = c.var.via ? fillSettings(found.attempt.settings, fields.prefill) : null;
    if (filled) {
      statements.push(
        db.update(attempts).set({ settings: filled, updatedAt: new Date() }).where(eq(attempts.id, attemptId)),
        recordChange(db, { entity: "attempt", id: attemptId, itemId, action: "updated", actor: c.var.actor }),
      );
    }
    await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    const answer = filled ? { ...found.attempt, settings: filled } : found.attempt;
    return c.json<AttemptResponse>({ attempt: await loadAttempt(db, answer) }, existing ? 200 : 201);
  })

  /** Takes the file off the attempt at once; restore is the undo. */
  .delete("/:id/file", async (c) => {
    const attemptId = c.req.param("id");
    const db = c.var.db;
    const [[row]] = await db.batch([
      db
        .update(attemptFiles)
        .set({ deletedAt: new Date() })
        .where(and(eq(attemptFiles.attemptId, attemptId), isNull(attemptFiles.deletedAt)))
        .returning({ id: attemptFiles.id }),
      recordChange(db, {
        entity: "file",
        id: fileOfAttempt(attemptId),
        itemId: itemOfAttempt(attemptId),
        action: "deleted",
        actor: c.var.actor,
      }),
    ]);
    if (!row) return apiError(c, 404, "not_found", "That attempt has no file.");
    return c.body(null, 204);
  })

  .post("/:id/file/restore", async (c) => {
    const attemptId = c.req.param("id");
    const found = await liveAttempt(c, attemptId);
    if (!found) return apiError(c, 404, "not_found", "That attempt isn't here any more.");
    // The file asked for (`?file=`, the Deleted page's pick), else the one removed last (an Undo). An attempt keeps
    // one file: one that came since (an agent's, sent while a person's waited in Deleted) goes to Deleted in its
    // place, where restoring brings it back the same way.
    const asked = c.req.query("file");
    const removed = await c.var.db
      .select({ id: attemptFiles.id })
      .from(attemptFiles)
      .where(
        and(
          eq(attemptFiles.attemptId, attemptId),
          isNotNull(attemptFiles.deletedAt),
          asked ? eq(attemptFiles.id, asked) : undefined,
        ),
      )
      .orderBy(desc(attemptFiles.deletedAt))
      .get();
    if (!removed) return apiError(c, 404, "not_found", "That file is gone for good.");
    const live = await c.var.db
      .select({ id: attemptFiles.id })
      .from(attemptFiles)
      .where(and(eq(attemptFiles.attemptId, attemptId), isNull(attemptFiles.deletedAt)))
      .get();
    const db = c.var.db;
    const [[row]] = await db.batch([
      db
        .update(attemptFiles)
        .set({ deletedAt: null })
        .where(and(eq(attemptFiles.id, removed.id), isNotNull(attemptFiles.deletedAt)))
        .returning({ id: attemptFiles.id }),
      recordChange(db, {
        entity: "file",
        id: removed.id,
        itemId: found.attempt.itemId,
        action: "restored",
        actor: c.var.actor,
      }),
      // Only once the restore matched a row (its change was recorded) does the file there make way, so a restore
      // that finds nothing leaves the attempt's file alone; its own change says it went to Deleted.
      ...(live && live.id !== removed.id
        ? [
            db
              .update(attemptFiles)
              .set({ deletedAt: new Date() })
              .where(and(afterChange, eq(attemptFiles.id, live.id), isNull(attemptFiles.deletedAt))),
            recordChange(db, {
              entity: "file",
              id: live.id,
              itemId: found.attempt.itemId,
              action: "deleted",
              actor: c.var.actor,
            }),
          ]
        : []),
    ]);
    if (!row) return apiError(c, 404, "not_found", "That file is gone for good.");
    return c.json<AttemptResponse>({ attempt: await loadAttempt(c.var.db, found.attempt) });
  });

/** An item (idea or build) that isn't deleted. */
const liveItem = (c: { var: AppEnv["Variables"] }, itemId: string) =>
  c.var.db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.id, itemId), isNull(items.deletedAt)))
    .get();

/** How many files an item keeps now (not removed). */
const liveFileCount = async (c: { var: AppEnv["Variables"] }, itemId: string) =>
  (
    await c.var.db
      .select({ id: itemFiles.id })
      .from(itemFiles)
      .where(and(eq(itemFiles.itemId, itemId), isNull(itemFiles.deletedAt)))
  ).length;

/** The most files an idea or build keeps. */
export const MAX_ITEM_FILES = 20;

/**
 * /api/items/:id/files/:fileId: slicer files kept with an idea (and on its build). The same multipart body as an
 * attempt's file; several may be live at once, and a retry with the same id is harmless.
 */
export const itemFileRoutes = new Hono<AppEnv>()
  .put("/:id/files/:fileId", async (c) => {
    const sentTo = c.req.param("id");
    let itemId = sentTo;
    const fileId = c.req.param("fileId");
    if (!z.uuid().safeParse(fileId).success) return apiError(c, 400, "invalid", "That file's id isn't valid.");
    const length = Number(c.req.header("content-length") ?? 0);
    if (length > MAX_UPLOAD) return apiError(c, 413, "too_large", "That file is too large to keep.");
    let came = false;
    if (!(await liveItem(c, itemId))) {
      // An idea moved into a build (Tidy up later) while its file waited to be sent: the file goes on there.
      const home = await ideaHome(c.var.db, itemId);
      if (!home || !(await liveItem(c, home))) return apiError(c, 404, "not_found", "That idea isn't here any more.");
      itemId = home;
      came = true;
    }
    const form = await c.req.formData().catch(() => null);
    const parsed = fileFields.safeParse(
      form
        ? { ...Object.fromEntries([...form.entries()].filter(([, value]) => typeof value === "string")), id: fileId }
        : null,
    );
    if (!parsed.success) return apiError(c, 400, "invalid", "That file's details couldn't be read.");
    const fields = parsed.data;
    const file = form?.get("file");
    const thumb = form?.get("thumb");
    const refused = uploadProblem(fields.kind, file, thumb, !!fields.uploaded);
    if (refused) return refuse(c, refused);
    const incomplete = await unfinishedUpload(c, fields);
    if (incomplete) return incomplete;
    const db = c.var.db;
    const existing = await db.select().from(itemFiles).where(eq(itemFiles.id, fileId)).get();
    if (existing && existing.itemId !== itemId) {
      return apiError(c, 409, "conflict", "That file belongs to another idea.");
    }
    if (!existing && (await idOfOtherFile(db, fileId, "item"))) return apiError(c, 409, "conflict", OTHERS_FILE);
    // An agent adds files to an idea; it doesn't rewrite a person's, or bring back one they removed.
    if (c.var.via && existing && !existing.createdVia) return apiError(c, 409, "conflict", PERSONS_FILE);
    // A new file, or a removed one coming back by its id, takes a place: the limit counts the live ones.
    if ((!existing || existing.deletedAt) && (await liveFileCount(c, itemId)) >= MAX_ITEM_FILES) {
      return apiError(c, 409, "too_many", `An idea keeps at most ${MAX_ITEM_FILES} files.`);
    }
    const stored = file instanceof File || !!fields.uploaded;
    const hasThumb = thumb instanceof File;
    await Promise.all([
      file instanceof File
        ? c.env.PHOTOS.put(fileKey(fileId, "file"), file.stream(), {
            httpMetadata: fileMetadata(fields.kind, fields.name),
          })
        : null,
      hasThumb
        ? c.env.PHOTOS.put(fileKey(fileId, "thumb"), thumb.stream(), { httpMetadata: { contentType: thumb.type } })
        : null,
    ]);
    const values = uploadValues(fields, { stored, hasThumb }, existing);
    await db.batch([
      db
        .insert(itemFiles)
        .values({
          id: fileId,
          itemId,
          ...values,
          createdBy: c.var.user.id,
          createdVia: c.var.via,
          createdAt: new Date(),
        })
        .onConflictDoUpdate({ target: itemFiles.id, set: values }),
      recordChange(db, {
        entity: "file",
        id: fileId,
        itemId,
        action: existing ? "updated" : "created",
        actor: c.var.actor,
      }),
      db
        .update(items)
        .set({ updatedAt: new Date() })
        .where(and(eq(items.id, itemId), afterChange)),
      // Noted in the same batch as the file: the undo of the move takes the record's list in its own batch.
      ...(came && !existing ? [noteFollowed(db, sentTo, "file", fileId)] : []),
    ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    if (came && !existing) {
      // The undo of the move may have come in between: no record is left, and the idea is live again. The file is its.
      const still = await db.select({ id: ideaMoves.id }).from(ideaMoves).where(eq(ideaMoves.ideaId, sentTo)).get();
      if (!still && (await liveItem(c, sentTo))) {
        await db
          .update(itemFiles)
          .set({ itemId: sentTo })
          .where(and(eq(itemFiles.id, fileId), eq(itemFiles.itemId, itemId)));
      }
    }
    const row = await db.select().from(itemFiles).where(eq(itemFiles.id, fileId)).get();
    return c.json<ItemFileResponse>({ file: toApiFile(row as NonNullable<typeof row>) }, existing ? 200 : 201);
  })

  /**
   * Whether this id was ever kept with the idea, live or taken off: a device that kept a file waiting (its send may have
   * landed with the answer lost) asks before sending it again, so a file someone removed since doesn't come back.
   */
  .get("/:id/files/:fileId/known", async (c) => {
    const itemId = c.req.param("id");
    const fileId = c.req.param("fileId");
    const row = await c.var.db
      .select({ id: itemFiles.id })
      .from(itemFiles)
      .where(and(eq(itemFiles.id, fileId), eq(itemFiles.itemId, itemId)))
      .get();
    // An idea moved into a build (decision 0084): a file sent for it may have landed there, and a device that kept a
    // file for an idea that is gone may send it on to the idea's address only if the idea was moved (not deleted).
    const home = row ? null : await ideaHome(c.var.db, itemId);
    const there = home
      ? await c.var.db
          .select({ id: itemFiles.id })
          .from(itemFiles)
          .where(and(eq(itemFiles.id, fileId), eq(itemFiles.itemId, home)))
          .get()
      : null;
    return c.json({ known: !!row || !!there, moved: !!home });
  })

  /** Takes the file off at once; restore is the undo. */
  .delete("/:id/files/:fileId", async (c) => {
    const itemId = c.req.param("id");
    const fileId = c.req.param("fileId");
    const db = c.var.db;
    const [[row]] = await db.batch([
      db
        .update(itemFiles)
        .set({ deletedAt: new Date() })
        .where(and(eq(itemFiles.id, fileId), eq(itemFiles.itemId, itemId), isNull(itemFiles.deletedAt)))
        .returning({ id: itemFiles.id }),
      recordChange(db, { entity: "file", id: fileId, itemId, action: "deleted", actor: c.var.actor }),
    ]);
    if (!row) return apiError(c, 404, "not_found", "That file isn't here.");
    return c.body(null, 204);
  })

  .post("/:id/files/:fileId/restore", async (c) => {
    const itemId = c.req.param("id");
    const fileId = c.req.param("fileId");
    if (!(await liveItem(c, itemId))) return apiError(c, 404, "not_found", "That idea isn't here any more.");
    if ((await liveFileCount(c, itemId)) >= MAX_ITEM_FILES) {
      return apiError(c, 409, "too_many", `An idea keeps at most ${MAX_ITEM_FILES} files.`);
    }
    const db = c.var.db;
    const [[row]] = await db.batch([
      db
        .update(itemFiles)
        .set({ deletedAt: null })
        .where(and(eq(itemFiles.id, fileId), eq(itemFiles.itemId, itemId), isNotNull(itemFiles.deletedAt)))
        .returning(),
      recordChange(db, { entity: "file", id: fileId, itemId, action: "restored", actor: c.var.actor }),
    ]);
    if (!row) return apiError(c, 404, "not_found", "That file is gone for good.");
    return c.json<ItemFileResponse>({ file: toApiFile(row) });
  });

/** A twist that isn't deleted. */
const liveTwist = (c: { var: AppEnv["Variables"] }, twistId: string) =>
  c.var.db
    .select({ id: twists.id })
    .from(twists)
    .where(and(eq(twists.id, twistId), isNull(twists.deletedAt)))
    .get();

/**
 * /api/twists/:id/file/:fileId: the model a twist keeps (decision 0053). The same multipart body as an idea's file, and
 * a twist keeps one model at a time: a new one takes the place of the one before, which stays for the purge (and for
 * "Remove"'s undo only while it is the live one). An agent (capture) may replace a model an agent added, never a person's.
 */
export const twistFileRoutes = new Hono<AppEnv>()
  .put("/:id/file/:fileId", async (c) => {
    const twistId = c.req.param("id");
    const fileId = c.req.param("fileId");
    if (!z.uuid().safeParse(fileId).success) return apiError(c, 400, "invalid", "That file's id isn't valid.");
    const length = Number(c.req.header("content-length") ?? 0);
    if (length > MAX_UPLOAD) return apiError(c, 413, "too_large", "That file is too large to keep.");
    if (!(await liveTwist(c, twistId))) return apiError(c, 404, "not_found", "That twist isn't here any more.");
    const form = await c.req.formData().catch(() => null);
    const parsed = fileFields.safeParse(
      form
        ? { ...Object.fromEntries([...form.entries()].filter(([, value]) => typeof value === "string")), id: fileId }
        : null,
    );
    if (!parsed.success) return apiError(c, 400, "invalid", "That file's details couldn't be read.");
    const fields = parsed.data;
    // A twist keeps a model to slice, nothing else.
    if (fields.kind !== "model") return apiError(c, 400, "invalid", "A twist keeps a model: an .stl or a plain .3mf.");
    const file = form?.get("file");
    const thumb = form?.get("thumb");
    const refused = uploadProblem(fields.kind, file, thumb, !!fields.uploaded);
    if (refused) return refuse(c, refused);
    const incomplete = await unfinishedUpload(c, fields);
    if (incomplete) return incomplete;
    const db = c.var.db;
    const existing = await db.select().from(twistFiles).where(eq(twistFiles.id, fileId)).get();
    if (existing && existing.twistId !== twistId) {
      return apiError(c, 409, "conflict", "That file belongs to another twist.");
    }
    if (!existing && (await idOfOtherFile(db, fileId, "twist"))) return apiError(c, 409, "conflict", OTHERS_FILE);
    if (c.var.via && existing && !existing.createdVia) return apiError(c, 409, "conflict", PERSONS_FILE);
    if (c.var.via) {
      const theirs = await db
        .select({ id: twistFiles.id })
        .from(twistFiles)
        .where(
          and(
            eq(twistFiles.twistId, twistId),
            isNull(twistFiles.deletedAt),
            isNull(twistFiles.createdVia),
            ne(twistFiles.id, fileId),
          ),
        )
        .get();
      if (theirs) return apiError(c, 409, "conflict", PERSONS_FILE);
    }
    const stored = file instanceof File || !!fields.uploaded;
    const hasThumb = thumb instanceof File;
    await Promise.all([
      file instanceof File
        ? c.env.PHOTOS.put(fileKey(fileId, "file"), file.stream(), {
            httpMetadata: fileMetadata(fields.kind, fields.name),
          })
        : null,
      hasThumb
        ? c.env.PHOTOS.put(fileKey(fileId, "thumb"), thumb.stream(), { httpMetadata: { contentType: thumb.type } })
        : null,
    ]);
    const values = uploadValues(fields, { stored, hasThumb }, existing);
    await db.batch([
      // The model it replaces goes the way a removed one does.
      db
        .update(twistFiles)
        .set({ deletedAt: new Date() })
        .where(and(eq(twistFiles.twistId, twistId), isNull(twistFiles.deletedAt), ne(twistFiles.id, fileId))),
      db
        .insert(twistFiles)
        .values({
          id: fileId,
          twistId,
          ...values,
          createdBy: c.var.user.id,
          createdVia: c.var.via,
          createdAt: new Date(),
        })
        .onConflictDoUpdate({ target: twistFiles.id, set: values }),
      recordChange(db, { entity: "twist", id: twistId, action: "updated", actor: c.var.actor }),
      db
        .update(twists)
        .set({ updatedAt: new Date() })
        .where(and(eq(twists.id, twistId), afterChange)),
    ]);
    const row = await db.select().from(twistFiles).where(eq(twistFiles.id, fileId)).get();
    return c.json<ItemFileResponse>({ file: toApiFile(row as NonNullable<typeof row>) }, existing ? 200 : 201);
  })

  /** Takes the model off at once; restore is the undo. */
  .delete("/:id/file/:fileId", async (c) => {
    const twistId = c.req.param("id");
    const fileId = c.req.param("fileId");
    const db = c.var.db;
    const [[row]] = await db.batch([
      db
        .update(twistFiles)
        .set({ deletedAt: new Date() })
        .where(and(eq(twistFiles.id, fileId), eq(twistFiles.twistId, twistId), isNull(twistFiles.deletedAt)))
        .returning({ id: twistFiles.id }),
      recordChange(db, { entity: "twist", id: twistId, action: "updated", actor: c.var.actor }),
    ]);
    if (!row) return apiError(c, 404, "not_found", "That file isn't here.");
    return c.body(null, 204);
  })

  .post("/:id/file/:fileId/restore", async (c) => {
    const twistId = c.req.param("id");
    const fileId = c.req.param("fileId");
    if (!(await liveTwist(c, twistId))) return apiError(c, 404, "not_found", "That twist isn't here any more.");
    const db = c.var.db;
    const [[row]] = await db.batch([
      db
        .update(twistFiles)
        .set({ deletedAt: null })
        .where(and(eq(twistFiles.id, fileId), eq(twistFiles.twistId, twistId), isNotNull(twistFiles.deletedAt)))
        .returning(),
      recordChange(db, { entity: "twist", id: twistId, action: "updated", actor: c.var.actor }),
      // One model at a time: only once the restore matched a row (the change was recorded) does the one that took its
      // place make way, so a restore that finds nothing leaves the twist's model alone.
      db
        .update(twistFiles)
        .set({ deletedAt: new Date() })
        .where(
          and(afterChange, eq(twistFiles.twistId, twistId), isNull(twistFiles.deletedAt), ne(twistFiles.id, fileId)),
        ),
    ]);
    if (!row) return apiError(c, 404, "not_found", "That file is gone for good.");
    return c.json<ItemFileResponse>({ file: toApiFile(row) });
  });

/** The answer for an upload that can't be kept (uploadProblem). */
function refuse(c: Parameters<typeof apiError>[0], refused: NonNullable<ReturnType<typeof uploadProblem>>) {
  const code = refused.status === 413 ? "too_large" : refused.status === 415 ? "unsupported" : "invalid";
  return apiError(c, refused.status, code, refused.message);
}

/** "bracket v2.gcode.3mf" as a download name, safe in a header. */
export function disposition(rawName: string): string {
  const name = cleanFileName(rawName);
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** A file's bytes never change (a new file gets a new id). */
const IMMUTABLE = "private, max-age=31536000, immutable";

/** Which table a file is in: an attempt's file, one kept with an item, or a twist's model. */
export type FileTable = "attempt" | "item" | "twist";

/**
 * A file that is there to be served or sliced: kept on a live attempt of a live item, on a live item, or on a live
 * twist. Says which table it is in and its item (or its twist), for the change feed.
 */
export async function liveFile(
  c: { var: AppEnv["Variables"] },
  id: string,
): Promise<
  | { row: AttemptFileRow | ItemFileRow | TwistFileRow; table: "attempt" | "item"; itemId: string; twistId?: undefined }
  | { row: TwistFileRow; table: "twist"; itemId: null; twistId: string }
  | undefined
> {
  const db = c.var.db;
  const [onAttempt, onItem, onTwist] = await Promise.all([
    db
      .select({ file: attemptFiles, itemId: attempts.itemId })
      .from(attemptFiles)
      .innerJoin(attempts, eq(attempts.id, attemptFiles.attemptId))
      .innerJoin(items, eq(items.id, attempts.itemId))
      .where(
        and(
          eq(attemptFiles.id, id),
          isNull(attemptFiles.deletedAt),
          isNull(attempts.deletedAt),
          isNull(items.deletedAt),
        ),
      )
      .get(),
    db
      .select({ file: itemFiles })
      .from(itemFiles)
      .innerJoin(items, eq(items.id, itemFiles.itemId))
      .where(and(eq(itemFiles.id, id), isNull(itemFiles.deletedAt), isNull(items.deletedAt)))
      .get(),
    db
      .select({ file: twistFiles })
      .from(twistFiles)
      .innerJoin(twists, eq(twists.id, twistFiles.twistId))
      .where(and(eq(twistFiles.id, id), isNull(twistFiles.deletedAt), isNull(twists.deletedAt)))
      .get(),
  ]);
  if (onAttempt) return { row: onAttempt.file, table: "attempt", itemId: onAttempt.itemId };
  if (onItem) return { row: onItem.file, table: "item", itemId: onItem.file.itemId };
  if (onTwist) return { row: onTwist.file, table: "twist", itemId: null, twistId: onTwist.file.twistId };
  return undefined;
}

/**
 * A file taken off that is still kept for its undo (it is purged after a month), for its plate's picture on the Deleted
 * page. Only the picture is served for it, never the bytes.
 */
async function removedFile(
  c: { var: AppEnv["Variables"] },
  id: string,
): Promise<AttemptFileRow | ItemFileRow | TwistFileRow | undefined> {
  const db = c.var.db;
  const [onAttempt, onItem, onTwist] = await Promise.all([
    db
      .select()
      .from(attemptFiles)
      .where(and(eq(attemptFiles.id, id), isNotNull(attemptFiles.deletedAt)))
      .get(),
    db
      .select()
      .from(itemFiles)
      .where(and(eq(itemFiles.id, id), isNotNull(itemFiles.deletedAt)))
      .get(),
    db
      .select()
      .from(twistFiles)
      .where(and(eq(twistFiles.id, id), isNotNull(twistFiles.deletedAt)))
      .get(),
  ]);
  return onAttempt ?? onItem ?? onTwist;
}

/**
 * A model's sliced file for a signed-in person: checked, not kept for long (it changes when sliced again), and one
 * packed before Dec 2 with its project settings fixed for Bambu Studio on the way (sliced-out.ts).
 */
async function slicedResponse(c: Context<AppEnv>, id: string, name: string) {
  const object = await slicedOut(c.env.PHOTOS, fileKey(id, "sliced"), c.req.header("if-none-match"));
  if (!object) return apiError(c, 404, "not_found", "That file isn't here.");
  c.header("Cache-Control", "private, no-cache");
  c.header("ETag", object.etag);
  if (!object.body) return c.body(null, 304);
  c.header("Content-Type", object.type);
  c.header("Content-Disposition", disposition(name));
  c.header("Content-Length", String(object.length));
  return c.body(object.body);
}

/** Keeps that a person took a live file of an idea or build away to print. False when there is no such file. */
async function keepDownload(c: { var: AppEnv["Variables"] }, id: string, how: SendHow): Promise<boolean> {
  const found = await liveFile(c, id);
  if (!found || found.table === "twist") return false;
  await c.var.db.insert(fileDownloads).values({
    id: crypto.randomUUID(),
    fileId: id,
    itemId: found.itemId,
    how,
    userId: c.var.user.id,
    at: new Date(),
  });
  return true;
}

/** The table a found file is in. */
function tableOf(table: FileTable) {
  return table === "attempt" ? attemptFiles : table === "item" ? itemFiles : twistFiles;
}

/**
 * What goes in the batch after a write to a found file: the change that tells the other screens (a twist's model
 * changes its twist) and the date of what holds it.
 */
function touched(
  c: { var: AppEnv["Variables"] },
  found: NonNullable<Awaited<ReturnType<typeof liveFile>>>,
  id: string,
) {
  const db = c.var.db;
  if (found.table === "twist") {
    return [
      recordChange(db, { entity: "twist", id: found.twistId, action: "updated", actor: c.var.actor }),
      db
        .update(twists)
        .set({ updatedAt: new Date() })
        .where(and(eq(twists.id, found.twistId), afterChange)),
    ] as const;
  }
  return [
    recordChange(db, { entity: "file", id, itemId: found.itemId, action: "updated", actor: c.var.actor }),
    db
      .update(items)
      .set({ updatedAt: new Date() })
      .where(and(eq(items.id, found.itemId), afterChange)),
  ] as const;
}

/**
 * /api/files/:id: the bytes, the plate's picture (`/thumb`) and a model's sliced .gcode.3mf (`/sliced`), for
 * signed-in people, while the attempt or item is there; and the sliced part's upload.
 */
export const fileRoutes = new Hono<AppEnv>()
  /**
   * A signed, short-lived link to one .3mf for Bambu Studio to fetch itself (decision 0058): the original, or a
   * model's sliced file (`part`, default the sliced one when there is one). People only.
   */
  .post("/:id/open-link", async (c) => {
    const id = c.req.param("id");
    if (!z.uuid().safeParse(id).success) return apiError(c, 400, "invalid", "That file's id isn't valid.");
    if (!canSignLinks(c.env)) {
      return apiError(
        c,
        503,
        "open_unavailable",
        "Opening in Bambu Studio needs a key on the server; see docs/deploy.md.",
      );
    }
    const body = await c.req.json().catch(() => ({}));
    const asked = z.object({ part: z.enum(["file", "sliced"]).optional() }).safeParse(body);
    if (!asked.success) return apiError(c, 400, "invalid", "part is file or sliced.");
    const part = asked.data.part ?? "sliced";
    const found = await openable(c, id, part);
    if (!found) return apiError(c, 404, "not_found", "There is no .3mf of that file to open.");
    // Bambu Studio fetches it next: the strongest sign of which build the next print belongs to (decision 0076).
    await keepDownload(c, id, "studio");
    const { token, expiresAt } = await signOpenLink(c.env, id, part);
    const url = `${new URL(c.req.url).origin}/open/${token}/${openName(cleanFileName(found.name))}`;
    return c.json<OpenLinkResponse>({ url, name: cleanFileName(found.name), expiresAt });
  })
  /**
   * A person downloaded the file (or a model's sliced file) to print it: kept a month, for which build the next print
   * belongs to (decision 0076). People only; a twist's model belongs to no build and isn't kept.
   */
  .post("/:id/downloads", async (c) => {
    const id = c.req.param("id");
    if (!z.uuid().safeParse(id).success) return apiError(c, 400, "invalid", "That file's id isn't valid.");
    if (!(await keepDownload(c, id, "download"))) return apiError(c, 404, "not_found", "That file isn't here.");
    return c.body(null, 204);
  })
  .get("/:id/:part?", async (c) => {
    const part = c.req.param("part") ?? "file";
    if (part !== "file" && part !== "thumb" && part !== "original-thumb" && part !== "sliced") {
      return apiError(c, 404, "not_found", "No such part.");
    }
    const file =
      (await liveFile(c, c.req.param("id")))?.row ??
      (part === "thumb" ? await removedFile(c, c.req.param("id")) : undefined);
    const kept =
      part === "file"
        ? file?.stored
        : part === "thumb"
          ? file?.hasThumb
          : part === "original-thumb"
            ? file?.kind === "model" && file.slice?.originalPicture === true
            : file?.kind === "model" && file.slice?.status === "sliced";
    if (!file || !kept) return apiError(c, 404, "not_found", "That file isn't here.");
    if (part === "sliced") return slicedResponse(c, file.id, slicedName(file.name));
    const object = await c.env.PHOTOS.get(fileKey(file.id, part), { onlyIf: c.req.raw.headers });
    if (!object) return apiError(c, 404, "not_found", "That file isn't here.");
    // A model's picture and sliced file change when it is sliced again: they are checked, not kept for a year.
    c.header("Cache-Control", file.kind === "model" && part !== "file" ? "private, no-cache" : IMMUTABLE);
    c.header("ETag", object.httpEtag);
    if (!("body" in object)) return c.body(null, 304);
    c.header("Content-Type", object.httpMetadata?.contentType ?? "application/octet-stream");
    if (part === "file") c.header("Content-Disposition", disposition(file.name));
    c.header("Content-Length", String(object.size));
    return c.body(object.body);
  })

  /**
   * Takes the job of slicing a model an agent added (decision 0078), for ten minutes, as a photo's resize is claimed:
   * two devices don't both slice it. `claimed: false` when another has it, or when it isn't waiting any more.
   */
  .post("/:id/read-claim", async (c) => {
    const id = c.req.param("id");
    if (!z.uuid().safeParse(id).success) return apiError(c, 400, "invalid", "That file's id isn't valid.");
    const found = await liveFile(c, id);
    if (!found) return apiError(c, 404, "not_found", "That file isn't here.");
    const { row, table } = found;
    if (row.kind !== "model" || !row.createdVia || row.slice || !row.stored) {
      return c.json<ReadClaimResponse>({ claimed: false });
    }
    const target = tableOf(table);
    const now = Date.now();
    const [claimed] = await c.var.db
      .update(target)
      .set({ readClaimedAt: new Date(now) })
      .where(
        and(
          eq(target.id, id),
          isNull(target.slice),
          or(isNull(target.readClaimedAt), lt(target.readClaimedAt, new Date(now - READ_CLAIM_MS))),
        ),
      )
      .returning({ id: target.id });
    return c.json<ReadClaimResponse>({ claimed: !!claimed });
  })

  /**
   * Multipart: `slice` (how it went, JSON), and when it was sliced the `sliced` .gcode.3mf (up to
   * MAX_SLICER_FILE_BYTES), what the reader made of it (`prefill`, `objects`, `slicer`) and the plate's `thumb`. A
   * failed slice may send its picture too. Slicing again replaces it; only a model is sliced.
   */
  .put("/:id/sliced", async (c) => {
    const id = c.req.param("id");
    if (!z.uuid().safeParse(id).success) return apiError(c, 400, "invalid", "That file's id isn't valid.");
    const length = Number(c.req.header("content-length") ?? 0);
    if (length > MAX_UPLOAD) {
      return apiError(c, 413, "too_large", "That sliced file is too large to keep.");
    }
    const found = await liveFile(c, id);
    // 404 tells the slicing job its model was removed meanwhile (or isn't saved yet: it tries again).
    if (!found) return apiError(c, 404, "not_found", "That file isn't here.");
    if (found.row.kind !== "model") return apiError(c, 409, "conflict", "Only a model is sliced.");
    const form = await c.req.formData().catch(() => null);
    const parsed = slicedFields.safeParse(
      form ? Object.fromEntries([...form.entries()].filter(([, value]) => typeof value === "string")) : null,
    );
    if (!parsed.success) return apiError(c, 400, "invalid", "That slice's details couldn't be read.");
    const fields = parsed.data;
    const sliced = form?.get("sliced");
    const thumb = form?.get("thumb");
    const original = form?.get("originalThumb");
    const done = fields.slice.status === "sliced";
    // A big sliced file came in parts first: it is in the bucket already.
    const early = done && fields.uploaded ? await c.env.PHOTOS.head(fileKey(id, "sliced")) : null;
    if (fields.uploaded && done && (!early || early.size > MAX_SLICER_FILE_BYTES)) {
      return apiError(c, 409, "upload_incomplete", "That sliced file didn't arrive whole. Send it again.");
    }
    if (done && !(sliced instanceof File) && !early) {
      return apiError(c, 400, "invalid", "A sliced model needs its file.");
    }
    if (sliced instanceof File && sliced.size > MAX_SLICER_FILE_BYTES) {
      return apiError(c, 413, "too_large", "That sliced file is too large to keep.");
    }
    if (thumb instanceof File && (thumb.size > MAX_FILE_THUMB_BYTES || !THUMB_TYPES.includes(thumb.type))) {
      return apiError(c, 415, "unsupported", "The plate's picture couldn't be kept.");
    }
    if (original instanceof File && (original.size > MAX_FILE_THUMB_BYTES || !THUMB_TYPES.includes(original.type))) {
      return apiError(c, 415, "unsupported", "The plate's picture couldn't be kept.");
    }
    const { row, table } = found;
    // A failure from a background read never takes the place of a good slice: a device that couldn't slice a model
    // another one has sliced says nothing. (A re-slice someone asked for may fail, and keeps the slice for the undo.)
    if (!done && fields.quiet && row.slice?.status === "sliced") {
      return c.json<ItemFileResponse>({ file: toApiFile(row) });
    }
    // Kept for one undo: the slice this replaces, its file and its picture.
    const previous: PreviousSlice | null | undefined =
      fields.keep === "previous" && !fields.uploaded && row.slice
        ? { slice: row.slice, prefill: row.prefill, objects: row.objects, slicer: row.slicer, hasThumb: row.hasThumb }
        : undefined;
    if (previous) {
      await Promise.all([
        copyPart(c.env.PHOTOS, id, "sliced", "previous"),
        copyPart(c.env.PHOTOS, id, "thumb", "previous-thumb"),
      ]);
    } else if (row.previousSlice) {
      // A slice made over one that isn't kept: the undo kept for the one before is no longer this one's.
      await c.env.PHOTOS.delete([fileKey(id, "previous"), fileKey(id, "previous-thumb")]);
    }
    await Promise.all([
      done && sliced instanceof File
        ? c.env.PHOTOS.put(fileKey(id, "sliced"), sliced.stream(), {
            httpMetadata: { contentType: THREEMF_TYPE, contentDisposition: disposition(slicedName(row.name)) },
          })
        : done && early
          ? null
          : c.env.PHOTOS.delete(fileKey(id, "sliced")),
      thumb instanceof File
        ? c.env.PHOTOS.put(fileKey(id, "thumb"), thumb.stream(), { httpMetadata: { contentType: thumb.type } })
        : null,
      // The picture in the model's own colours goes with this slice only: another slice has its own, or none.
      original instanceof File
        ? c.env.PHOTOS.put(fileKey(id, "original-thumb"), original.stream(), {
            httpMetadata: { contentType: original.type },
          })
        : c.env.PHOTOS.delete(fileKey(id, "original-thumb")),
    ]);
    const values = {
      slice: {
        ...fields.slice,
        ...(original instanceof File ? { originalPicture: true } : { originalPicture: undefined }),
        ...(done && sliced instanceof File ? { bytes: sliced.size } : done && early ? { bytes: early.size } : {}),
      },
      hasThumb: row.hasThumb || thumb instanceof File,
      previousSlice: previous ?? null,
      // What the sliced file says replaces what the model said (nothing); a failure leaves it.
      ...(done ? { prefill: fields.prefill ?? {}, objects: fields.objects ?? [], slicer: fields.slicer || null } : {}),
      // A project's plate that was sliced: the file is that plate of its project, and its attempts say so.
      ...(done && fields.slice.plate ? { plate: fields.slice.plate.index, plateCount: fields.slice.plate.count } : {}),
    };
    const db = c.var.db;
    const target = tableOf(table);
    // A model an agent put on an attempt: what its slice says fills in the attempt's empty fields (the time, the grams).
    const attemptId = table === "attempt" && row.createdVia && done ? (row as { attemptId?: string }).attemptId : null;
    const attempt = attemptId ? await db.select().from(attempts).where(eq(attempts.id, attemptId)).get() : undefined;
    const filled = attempt && fields.prefill ? fillSettings(attempt.settings, fields.prefill) : null;
    await db.batch([
      db.update(target).set(values).where(eq(target.id, id)),
      ...touched(c, found, id),
      ...(filled && attempt
        ? [
            db.update(attempts).set({ settings: filled, updatedAt: new Date() }).where(eq(attempts.id, attempt.id)),
            recordChange(db, {
              entity: "attempt",
              id: attempt.id,
              itemId: attempt.itemId,
              action: "updated",
              actor: c.var.actor,
            }),
          ]
        : []),
    ] as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    const updated = await db.select().from(target).where(eq(target.id, id)).get();
    return c.json<ItemFileResponse>({ file: toApiFile(updated as NonNullable<typeof updated>) });
  })

  /**
   * The slicing settings people chose for a model (decision 0047): what its next slice uses. The app sets them as
   * they change and slices in the background; null puts the defaults back. Only a model has them.
   */
  .patch("/:id", async (c) => {
    const id = c.req.param("id");
    if (!z.uuid().safeParse(id).success) return apiError(c, 400, "invalid", "That file's id isn't valid.");
    const parsed = fileChange.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "Those slicing settings couldn't be read.");
    const found = await liveFile(c, id);
    if (!found) return apiError(c, 404, "not_found", "That file isn't here.");
    if (found.row.kind !== "model") return apiError(c, 409, "conflict", "Only a model has slicing settings.");
    const db = c.var.db;
    const target = tableOf(found.table);
    await db.batch([
      db.update(target).set({ slicing: parsed.data.slicing }).where(eq(target.id, id)),
      ...touched(c, found, id),
    ]);
    const updated = await db.select().from(target).where(eq(target.id, id)).get();
    return c.json<ItemFileResponse>({ file: toApiFile(updated as NonNullable<typeof updated>) });
  })

  /**
   * Undoes a re-slice: the slice it replaced (kept with `keep=previous`) comes back, with its file, its picture and
   * the settings it was sliced with. Once: the slice it undoes isn't kept.
   */
  .post("/:id/sliced/restore", async (c) => {
    const id = c.req.param("id");
    if (!z.uuid().safeParse(id).success) return apiError(c, 400, "invalid", "That file's id isn't valid.");
    const found = await liveFile(c, id);
    if (!found) return apiError(c, 404, "not_found", "That file isn't here.");
    const previous = found.row.previousSlice;
    if (!previous) return apiError(c, 409, "conflict", "There is no slice before this one to go back to.");
    await Promise.all([
      previous.slice.status === "sliced"
        ? copyPart(c.env.PHOTOS, id, "previous", "sliced")
        : c.env.PHOTOS.delete(fileKey(id, "sliced")),
      previous.hasThumb ? copyPart(c.env.PHOTOS, id, "previous-thumb", "thumb") : null,
    ]);
    // The picture in the model's colours isn't kept for an undo: the slice that comes back has none.
    await c.env.PHOTOS.delete([fileKey(id, "previous"), fileKey(id, "previous-thumb"), fileKey(id, "original-thumb")]);
    const { originalPicture: _gone, ...restored } = previous.slice;
    const db = c.var.db;
    const target = tableOf(found.table);
    await db.batch([
      db
        .update(target)
        .set({
          slice: restored,
          prefill: previous.prefill,
          objects: previous.objects,
          slicer: previous.slicer,
          hasThumb: found.row.hasThumb || previous.hasThumb,
          // What it was sliced with is what the next slice uses again.
          ...(previous.slice.settings.slicing ? { slicing: previous.slice.settings.slicing } : {}),
          previousSlice: null,
          ...(previous.slice.status === "sliced" && previous.slice.plate
            ? { plate: previous.slice.plate.index, plateCount: previous.slice.plate.count }
            : {}),
        })
        .where(eq(target.id, id)),
      ...touched(c, found, id),
    ]);
    const updated = await db.select().from(target).where(eq(target.id, id)).get();
    return c.json<ItemFileResponse>({ file: toApiFile(updated as NonNullable<typeof updated>) });
  });

/** Copies one of a file's R2 parts to another (a slice kept for its undo, or brought back), streamed. */
async function copyPart(bucket: R2Bucket, id: string, from: FilePart, to: FilePart) {
  const object = await bucket.get(fileKey(id, from));
  if (!object) return bucket.delete(fileKey(id, to));
  await bucket.put(fileKey(id, to), object.body, { httpMetadata: object.httpMetadata });
}

/** For the OpenAPI document (worker/openapi). */
export { fileChange, fileFields, fileSlice, slicedFields };
