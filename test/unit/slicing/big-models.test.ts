import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { platesProject } from "../../../e2e/fixtures/model-3mf.ts";
import { boundsOf } from "../../../src/shared/slicing/arrange.ts";
import { PHONE_MOST_TRIANGLES, phoneLimit, stlTriangles } from "../../../src/shared/slicing/model-weight.ts";
import { readModel3mf, readOwnPicture } from "../../../src/shared/slicing/model3mf.ts";
import { inflateEntry, inflateWhole, listZip, listZipBlob } from "../../../src/shared/slicing/zip-stream.ts";

/**
 * Big models (December 1, 2026: a 17 MB 3MF took an iPhone's idea page down): the zip is gone through from its
 * directory, its geometry read a piece at a time, and a phone doesn't take on more triangles than it can slice.
 */

/** A sphere of `rings` × `around` quads (two triangles each), the XML a slicer writes, painted where `paint` says. */
function sphere(rings: number, around: number, paint?: (triangle: number) => string | undefined) {
  const vertices: string[] = [];
  for (let i = 0; i <= rings; i++) {
    const theta = (Math.PI * i) / rings;
    for (let j = 0; j < around; j++) {
      const phi = (2 * Math.PI * j) / around;
      const x = 20 * Math.sin(theta) * Math.cos(phi) + 50;
      const y = 20 * Math.sin(theta) * Math.sin(phi) + 50;
      const z = 20 * Math.cos(theta) + 20;
      vertices.push(`<vertex x="${x.toFixed(6)}" y="${y.toFixed(6)}" z="${z.toFixed(6)}"/>`);
    }
  }
  const triangles: string[] = [];
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < around; j++) {
      const a = i * around + j;
      const b = i * around + ((j + 1) % around);
      for (const [v1, v2, v3] of [
        [a, a + around, b],
        [b, a + around, b + around],
      ]) {
        const code = paint?.(triangles.length);
        triangles.push(`<triangle v1="${v1}" v2="${v2}" v3="${v3}"${code ? ` paint_color="${code}"` : ""}/>`);
      }
    }
  }
  return {
    count: triangles.length,
    xml: `<?xml version="1.0"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<resources><object id="1" type="model" name="Ball"><mesh>
<vertices>
${vertices.join("\n")}
</vertices>
<triangles>
${triangles.join("\n")}
</triangles>
</mesh></object></resources>
<build><item objectid="1"/></build>
</model>`,
  };
}

const zipOf = (files: Record<string, string>, level: 0 | 6 = 6) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])), { level });

describe("the zip's directory", () => {
  const files = { "3D/3dmodel.model": "x".repeat(300_000), "Metadata/plate_1.png": "png", "[Content_Types].xml": "t" };

  it("lists every entry with its sizes, from the bytes or from a Blob's end alone", async () => {
    const bytes = zipOf(files);
    const listed = listZip(bytes);
    expect(listed?.map((entry) => [entry.name, entry.size])).toEqual([
      ["3D/3dmodel.model", 300_000],
      ["Metadata/plate_1.png", 3],
      ["[Content_Types].xml", 1],
    ]);
    // Compressed, the model is far smaller than it unpacks to.
    expect(listed?.[0]?.compressed).toBeLessThan(10_000);
    expect(await listZipBlob(new Blob([bytes as BlobPart]))).toEqual(listed);
  });

  it("unpacks an entry a piece at a time, deflated or stored, to the same bytes", () => {
    for (const level of [6, 0] as const) {
      const bytes = zipOf(files, level);
      const entry = listZip(bytes)?.[0];
      if (!entry) throw new Error("not listed");
      const pieces: Uint8Array[] = [];
      inflateEntry(bytes, entry, (piece) => pieces.push(piece.slice()));
      expect(pieces.reduce((total, piece) => total + piece.length, 0)).toBe(300_000);
      expect(inflateWhole(bytes, entry, 1_000_000)).toEqual(unzipSync(bytes)["3D/3dmodel.model"]);
      // Past the limit: not unpacked at all.
      expect(inflateWhole(bytes, entry, 1000)).toBeUndefined();
    }
  });

  it("says a file that isn't a zip isn't one", async () => {
    expect(listZip(strToU8("solid cube\nendsolid"))).toBeNull();
    expect(await listZipBlob(new Blob(["not a zip at all"]))).toBeNull();
  });
});

