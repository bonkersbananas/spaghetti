import { z } from "zod";
import { AGENT_SCOPES } from "../../shared/agents.ts";
import { OUTCOMES } from "../../shared/attempts.ts";
import { CHANGE_ACTIONS, CHANGE_ACTOR_KINDS, CHANGE_ENTITIES } from "../../shared/changes.ts";
import { LABEL_FIELDS } from "../../shared/label-read.ts";
import { DELIVERY_STATUSES, WEBHOOK_KINDS } from "../../shared/webhooks.ts";
import { settings } from "../routes/attempts.ts";
import { fileSlice } from "../routes/files.ts";
import { slicingSettingsShape } from "../slicing-schema.ts";

/**
 * What the API answers, as zod schemas, for the OpenAPI document. The requests are described by the schemas the
 * routes validate with; the answers are plain objects built by the routes, so these are written to match the
 * types in shared/ (and test/worker/openapi.test.ts checks real answers against them, so they can't drift).
 * Nested detail that is long and rarely needed (an attempt's settings) is described once, loosely.
 */

const epoch = z.number().int().describe("Epoch milliseconds.");
const id = z.string().describe("A UUID.");

export const ApiError = z
  .object({
    error: z.object({
      code: z.string().describe("Stable, for code to branch on."),
      message: z.string().describe("A plain sentence."),
    }),
  })
  .meta({ id: "Error", description: "Every refusal looks like this." });

export const Ok = z.object({ ok: z.literal(true) }).meta({ id: "Ok" });

export const Person = z
  .object({
    id,
    username: z.string(),
    name: z.string(),
    color: z.string(),
    photoUrl: z.string().nullable().describe("Their picture, versioned, or null for initials."),
  })
  .meta({ id: "Person" });

export const Wishlist = z
  .object({
    personId: id,
    private: z.boolean().describe("Kept to themselves; someone else's private list comes with no entries."),
    entries: z
      .array(z.object({ itemId: id, position: z.number().int().describe("1 is the top."), addedAt: z.number() }))
      .describe("Top first; ideas only."),
  })
  .meta({ id: "Wishlist" });

export const Photo = z
  .object({
    id,
    itemId: id,
    position: z.number().int(),
    width: z.number().int(),
    height: z.number().int(),
    color: z.string().describe("Average color, #rrggbb."),
    takenAt: epoch.nullable(),
    attemptId: id.nullable(),
    needsResize: z.boolean(),
    fromPrinter: z.boolean().optional().describe("A frame from the printer's own camera, sent by the printer bridge."),
    createdBy: id,
    createdAt: epoch,
  })
  .meta({ id: "Photo", description: "Its pixels are at /api/photos/{id}/large and /thumb." });

const Part = z
  .object({
    id,
    itemId: id,
    name: z.string(),
    quantity: z.number().int(),
    position: z.number().int(),
    photoId: id.nullable(),
    createdAt: epoch,
    updatedAt: epoch,
  })
  .meta({ id: "Part" });

export const AttemptFile = z
  .object({
    id,
    name: z.string(),
    size: z.number().int(),
    stored: z.boolean(),
    hasThumb: z.boolean(),
    plate: z.number().int(),
    plateCount: z.number().int(),
    slicer: z.string().nullable(),
    prefill: settings,
    objects: z.array(z.string()),
    kind: z
      .enum(["slicer", "model"])
      .describe(
        "slicer: a slicer's own .3mf or .gcode.3mf. model: an .stl or plain .3mf that the app slices in the browser; the file is the original, and the sliced .gcode.3mf is GET /files/{id}/sliced once slice.status is sliced.",
      ),
    slice: fileSlice
      .nullable()
      .describe(
        "A model's slicing: how it was sliced (printer, process and filament presets, layer height, supports, scale, the engine's release and OrcaSlicer's version, and `settings.slicing`, the settings in people's words) or why it couldn't be (problem). Null until it is sliced or fails.",
      ),
    slicing: slicingSettingsShape
      .nullable()
      .optional()
      .describe(
        "The slicing settings people chose for a model, what its next slice uses (PATCH /files/{id}); null until someone changed one.",
      ),
    previous: z
      .object({
        slice: fileSlice,
        prefill: settings,
        objects: z.array(z.string()),
        slicer: z.string().nullable(),
        hasThumb: z.boolean(),
      })
      .nullable()
      .optional()
      .describe("The slice a re-slice replaced, kept for one undo (POST /files/{id}/sliced/restore)."),
    createdVia: z
      .string()
      .nullable()
      .optional()
      .describe(
        'The agent that added it ("Claude for Alex"), if any. A model an agent added has no slice until the next browser that opens the app slices it.',
      ),
    createdAt: epoch,
  })
  .meta({ id: "AttemptFile" });

