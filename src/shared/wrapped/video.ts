/** The most a film of the story may weigh: the Worker takes no larger one, and scripts/wrapped/film.ts makes none. */
export const MAX_VIDEO_BYTES = 60 * 1024 * 1024;

/** What it is called on a phone, in the share sheet and among someone's downloads. */
export const VIDEO_NAME = "2026 Wrapped.mp4";
export const VIDEO_TYPE = "video/mp4";

/** The answer to a film that was kept: its size, and the MD5 of what the bucket holds, to compare with the file's. */
export interface KeptVideo {
  bytes: number;
  md5: string;
}
