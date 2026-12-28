import { describe, expect, it } from "vitest";
import { attemptPhoto, bestPhoto, finalPhoto, pickCover } from "../../src/shared/cover.ts";

const photo = (id: string, attemptId: string | null, createdAt: number) => ({
  id,
  attemptId,
  createdAt,
  itemId: "i",
  position: 0,
  width: 1,
  height: 1,
  color: "#000000",
  takenAt: null,
});

const file = (id: string, createdAt: number, hasThumb = true) => ({ id, createdAt, hasThumb });

describe("bestPhoto", () => {
  const tries = [
    { id: "a1", outcome: "failed" },
    { id: "a2", outcome: "success" },
    { id: "a3", outcome: "failed" },
  ];

  it("leads with the final photo, then the latest attempt that worked, then the build's own", () => {
    const photos = [photo("p1", "a1", 1), photo("p2", "a2", 2), photo("p3", "a3", 3)];
    expect(bestPhoto(photos, tries, "p3")?.id).toBe("p3");
    expect(bestPhoto([...photos, photo("own", null, 0)], tries, "p3")?.id).toBe("p3");
    expect(bestPhoto([...photos, photo("own", null, 0)], tries, null)?.id).toBe("p2");
    expect(bestPhoto(photos, tries, null)?.id).toBe("p2");
  });

  it("takes the newest photo of the attempt that worked", () => {
    const photos = [photo("old", "a2", 1), photo("new", "a2", 5), photo("own", null, 0)];
    expect(bestPhoto(photos, tries, null)?.id).toBe("new");
  });

  it("keeps the build's own photo over failed attempts", () => {
    const photos = [photo("own", null, 0), photo("p1", "a1", 1), photo("p3", "a3", 3)];
    expect(bestPhoto(photos, tries, null)?.id).toBe("own");
  });

  it("falls back to the newest attempt photo when the one that worked has none", () => {
    expect(bestPhoto([photo("p1", "a1", 1), photo("p3", "a3", 3)], tries, null)?.id).toBe("p3");
  });

  it("is an idea's first photo", () => {
    expect(bestPhoto([photo("first", null, 2), photo("second", null, 1)], [], null)?.id).toBe("first");
  });
});

describe("the printer's camera frames (fromPrinter)", () => {
  const frame = (id: string, attemptId: string, createdAt: number) => ({
    ...photo(id, attemptId, createdAt),
    fromPrinter: true,
  });
  const a1 = { id: "a1", outcome: "success" };
  const a2 = { id: "a2", outcome: "success" };
  const failed = { id: "a1", outcome: "failed" };
  const own = [photo("own-1", null, 0), photo("own-2", null, 9)];

  // `best` leads the page, the cards and the previews; `final` is what "Finish build" picks. They choose a photo by
  // its print and its time alone, whoever took it.
  it.each([
    ["the build's own photos and a frame", [own[0], own[1], frame("f1", "a1", 1)], [a1], "f1", "f1"],
    [
      "own photos and a frame of each print",
      [own[0], frame("f1", "a1", 1), frame("f2", "a2", 2)],
      [a1, a2],
      "f2",
      "f2",
    ],
    ["a frame newer than a person's photo", [photo("taken", "a1", 1), frame("f1", "a1", 2)], [a1], "f1", "f1"],
    ["a person's photo newer than the frame", [frame("f1", "a1", 1), photo("taken", "a1", 2)], [a1], "taken", "taken"],
    [
      "several of a person's and of the printer's",
      [photo("t1", "a2", 3), photo("t2", "a2", 5), frame("f1", "a2", 2), frame("f2", "a2", 4)],
      [a1, a2],
      "t2",
      "t2",
    ],
    [
      "a person's photo of an earlier print",
      [own[0], photo("taken", "a1", 1), frame("f2", "a2", 2)],
      [a1, a2],
      "f2",
      "f2",
    ],
    ["an earlier print's photo, the latest with none", [own[0], photo("taken", "a1", 1)], [a1, a2], "own-1", "taken"],
    ["only frames", [frame("f1", "a1", 1), frame("f2", "a2", 2)], [a1, a2], "f2", "f2"],
    ["own photos and a failure's frame", [own[0], frame("f1", "a1", 1)], [failed], "own-1", "f1"],
    [
      "a failure's photo and a worked print's frame",
      [photo("nest", "a1", 5), frame("f2", "a2", 2)],
      [failed, a2],
      "f2",
      "f2",
    ],
  ])("change no pick: %s", (_, some, attempts, best, final) => {
    const photos = some.filter((one) => !!one);
    expect(bestPhoto(photos, attempts, null)?.id).toBe(best);
    expect(finalPhoto(photos, attempts)?.id).toBe(final);
    // The flag itself decides nothing.
    const unmarked = photos.map((one) => ({ ...one, fromPrinter: false }));
    expect(bestPhoto(unmarked, attempts, null)?.id).toBe(best);
    expect(finalPhoto(unmarked, attempts)?.id).toBe(final);
    // A cover somebody picked leads whatever else there is.
    for (const picked of photos) expect(bestPhoto(photos, attempts, picked.id)?.id).toBe(picked.id);
  });

  it("lead a print on the bed until somebody takes a newer photo of it", () => {
    const photos = [...own, frame("f1", "a1", 1), frame("f2", "a2", 2)];
    expect(attemptPhoto(photos, "a2")?.id).toBe("f2");
    expect(attemptPhoto([...photos, photo("taken", "a2", 3)], "a2")?.id).toBe("taken");
  });
});

