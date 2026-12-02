import { strToU8, zipSync } from "fflate";

/**
 * Writes `three-colour-tag.3mf`, a model made for Spaghetti's tests (free to use, no one else's design): a small
 * hanging tag of three boxes, each in its own colour, as a plain 3MF with the colours as `basematerials` and the
 * three parts gathered in one object of components, the way model sites' multi-colour downloads come. It has no
 * Bambu project settings, so the app picks its filaments and slices it in three, with a prime tower.
 *
 *   node test/fixtures/models/three-colour-tag.ts
 */

type Vec = [number, number, number];

/** A box's mesh, its lowest corner at `at`, its faces turned outward. */
function box([x, y, z]: Vec, [w, d, h]: Vec): string {
  const corners: Vec[] = [
    [x, y, z],
    [x + w, y, z],
    [x + w, y + d, z],
    [x, y + d, z],
    [x, y, z + h],
    [x + w, y, z + h],
    [x + w, y + d, z + h],
    [x, y + d, z + h],
  ];
  const faces = [
    [0, 2, 1],
    [0, 3, 2],
    [4, 5, 6],
    [4, 6, 7],
    [0, 1, 5],
    [0, 5, 4],
    [2, 3, 7],
    [2, 7, 6],
    [0, 4, 7],
    [0, 7, 3],
    [1, 2, 6],
    [1, 6, 5],
  ];
  const vertices = corners.map(([a, b, c]) => `<vertex x="${a}" y="${b}" z="${c}"/>`).join("");
  const triangles = faces.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join("");
  return `<mesh><vertices>${vertices}</vertices><triangles>${triangles}</triangles></mesh>`;
}

/** The tag's three parts: a red body, a white band across it, a gold loop on top. */
export const TAG_PARTS = [
  { name: "Red", colour: "#B71925FF", at: [0, 0, 0] as Vec, size: [18, 3, 24] as Vec },
  { name: "White", colour: "#FFF9EEFF", at: [0, -0.2, 8] as Vec, size: [18, 3.4, 6] as Vec },
  { name: "Gold", colour: "#E9AE39FF", at: [7, 0.4, 24] as Vec, size: [4, 2.2, 5] as Vec },
];

export function threeColourTag(): Uint8Array {
  const bases = TAG_PARTS.map((part) => `<base name="${part.name}" displaycolor="${part.colour}"/>`).join("");
  const objects = TAG_PARTS.map(
    (part, index) =>
      `<object id="${index + 2}" type="model" pid="1" pindex="${index}">${box(part.at, part.size)}</object>`,
  ).join("");
  const components = TAG_PARTS.map((_, index) => `<component objectid="${index + 2}"/>`).join("");
  const model = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    ' <metadata name="Title">Three-colour tag</metadata>',
    " <resources>",
    `  <basematerials id="1">${bases}</basematerials>`,
    `  ${objects}`,
    `  <object id="${TAG_PARTS.length + 2}" type="model"><components>${components}</components></object>`,
    " </resources>",
    ` <build><item objectid="${TAG_PARTS.length + 2}"/></build>`,
    "</model>",
    "",
  ].join("\n");
  const files = {
    "[Content_Types].xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>\n',
    ),
    "_rels/.rels": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>\n',
    ),
    "3D/3dmodel.model": strToU8(model),
  };
  // A fixed time, so the same bytes come out each time.
  return zipSync(files, { level: 9, mtime: new Date("2026-12-02T00:00:00Z") });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(new URL("three-colour-tag.3mf", import.meta.url), threeColourTag());
}