export const Attempt = z
  .object({
    id,
    itemId: id,
    outcome: z.enum(OUTCOMES).nullable().describe("Null while it is still printing."),
    printedAt: epoch,
    finishedAt: epoch.nullable(),
    endedAt: epoch.nullable().describe("When the printer bridge saw the print stop."),
    suggestedFailureTag: z.string().nullable(),
    photoRead: z
      .looseObject({})
      .nullable()
      .describe("What Claude made of the attempt's photo; only ever a suggestion."),
    coach: z
      .looseObject({})
      .nullable()
      .describe("What Claude suggests trying next after a Partly or Spaghetti answer; only ever suggestions."),
    note: z.string(),
    failureTags: z.array(z.string()),
    successNotes: z.array(z.string()),
    settings,
    parts: z.array(z.object({ partId: id, count: z.number().int() })),
    changes: z.array(z.looseObject({})).describe("What changed since the attempt before it."),
    file: AttemptFile.nullable(),
    createdBy: id,
    createdVia: id.nullable().describe("The agent it was logged through."),
    finishedBy: id.nullable(),
    finishedVia: id.nullable(),
    fromPrinter: z
      .boolean()
      .optional()
      .describe(
        "The printer bridge recorded it: the printer's print, not that of `createdBy`, who paired the bridge (decision 0076).",
      ),
    startedBy: id
      .nullable()
      .optional()
      .describe("Who started a print from the printer, as a person said afterwards; null until then."),
    createdAt: epoch,
    updatedAt: epoch,
    print: z
      .object({
        name: z.string().nullable().describe("The job's name as the printer said it."),
        plate: z.number().int().nullable().optional().describe("The plate of the file it printed, when known."),
        placed: z.enum(["matched", "new"]),
        reasons: z.array(z.looseObject({})).describe("Why it was put in the build it is in."),
        asking: z.boolean().describe('Still asks "which build is this?"'),
        ownItemId: id.describe("The build the printer made for it."),
      })
      .nullable()
      .optional()
      .describe("How the printer bridge placed a print it filed (decision 0076)."),
    moved: z
      .object({ fromItemId: id, fromTitle: z.string().nullable(), by: id, via: id.nullable(), at: epoch })
      .nullable()
      .optional()
      .describe("The last time someone moved it here from another build."),
  })
  .meta({ id: "Attempt" });

export const Reaction = z
  .object({ kind: z.string().describe("The emoji."), userId: id.describe("Who gave it."), at: epoch })
  .meta({ id: "Reaction", description: "One person's reaction to an idea, build or comment." });

