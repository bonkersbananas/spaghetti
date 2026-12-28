import { execFileSync } from "node:child_process";
import { closeSync, openSync, readSync, statSync } from "node:fs";

export const FILM = { width: 1080, height: 1920, fps: 60 };
/** What a phone, WhatsApp and Instagram take without a second thought. The Worker's own limit is 60 MB (shared/wrapped/video.ts). */
export const MOST_BYTES = 40 * 1024 * 1024;

export interface Probe {
  streams: {
    codec_type: string;
    codec_name: string;
    pix_fmt?: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    nb_read_packets?: string;
  }[];
  format: { duration: string; size: string };
}

/** What is wrong with a film of `frames` frames, in words; nothing, when a phone will play it as it was made. */
export function wrongWith({ streams, format }: Probe, frames: number, fast: boolean): string[] {
  const [video] = streams;
  const wrong = [];
  if (!video || streams.length !== 1 || video.codec_type !== "video") return ["It isn't one picture track alone."];
  const is = (what: string, value: unknown, should: unknown) =>
    String(value) === String(should) || wrong.push(`Its ${what} is ${value}, not ${should}.`);
  is("codec", video.codec_name, "h264");
  is("pixel format", video.pix_fmt, "yuv420p");
  is("width", video.width, FILM.width);
  is("height", video.height, FILM.height);
  is("frame rate", video.r_frame_rate, `${FILM.fps}/1`);
  is("average frame rate", video.avg_frame_rate, `${FILM.fps}/1`);
  is("number of frames", video.nb_read_packets, frames);
  const seconds = frames / FILM.fps;
  if (Math.abs(Number(format.duration) - seconds) > 0.05)
    wrong.push(`It lasts ${format.duration} s, not ${seconds.toFixed(2)}.`);
  if (Number(format.size) > MOST_BYTES) wrong.push(`It is ${(Number(format.size) / 1024 / 1024).toFixed(1)} MB.`);
  if (!fast) wrong.push("Its index comes last, so it can't start before all of it has come (faststart).");
  return wrong;
}

/** Whether an MP4's index ("moov") comes before its pictures ("mdat"). */
export function startsFast(file: string): boolean {
  const open = openSync(file, "r");
  try {
    const size = statSync(file).size;
    const head = Buffer.alloc(16);
    for (let at = 0; at < size; ) {
      readSync(open, head, 0, 16, at);
      const name = head.toString("latin1", 4, 8);
      if (name === "moov") return true;
      if (name === "mdat") return false;
      const length = head.readUInt32BE(0);
      at += length === 1 ? Number(head.readBigUInt64BE(8)) : Math.max(8, length);
    }
    return false;
  } finally {
    closeSync(open);
  }
}

export function probe(file: string): Probe {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-count_packets", "-show_streams", "-show_format", "-of", "json", file],
    { encoding: "utf8" },
  );
  return JSON.parse(out) as Probe;
}

export const checkFilm = (file: string, frames: number) => wrongWith(probe(file), frames, startsFast(file));
