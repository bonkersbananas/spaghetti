import { Deflate, strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  MOST_SETTINGS_BYTES,
  type Piece,
  piecesStream,
  SETTINGS_ENTRY,
  studioFile,
  studioSettingsText,
} from "../../../src/shared/slicing/studio-file.ts";
import { directoryPlace } from "../../../src/shared/slicing/zip-stream.ts";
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

  it("gives a file from our own slicer before release 43 what Studio's command line needs, and nothing else", async () => {
    // Our slicer's project settings as release 41 wrote them: no header, and none of the three keys.
    const files = unzipSync(slicedTag("now"));
    const project = settingsOf(slicedTag("now"));
    for (const key of ["printable_height", "filament_is_support", "enable_prime_tower"]) delete project[key];
    project.filament_settings_id[2] = "Bambu Support W @BBL X2D 0.4 nozzle";
    files[SETTINGS_ENTRY] = strToU8(JSON.stringify(project, null, 4));
    const stored = zipSync(files);
    expect(bambuStudioProblems(stored, { model: false })).toContainEqual(expect.stringContaining("printable_height"));
    const out = (await sent(stored)) as Uint8Array;
    expect(bambuStudioProblems(out, { model: false })).toEqual([]);
    expect(settingsOf(out)).toEqual({
      ...project,
      printable_height: "261",
      filament_is_support: ["0", "0", "1"],
      enable_prime_tower: "1",
    });
    // The G-code and every other entry are the stored bytes.
    for (const [name, bytes] of Object.entries(unzipSync(stored))) {
      if (name !== SETTINGS_ENTRY) expect(unzipSync(out)[name]).toEqual(bytes);
    }
    // One filament has no tower; keys a file has are left as they are.
    const one = studioSettingsText(
      JSON.stringify({ printer_model: "Bambu Lab X2D", filament_colour: ["#fff"], printable_height: "200" }),
    );
    expect(JSON.parse(one as string)).toMatchObject({
      printable_height: "200",
      filament_is_support: ["0"],
      enable_prime_tower: "0",
    });
  });

  it("sends new bytes and stored ranges in order", async () => {
    const stored = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const pieces: Piece[] = [{ from: 0, to: 2 }, new Uint8Array([9]), { from: 4, to: 6 }, new Uint8Array(0)];
    const stream = piecesStream(pieces, async (from, to) => new Blob([stored.slice(from, to)]).stream());
    expect([...new Uint8Array(await new Response(stream).arrayBuffer())]).toEqual([1, 2, 9, 5, 6]);
  });

  it("leaves alone a zip made to look like one whose entries or sizes can't be (sent as stored)", async () => {
    // The settings entry's directory record, to change by hand.
    const record = (zip: Uint8Array) => {
      const place = directoryPlace(zip, 0);
      if (!place) throw new Error("not a zip");
      const view = new DataView(zip.buffer, zip.byteOffset);
      let at = place.offset;
      for (;;) {
        const nameLength = view.getUint16(at + 28, true);
        const name = strFromU8(zip.subarray(at + 46, at + 46 + nameLength));
        if (name === SETTINGS_ENTRY) return { view, at, place };
        at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      }
    };
    // Its entry said to start at the directory, or past it: nothing is read from an empty or backward range.
    for (const shift of [0, 50]) {
      const zip = slicedTag().slice();
      const { view, at, place } = record(zip);
      view.setUint32(at + 42, place.offset + shift, true);
      expect(await sent(zip)).toBeNull();
    }
    // Saying it unpacks to more than may be held.
    const big = slicedTag().slice();
    const claim = record(big);
    claim.view.setUint32(claim.at + 24, MOST_SETTINGS_BYTES + 1, true);
    expect(await sent(big)).toBeNull();
    // Saying it is small and unpacking to more (5 MB of spaces, a few kB packed).
    const bomb = zipSync({ [SETTINGS_ENTRY]: strToU8(`{"name": "x",${" ".repeat(5 * 1024 * 1024)}"from": "system"}`) });
    const lie = record(bomb);
    lie.view.setUint32(lie.at + 24, 100, true);
    expect(await sent(bomb)).toBeNull();
    // A directory larger than a sliced file's ever is.
    const many: Record<string, Uint8Array> = { [SETTINGS_ENTRY]: strToU8('{"name": "x", "from": "system"}') };
    for (let i = 0; i < 16_000; i++) many[`Metadata/entry_${i}.txt`] = new Uint8Array(0);
    expect(await sent(zipSync(many))).toBeNull();
    // Too short to be a zip at all.
    expect(await sent(new Uint8Array(10))).toBeNull();
  });

  // Its own test with room to spare: building the bomb takes a moment on a slow runner.
  it("stops unpacking a zip bomb near the limit, without holding what it unpacks to", { timeout: 30_000 }, async () => {
    // A real bomb: 128 MB of spaces in a few hundred kB, its size forged small. Unpacking stops near the limit,
    // without the half GB ever being held.
    const pieces: Uint8Array[] = [];
    const deflate = new Deflate({ level: 1 }, (piece) => pieces.push(piece));
    deflate.push(strToU8('{"name": "x",'));
    const spaces = new Uint8Array(1024 * 1024).fill(0x20);
    for (let i = 0; i < 128; i++) deflate.push(spaces);
    deflate.push(strToU8('"from": "system"}'), true);
    const packed = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
    let filled = 0;
    for (const piece of pieces) {
      packed.set(piece, filled);
      filled += piece.length;
    }
    // One deflated entry, by hand: its unpacked size said to be 100 bytes.
    const name = strToU8(SETTINGS_ENTRY);
    const zip = new Uint8Array(30 + name.length + packed.length + 46 + name.length + 22);
    const z = new DataView(zip.buffer);
    z.setUint32(0, 0x04034b50, true);
    z.setUint16(8, 8, true);
    z.setUint32(18, packed.length, true);
    z.setUint32(22, 100, true);
    z.setUint16(26, name.length, true);
    zip.set(name, 30);
    zip.set(packed, 30 + name.length);
    const dir = 30 + name.length + packed.length;
    z.setUint32(dir, 0x02014b50, true);
    z.setUint16(dir + 10, 8, true);
    z.setUint32(dir + 20, packed.length, true);
    z.setUint32(dir + 24, 100, true);
    z.setUint16(dir + 28, name.length, true);
    z.setUint32(dir + 42, 0, true);
    zip.set(name, dir + 46);
    const eocd = dir + 46 + name.length;
    z.setUint32(eocd, 0x06054b50, true);
    z.setUint16(eocd + 8, 1, true);
    z.setUint16(eocd + 10, 1, true);
    z.setUint32(eocd + 12, 46 + name.length, true);
    z.setUint32(eocd + 16, dir, true);
    const before = process.memoryUsage().rss;
    expect(await studioFile(zip.length, async (from, to) => zip.slice(from, to))).toBeNull();
    expect(process.memoryUsage().rss - before).toBeLessThan(64 * 1024 * 1024);
  });
});