export const Item = z
  .object({
    id,
    stage: z.enum(["idea", "building", "done", "shelved"]),
    title: z.string().nullable(),
    note: z.string(),
    createdBy: id,
    createdVia: id.nullable().describe("The agent it was captured through."),
    fromPrinter: z.boolean().optional().describe("A build the printer made for a print (decision 0076)."),
    createdAt: epoch,
    updatedAt: epoch,
    startedAt: epoch.nullable(),
    finishedAt: epoch.nullable(),
    coverPhotoId: id.nullable(),
    upNext: z.number().int().nullable(),
    archivedAt: epoch.nullable().optional().describe("When the idea was archived (decision 0094), or null."),
    archivedBy: id.nullable().optional().describe("Who archived it."),
    forWhom: z.string().nullable(),
    twistId: z.string().nullable(),
    parts: z.array(Part),
    photos: z.array(Photo),
    attempts: z.array(Attempt),
    draft: z.looseObject({}).nullable().describe("Claude's draft from a model page, while there is one."),
    reactions: z.array(Reaction).describe("Who reacted, and how, oldest first."),
    tags: z
      .array(z.string())
      .describe("Its tags (decision 0100): short words to narrow the inbox by, as first typed, in the order added."),
    tagOffers: z
      .array(z.object({ label: z.string(), why: z.string().nullable() }))
      .describe("Claude's tag offers from its photos still standing (decision 0101)."),
    dismissedTags: z.array(z.string()).describe("Tags (lower case) dismissed on it: never offered again there."),
    files: z.array(AttemptFile).describe("Slicer files kept with the idea (and its build), oldest first."),
    twistModel: AttemptFile.nullable()
      .optional()
      .describe(
        "The model of the twist this build prints, while the twist is live: its cover without a photo or file.",
      ),
    twistPhoto: Photo.nullable()
      .optional()
      .describe("The photo that twist leads with, while its idea has it: the cover's next fallback."),
    claudeTitle: z
      .string()
      .nullable()
      .optional()
      .describe("The title Claude gave an idea saved without one; the title is still Claude's while it says this."),
    linkTitle: z
      .string()
      .nullable()
      .optional()
      .describe(
        "What the link an untitled idea's note starts with is called (its page's title once read, else its address's words).",
      ),
    modelTime: z
      .object({ minutes: z.number(), from: z.boolean() })
      .nullable()
      .optional()
      .describe(
        "MakerWorld's own print-time prediction for the model the note's first link names, in minutes (from: its profiles differ, the shortest is given).",
      ),
    titleJob: z
      .object({
        status: z.enum(["naming", "done"]),
        since: epoch,
      })
      .nullable()
      .optional()
      .describe("An untitled idea's naming by Claude: naming while it works on the title, done once it ran."),
  })
  .meta({ id: "Item", description: "An idea, or a build (an idea that is being printed)." });

export const Change = z
  .object({
    seq: z.number().int().describe("Position in the feed: the cursor."),
    entity: z.enum(CHANGE_ENTITIES),
    id: z.string().describe('The thing\'s id (a slot\'s name, "x2d" for the printer, "<kind>:<slug>" for a tag).'),
    itemId: id.nullable().describe("The idea or build it belongs to."),
    action: z.enum(CHANGE_ACTIONS),
    actor: z.object({ kind: z.enum(CHANGE_ACTOR_KINDS), id: z.string() }),
    at: epoch,
  })
  .meta({ id: "Change" });

export const ChangesResponse = z
  .object({
    changes: z.array(Change),
    cursor: z.number().int(),
    more: z.boolean().describe("Ask again with the new cursor."),
    reset: z.boolean().describe("The cursor couldn't be followed: treat everything as changed."),
  })
  .meta({ id: "ChangesResponse" });

export const Spool = z
  .object({
    id,
    material: z.string(),
    brand: z.string().nullable(),
    colorName: z.string().nullable(),
    colorHex: z.string().nullable().describe("Null for a dual- or tri-colour spool: see colors."),
    colors: z.array(z.string()).nullable().describe("Two or three #rrggbb for a multi-colour spool, else null."),
    line: z.string().nullable().describe("The product line before the material: PolyTerra, Panchroma."),
    finish: z.string().nullable(),
    remaining: z.string().describe("The level: derived from the grams when there are gram data."),
    netGrams: z.number().int().nullable(),
    tareGrams: z.number().int().nullable(),
    gramsLeft: z.number().nullable(),
    gramsApproximate: z.boolean(),
    weighedAt: epoch.nullable(),
    note: z.string(),
    driedAt: epoch.nullable(),
    photo: z.object({ id, width: z.number(), height: z.number(), color: z.string() }).nullable(),
    slot: z.string().nullable().describe('"A1" to "D4", "Ext", or null.'),
    trayUuid: z.string().nullable(),
    diameterMm: z.number().nullable(),
    nozzleTempMin: z.number().int().nullable(),
    nozzleTempMax: z.number().int().nullable(),
    bedTempMin: z.number().int().nullable(),
    bedTempMax: z.number().int().nullable(),
    dryTempC: z.number().int().nullable(),
    dryHours: z.number().int().nullable(),
    productCode: z.string().nullable().describe("Bambu's RFID or product code, when a label printed one."),
    fromLabel: z
      .array(z.enum(LABEL_FIELDS))
      .describe("The fields Claude filled in from a label photo that nobody has edited since."),
    labelRead: z
      .object({
        status: z.enum(["reading", "multiple", "unreadable", "failed", "cap"]),
        photoId: id,
        spools: z.array(z.record(z.string(), z.unknown())).describe("The spools found, for status `multiple`."),
      })
      .nullable()
      .describe("A label read going on, waiting for a tap, or that found nothing; null otherwise."),
    createdBy: id,
    createdAt: epoch,
    updatedAt: epoch,
  })
  .meta({ id: "Spool" });

