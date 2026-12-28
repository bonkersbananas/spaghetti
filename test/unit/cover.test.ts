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

describe("the printer's camera frames", () => {
  const frame = (id: string, attemptId: string, createdAt: number) => ({
    ...photo(id, attemptId, createdAt),
    fromPrinter: true,
  });
  const tries = [
    { id: "a1", outcome: "success" },
    { id: "a2", outcome: "success" },
  ];
  const frames = [frame("f1", "a1", 1), frame("f2", "a2", 2)];

  it("never lead a build that has a photo of its own, finished or not", () => {
    const photos = [photo("own", null, 0), ...frames];
    expect(bestPhoto(photos, tries, null)?.id).toBe("own");
    expect(finalPhoto(photos, tries)).toBeUndefined();
  });

  it("give way to a photo a person took of any print that worked", () => {
    const photos = [photo("own", null, 0), photo("taken", "a1", 1), ...frames];
    expect(bestPhoto(photos, tries, null)?.id).toBe("taken");
    expect(finalPhoto(photos, tries)?.id).toBe("taken");
  });

  it("still go before a photo of a print that failed, as does the build's own photo", () => {
    const failedThenWorked = [
      { id: "a1", outcome: "failed" },
      { id: "a2", outcome: "success" },
    ];
    const photos = [photo("nest", "a1", 5), frame("f2", "a2", 2)];
    expect(finalPhoto(photos, failedThenWorked)?.id).toBe("f2");
    expect(bestPhoto(photos, failedThenWorked, null)?.id).toBe("f2");
    // With a photo of the build's own there is no final photo: it keeps the cover it has.
    expect(finalPhoto([photo("own", null, 0), ...photos], failedThenWorked)).toBeUndefined();
    expect(bestPhoto([photo("own", null, 0), ...photos], failedThenWorked, null)?.id).toBe("own");
  });

  it("give way to a photo a person took when no print worked", () => {
    const none = [
      { id: "a1", outcome: "partial" },
      { id: "a2", outcome: "failed" },
    ];
    const photos = [photo("taken", "a1", 1), frame("f2", "a2", 2)];
    expect(bestPhoto(photos, none, null)?.id).toBe("taken");
    expect(finalPhoto(photos, none)?.id).toBe("taken");
    expect(bestPhoto([frame("f1", "a1", 1), frame("f2", "a2", 2)], none, null)?.id).toBe("f2");
  });

  it("lead a print on the bed until somebody takes a newer photo of it", () => {
    const photos = [photo("own", null, 0), ...frames];
    expect(attemptPhoto(photos, "a2")?.id).toBe("f2");
    expect(attemptPhoto([...photos, photo("taken", "a2", 3)], "a2")?.id).toBe("taken");
  });

  it("lead when there is nothing else, and when someone picked one", () => {
    expect(bestPhoto(frames, tries, null)?.id).toBe("f2");
    expect(finalPhoto(frames, tries)?.id).toBe("f2");
    expect(bestPhoto([photo("own", null, 0), ...frames], tries, "f1")?.id).toBe("f1");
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
