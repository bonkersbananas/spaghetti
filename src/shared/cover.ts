/**
 * The one rule for which photo a thing leads with, on its page and everywhere it shows a picture (cards, Today,
 * the Journal's Now, the sidebar, link previews): the browser (client `lib/previews.ts` coverOf) and the Worker
 * (`worker/previews.ts`, what a shared link unfurls with) both pick it here, so they never disagree.
 *
 * 1. the build's final photo (`coverPhotoId`, set when it is done);
 * 2. else the newest photo a person took of the latest attempt that worked and has one (decision 0088);
 * 3. else its own first photo (an idea's, kept when it was started);
 * 4. else the printer's camera frame of the latest attempt that worked;
 * 5. else the newest photo of any attempt.
 *
 * The printer's own frame (`fromPrinter`) is a dim record of the bed: it leads a print on the bed, and a build with
 * nothing better, never one that has a picture somebody chose.
 *
 * An idea has only its own photos, so this is simply its first one. Without any photo a thing shows its newest plate
 * picture, then its note card (`pickCover`).
 */

interface CoverPhoto {
  id: string;
  attemptId: string | null;
  createdAt: number;
  /** A frame from the printer's camera, not a photo a person took. */
  fromPrinter?: boolean;
}

const newest = <P extends CoverPhoto>(photos: readonly P[]) =>
  photos.reduce<P | undefined>((best, photo) => (!best || photo.createdAt > best.createdAt ? photo : best), undefined);

/**
 * The best photo, from photos in their order (`position`) and the attempts oldest first. Photos of deleted attempts
 * must already be left out.
 */
export function bestPhoto<P extends CoverPhoto>(
  photos: readonly P[],
  attempts: readonly { id: string; outcome: string | null }[],
  coverPhotoId: string | null | undefined,
): P | undefined {
  const cover = coverPhotoId ? photos.find((photo) => photo.id === coverPhotoId) : undefined;
  if (cover) return cover;
  return (
    newestOfWorked(
      photos.filter((photo) => !photo.fromPrinter),
      attempts,
    ) ??
    photos.find((photo) => !photo.attemptId) ??
    finalPhoto(photos, attempts)
  );
}

/** The newest of these photos that shows the latest attempt that worked and has one of them. */
function newestOfWorked<P extends CoverPhoto>(
  photos: readonly P[],
  attempts: readonly { id: string; outcome: string | null }[],
): P | undefined {
  const pictured = new Set(photos.map((photo) => photo.attemptId));
  const worked = attempts.findLast((attempt) => attempt.outcome === "success" && pictured.has(attempt.id));
  return worked && newest(photos.filter((photo) => photo.attemptId === worked.id));
}

/** The newest photo of one print (the printer's camera frame, or one a person took): a bed card's own picture. */
export function attemptPhoto<P extends CoverPhoto>(photos: readonly P[], attemptId: string): P | undefined {
  return newest(photos.filter((photo) => photo.attemptId === attemptId));
}

/**
 * A done build's final photo: the newest photo of the latest attempt that worked, else the newest of any attempt. A
 * photo a person took comes before the printer's frames; with only frames beside photos of the build's own there is
 * none, and the build keeps the cover it has.
 */
export function finalPhoto<P extends CoverPhoto>(
  photos: readonly P[],
  attempts: readonly { id: string; outcome: string | null }[],
): P | undefined {
  const prints = photos.filter((photo) => photo.attemptId);
  const taken = prints.filter((photo) => !photo.fromPrinter);
  const own = photos.find((photo) => !photo.attemptId);
  if (!taken.length && prints.length && own) return undefined;
  const pool = taken.length ? taken : prints;
  return newestOfWorked(pool, attempts) ?? newest(pool) ?? own;
}

/**
 * What a thing shows where its picture goes:
 *
 * 1. `photo`: the best photo (`bestPhoto`);
 * 2. else `plate`: the newest plate picture of its files (its own, or an attempt's; `file` first when it has one),
 *    else the model of the twist it prints: a render shown whole on the render ground and labeled "From the model"
 *    where there is room, so nobody takes it for the result;
 *    A build that prints a twist with no model shows the photo the twist leads with.
 * 3. else `note`: the note card, the note on an index card; the title stands in for a missing note (`fromTitle`), so
 *    whoever shows it leaves the title out and doesn't say it twice.
 */
export type Cover<P, F> =
  { kind: "photo"; photo: P } | { kind: "plate"; file: F } | { kind: "note"; text: string; fromTitle: boolean };

interface CoverFile {
  id: string;
  hasThumb: boolean;
  createdAt: number;
}

/** An idea or build: as the app's lists hold it, or as the journal sends it. */
export interface Coverable<P extends CoverPhoto, F extends CoverFile> {
  photos: readonly P[];
  /** Oldest first. */
  attempts: readonly { id: string; outcome: string | null; file: F | null }[];
  coverPhotoId?: string | null;
  files?: readonly F[];
  /** The model of the twist a build prints, then the photo that twist leads with: its last resorts before the note. */
  twistModel?: F | null;
  twistPhoto?: P | null;
  title: string | null;
  note: string;
}

/** `hasPicture` says whether a file's plate picture can be shown; `file` goes first (the plate on the bed). */
export function pickCover<P extends CoverPhoto, F extends CoverFile>(
  item: Coverable<P, F>,
  hasPicture: (file: F) => boolean,
  file?: F | null,
): Cover<P, F> {
  const photo = bestPhoto(item.photos, item.attempts, item.coverPhotoId);
  if (photo) return { kind: "photo", photo };
  const twist = item.twistModel && hasPicture(item.twistModel) ? item.twistModel : undefined;
  const plate = file && hasPicture(file) ? file : (newestPictured(item, hasPicture) ?? twist);
  if (plate) return { kind: "plate", file: plate };
  if (item.twistPhoto) return { kind: "photo", photo: item.twistPhoto };
  const note = item.note.trim();
  return note
    ? { kind: "note", text: note, fromTitle: false }
    : { kind: "note", text: item.title ?? "", fromTitle: true };
}

/** The newest of a thing's files (its own and its attempts') with a plate picture. */
export function newestPictured<F extends CoverFile>(
  item: { files?: readonly F[]; attempts: readonly { file: F | null }[] },
  hasPicture: (file: F) => boolean,
): F | undefined {
  let newest: F | undefined;
  const consider = (file: F | null | undefined) => {
    if (file && hasPicture(file) && (!newest || file.createdAt >= newest.createdAt)) newest = file;
  };
  for (const file of item.files ?? []) consider(file);
  for (const attempt of item.attempts) consider(attempt.file);
  return newest;
}