const AgentToken = z
  .object({
    id,
    prefix: z.string().describe("The start of the token, for telling tokens apart."),
    scopes: z.array(z.enum(AGENT_SCOPES)),
    createdAt: epoch,
    lastUsedAt: epoch.nullable(),
    revokedAt: epoch.nullable(),
  })
  .meta({ id: "AgentToken" });

export const Agent = z
  .object({
    id,
    name: z.string(),
    ownerId: id,
    createdAt: epoch,
    tokens: z.array(AgentToken),
    connection: z
      .object({
        app: z.string(),
        scopes: z.array(z.enum(AGENT_SCOPES)),
        connected: z.boolean(),
        connectedAt: epoch,
        lastUsedAt: epoch.nullable(),
      })
      .nullable()
      .describe("Set for an app connected by OAuth (its short-lived tokens are not listed)."),
    printer: z
      .boolean()
      .optional()
      .describe("The printer bridge's agent: what it records is the printer's, not its owner's (decision 0076)."),
  })
  .meta({ id: "Agent", description: "Tokens are listed only for their owner." });

export const NewToken = z
  .object({ agent: Agent, tokenId: id, token: z.string().describe("Shown once; only a hash is kept.") })
  .meta({ id: "NewToken" });

export const Webhook = z
  .object({
    id,
    url: z.string(),
    kinds: z.array(z.enum(WEBHOOK_KINDS)),
    agentId: id.nullable(),
    secretPrefix: z.string(),
    state: z.enum(["active", "failing"]),
    lastError: z.string().nullable(),
    lastErrorAt: epoch.nullable(),
    lastDeliveredAt: epoch.nullable(),
    createdAt: epoch,
  })
  .meta({ id: "Webhook", description: "Never carries the secret." });

export const Delivery = z
  .object({
    id,
    webhookId: id,
    seq: z.number().int().nullable().describe("The change's cursor; null for a test event."),
    test: z.boolean(),
    entity: z.enum(CHANGE_ENTITIES),
    action: z.enum(CHANGE_ACTIONS),
    status: z.enum(DELIVERY_STATUSES),
    attempts: z.number().int(),
    httpStatus: z.number().int().nullable(),
    error: z.string().nullable(),
    nextAt: epoch.nullable(),
    createdAt: epoch,
    lastAttemptAt: epoch.nullable(),
  })
  .meta({ id: "Delivery" });

export const WebhookPayload = z
  .object({
    deliveryId: id.describe("The same across retries: dedupe on it."),
    webhookId: id,
    test: z.boolean(),
    changes: z.array(Change).length(1),
    cursor: z.number().int().describe("The change's seq."),
    more: z.literal(false),
    reset: z.literal(false),
  })
  .meta({
    id: "WebhookPayload",
    description: "What a webhook receives: the change feed's own shape, one change at a time.",
  });

/** An answer whose top-level keys are known and whose insides are described in docs/api.md. */
export const loose = (description: string, shape: Record<string, z.ZodType> = {}) =>
  z.looseObject(shape).meta({ description });

export const list = <T extends z.ZodType>(key: string, of: T) => z.object({ [key]: z.array(of) });
export const one = <T extends z.ZodType>(key: string, of: T) => z.object({ [key]: of });