describe("a big model's geometry", () => {
  it("reads a mesh of many pieces the same as one read whole, painted triangles too", () => {
    // About 5 MB of XML: many pieces of the unpacked stream, tags cut across their edges.
    const ball = sphere(150, 200, (triangle) => (triangle % 997 === 0 ? "4" : undefined));
    for (const level of [6, 0] as const) {
      const read = readModel3mf(zipOf({ "3D/3dmodel.model": ball.xml }, level));
      if (typeof read === "string") throw new Error(read);
      const [object] = read.objects;
      expect(object?.name).toBe("Ball");
      expect((object?.positions.length ?? 0) / 9).toBe(ball.count);
      const box = boundsOf(object?.positions ?? new Float32Array());
      expect(box.min.map((value) => Math.round(value))).toEqual([30, 30, 0]);
      expect(box.max.map((value) => Math.round(value))).toEqual([70, 70, 40]);
    }
  });

  it("stops reading past the most triangles it is given, and says the model is too detailed", () => {
    const ball = sphere(40, 50);
    const bytes = zipOf({ "3D/3dmodel.model": ball.xml });
    expect(readModel3mf(bytes, { most: ball.count - 1 })).toBe("too-detailed");
    const read = readModel3mf(bytes, { most: ball.count });
    if (typeof read === "string") throw new Error(read);
    expect((read.objects[0]?.positions.length ?? 0) / 9).toBe(ball.count);
  });
});

describe("a project's plates", () => {
  it("holds the limit to the plate asked for, not to every plate together", () => {
    // Three plates of one 12-triangle bin each: 36 in the file.
    const bytes = platesProject(3);
    for (const plate of [1, 2, 3]) {
      const read = readModel3mf(bytes, { plate, most: 12 });
      if (typeof read === "string") throw new Error(read);
      expect(read.plate).toBe(plate);
      expect(read.plates.map((each) => each.height > 0)).toEqual([true, true, true]);
    }
    expect(readModel3mf(bytes, { plate: 2, most: 11 })).toBe("too-detailed");
    // Past four times the limit in the whole file, reading stops whatever the plate.
    expect(readModel3mf(bytes, { plate: 1, most: 8 })).toBe("too-detailed");
  });
});

describe("a model's own picture", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const withFiles = (files: Record<string, Uint8Array>) =>
    zipSync({ "3D/3dmodel.model": strToU8(sphere(4, 6).xml), ...files });

  it("is a project's first plate, else the thumbnail its package names, else none", () => {
    expect(readOwnPicture(withFiles({ "Metadata/plate_1.png": png }))).toEqual({ bytes: png, type: "image/png" });
    const rels = strToU8(
      `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/><Relationship Target="/Thumbnails/cover.jpg" Id="rel1" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/></Relationships>`,
    );
    expect(readOwnPicture(withFiles({ "_rels/.rels": rels, "Thumbnails/cover.jpg": png }))).toEqual({
      bytes: png,
      type: "image/jpeg",
    });
    expect(readOwnPicture(withFiles({}))).toBeUndefined();
    expect(readOwnPicture(strToU8("not a zip"))).toBeUndefined();
  });
});

describe("what a phone slices", () => {
  it("leaves models past its limit to a laptop or desktop", () => {
    expect(phoneLimit(true)).toEqual({ most: PHONE_MOST_TRIANGLES });
    expect(phoneLimit(false)).toEqual({});
    // What a phone reads under that limit: a model one triangle past it is too detailed, one at it is read.
    const ball = sphere(10, 10);
    const bytes = zipOf({ "3D/3dmodel.model": ball.xml });
    expect(readModel3mf(bytes, { most: ball.count - 1 })).toBe("too-detailed");
    expect(typeof readModel3mf(bytes, { most: ball.count })).toBe("object");
  });

  it("counts a binary STL's triangles from its header, and guesses an ASCII one's from its size", () => {
    const head = new Uint8Array(84);
    new DataView(head.buffer).setUint32(80, 2_000_000, true);
    expect(stlTriangles(head, 84 + 2_000_000 * 50)).toBe(2_000_000);
    const ascii = strToU8("solid ball\n  facet normal 0 0 1\n    outer loop\n      vertex 0 0 0\n".padEnd(84, " "));
    expect(stlTriangles(ascii, 400_000_000)).toBe(2_000_000);
    // A binary one whose header starts "solid" (SolidWorks writes that), a few bytes left after its last triangle.
    const solid = strToU8("solid part exported".padEnd(84, " "));
    new DataView(solid.buffer).setUint32(80, 1_000_000, true);
    expect(stlTriangles(solid, 84 + 1_000_000 * 50 + 2)).toBe(1_000_000);
    // A header whose count doesn't agree with the size: the size says.
    expect(stlTriangles(new Uint8Array(84), 84 + 500 * 50)).toBe(500);
  });
});
