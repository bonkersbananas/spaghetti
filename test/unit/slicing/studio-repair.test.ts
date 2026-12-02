import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { type Piece, piecesStream, studioFile, studioSettingsText } from "../../../src/shared/slicing/studio-file.ts";
import { slicedTag } from "../../fixtures/models/sliced-before-fix.ts";
import { bambuStudioProblems } from "./bambu-rules.ts";

/** What the Worker sends for stored bytes: the pieces put together, each stored range read when its turn comes. */
async function sent(stored: Uint8Array): Promise<Uint8Array | null> {
  const reads: [number, number][] = [];
  const fixed = await studioFile(stored.length, async (from, to) => {
    reads.push([from, to]);
    return stored.slice(from, to);
  });
  if (!fixed) return null;
  // The G-code isn't read to decide: only the directory at the end and the settings entry.
  expect(reads.reduce((sum, [from, to]) => sum + to - from, 0)).toBeLessThan(stored.length / 2);
  const stream = piecesStream(fixed.pieces, async (from, to) => new Blob([stored.slice(from, to)]).stream());
  const out = new Uint8Array(await new Response(stream).arrayBuffer());
  expect(out.length).toBe(fixed.length);
  return out;
}

const settingsOf = (zip: Uint8Array) =>
  JSON.parse(strFromU8(unzipSync(zip)["Metadata/project_settings.config"] ?? new Uint8Array()));

describe("a sliced file packed before Dec 2, sent to Bambu Studio", () => {
  it("stops Studio's reader as it is stored", () => {
    expect(bambuStudioProblems(slicedTag(), { model: false })).toEqual([
      expect.stringContaining("filament_id stops Studio's reader"),
    ]);
  });

  it("goes out with Studio's header, read whole, and every other entry the stored bytes", async () => {
    const stored = slicedTag();
    const out = (await sent(stored)) as Uint8Array;
    expect(bambuStudioProblems(out, { model: false })).toEqual([]);
    const before = unzipSync(stored);
    const after = unzipSync(out);
    expect(Object.keys(after)).toEqual(Object.keys(before));
    for (const name of Object.keys(before)) {
      if (name !== "Metadata/project_settings.config") expect(after[name]).toEqual(before[name]);
    }
    const settings = settingsOf(out);
    expect(settings).toMatchObject({
      version: "02.08.01.55",
      name: "project_settings",
      from: "project",
      printer_settings_id: "Bambu Lab X2D 0.4 nozzle",
      wipe_tower_x: ["211"],
      wipe_tower_y: ["196"],
      filament_ids: ["GFA06", "GFA19", "GFL99"],
    });
    for (const key of ["filament_id", "type"]) expect(settings).not.toHaveProperty(key);
    // The same stored file always comes out as the same bytes (the download's ETag says so).
    expect(await sent(stored)).toEqual(out);
    // What it sends is what today's packer writes.
    expect(settings).toEqual(settingsOf(slicedTag("now")));
  });

  it("leaves alone a file packed now, our own slicer's (no header), and what isn't a zip", async () => {
    expect(await sent(slicedTag("now"))).toBeNull();
    expect(studioSettingsText(JSON.stringify({ printer_settings_id: "Bambu Lab X2D 0.4 nozzle" }))).toBeNull();
    expect(studioSettingsText("not json")).toBeNull();
    expect(await sent(new TextEncoder().encode("G28\nG1 X10\n"))).toBeNull();
  });

  it("sends new bytes and stored ranges in order", async () => {
    const stored = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const pieces: Piece[] = [{ from: 0, to: 2 }, new Uint8Array([9]), { from: 4, to: 6 }, new Uint8Array(0)];
    const stream = piecesStream(pieces, async (from, to) => new Blob([stored.slice(from, to)]).stream());
    expect([...new Uint8Array(await new Response(stream).arrayBuffer())]).toEqual([1, 2, 9, 5, 6]);
  });
});
