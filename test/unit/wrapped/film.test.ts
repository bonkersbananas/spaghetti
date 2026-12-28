import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { describe, expect, it } from "vitest";
import { launchOptions } from "../../../scripts/lib/browser.ts";
import { checkFilm, type Probe, wrongWith } from "../../../scripts/wrapped/film/check.ts";
import { INVENTED_PHOTOS, inventedDocument } from "../../../src/shared/wrapped/invented.ts";

const right: Probe = {
  streams: [
    {
      codec_type: "video",
      codec_name: "h264",
      pix_fmt: "yuv420p",
      width: 1080,
      height: 1920,
      r_frame_rate: "60/1",
      avg_frame_rate: "60/1",
      nb_read_packets: "7200",
    },
  ],
  format: { duration: "120.000000", size: "30000000" },
};

describe("the film's own check", () => {
  it("passes one a phone plays as it was made", () => {
    expect(wrongWith(right, 7200, true)).toEqual([]);
  });

  it("names what is wrong with any other", () => {
    const [video] = right.streams as [Probe["streams"][0]];
    const but = (change: Partial<typeof video>, format = right.format) =>
      wrongWith({ streams: [{ ...video, ...change }], format }, 7200, true);
    expect(but({ codec_name: "hevc" })).toEqual(["Its codec is hevc, not h264."]);
    expect(but({ pix_fmt: "yuv444p" })).toEqual(["Its pixel format is yuv444p, not yuv420p."]);
    expect(but({ width: 720, height: 1280 })).toHaveLength(2);
    expect(but({ avg_frame_rate: "2997/50" })).toHaveLength(1);
    expect(but({ nb_read_packets: "7100" })).toEqual(["Its number of frames is 7100, not 7200."]);
    expect(but({}, { duration: "118.4", size: "30000000" })).toEqual(["It lasts 118.4 s, not 120.00."]);
    expect(but({}, { duration: "120.0", size: String(41 * 1024 * 1024) })).toEqual(["It is 41.0 MB."]);
    expect(wrongWith(right, 7200, false)).toHaveLength(1);
    expect(wrongWith({ ...right, streams: [video, video] }, 7200, true)).toHaveLength(1);
  });
});

/** Whether the browser the script films with starts: Playwright gives no path for the headless one it installs. */
const launches = () =>
  chromium.launch(launchOptions()).then(
    (browser) => browser.close().then(() => true),
    () => false,
  );

/** CI's machines have no ffmpeg, so this runs where a film can be made; the script checks each one it makes as well. */
const canFilm = spawnSync("ffmpeg", ["-version"]).status === 0 && (await launches());

it.skipIf(!canFilm)(
  "the script films the invented story at a phone's size, frame for frame",
  () => {
    const folder = mkdtempSync(join(tmpdir(), "wrapped-film-test-"));
    try {
      const [story, film, picture] = ["story.json", "film.mp4", "any.png"].map((name) => join(folder, name)) as [
        string,
        string,
        string,
      ];
      writeFileSync(story, JSON.stringify(inventedDocument((name) => name)));
      execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=teal:s=640x480", "-frames:v", "1", picture]);
      for (const name of INVENTED_PHOTOS) copyFileSync(picture, join(folder, `${name}.png`));
      // The end of one slide's drawing isn't in it, but the cut to the second is.
      const args = [story, "--photos", folder, "--out", film, "--slides", "1-2", "--seconds", "0.5"];
      execFileSync(process.execPath, ["scripts/wrapped/film.ts", ...args], { encoding: "utf8" });
      expect(checkFilm(film, 60)).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  },
  90_000,
);