const thumb = (candidate: { hasThumb: boolean }) => candidate.hasThumb;

describe("pickCover", () => {
  const base = {
    photos: [] as ReturnType<typeof photo>[],
    attempts: [] as { id: string; outcome: string | null; file: ReturnType<typeof file> | null }[],
    files: [] as ReturnType<typeof file>[],
    coverPhotoId: null,
    title: "Towel hook",
    note: "",
  };

  it("shows a photo before any plate picture", () => {
    const cover = pickCover({ ...base, photos: [photo("p", null, 1)], files: [file("f", 2)] }, thumb);
    expect(cover).toMatchObject({ kind: "photo", photo: { id: "p" } });
  });

  it("shows the newest plate picture of the build's own files and its attempts'", () => {
    const attempts = [{ id: "a", outcome: null, file: file("attempt-file", 5) }];
    const cover = pickCover({ ...base, attempts, files: [file("old", 1), file("no-thumb", 9, false)] }, thumb);
    expect(cover).toMatchObject({ kind: "plate", file: { id: "attempt-file" } });
  });

  it("puts the file on the bed first", () => {
    const cover = pickCover({ ...base, files: [file("newer", 9)] }, thumb, file("on-the-bed", 1));
    expect(cover).toMatchObject({ kind: "plate", file: { id: "on-the-bed" } });
  });

  it("falls back to the model of the twist it prints before the note card", () => {
    expect(pickCover({ ...base, twistModel: file("twist", 1) }, thumb)).toMatchObject({
      kind: "plate",
      file: { id: "twist" },
    });
    const own = pickCover({ ...base, files: [file("own", 0)], twistModel: file("twist", 9) }, thumb);
    expect(own).toMatchObject({ kind: "plate", file: { id: "own" } });
  });

  it("then to the photo that twist leads with", () => {
    const cover = pickCover({ ...base, twistPhoto: photo("twist-photo", null, 1) }, thumb);
    expect(cover).toMatchObject({ kind: "photo", photo: { id: "twist-photo" } });
  });

  it("is the note card without a picture, the title standing in for a missing note", () => {
    expect(pickCover({ ...base, note: "For the bathroom door." }, thumb)).toEqual({
      kind: "note",
      text: "For the bathroom door.",
      fromTitle: false,
    });
    expect(pickCover(base, thumb)).toEqual({ kind: "note", text: "Towel hook", fromTitle: true });
  });
});

describe("attemptPhoto", () => {
  it("is the newest photo of that print, or nothing", () => {
    const photos = [photo("a", "a1", 1), photo("b", "a1", 4), photo("c", "a2", 9), photo("own", null, 10)];
    expect(attemptPhoto(photos, "a1")?.id).toBe("b");
    expect(attemptPhoto(photos, "a3")).toBeUndefined();
  });
});
