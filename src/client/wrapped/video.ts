import { VIDEO_NAME, VIDEO_TYPE } from "@shared/wrapped/video";
import { useSyncExternalStore } from "react";

export const VIDEO_URL = "/api/wrapped/2026/video";

/** The story's film, as this tab has it: nothing of it is fetched before it is asked for. */
export type Video =
  | { is: "there" }
  /** On its way, and how much of it has come (0–1). */
  | { is: "coming"; come: number }
  /** All here, so that a tap can hand it straight to the share sheet, which opens for nothing less than a tap. */
  | { is: "here"; file: File; sent?: boolean; refused?: boolean }
  | { is: "lost" };

let video: Video = { is: "there" };
const listeners = new Set<() => void>();
const now = (next: Video) => {
  video = next;
  for (const listener of listeners) listener();
};

/** One for the whole app: what was begun on the last slide goes on on the Year page. */
export const useVideo = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => video,
  );

/** Whether this phone's share sheet takes a film: an iPhone's saves it to Photos, or sends it on. */
export function sharesVideos() {
  try {
    return navigator.canShare({ files: [new File([new Uint8Array(1)], VIDEO_NAME, { type: VIDEO_TYPE })] });
  } catch {
    return false;
  }
}

/** Fetches it; `bytes` is how large the story says it is. */
async function fetchVideo(bytes: number) {
  now({ is: "coming", come: 0 });
  try {
    const response = await fetch(VIDEO_URL);
    const reader = response.ok && response.body?.getReader();
    if (!reader) throw new Error("No video");
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let came = 0;
    let told = 0;
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      parts.push(next.value);
      came += next.value.length;
      // A hundred steps, however many pieces it comes in.
      const come = Math.min(1, Math.floor((came / bytes) * 100) / 100);
      if (come > told) now({ is: "coming", come });
      told = come;
    }
    now({ is: "here", file: new File(parts, VIDEO_NAME, { type: VIDEO_TYPE }) });
  } catch {
    now({ is: "lost" });
  }
}

let open = false;
async function shareVideo(file: File, sent?: boolean) {
  if (open) return;
  open = true;
  try {
    await navigator.share({ files: [file] });
    now({ is: "here", file, sent: true });
  } catch (error) {
    // Closed without choosing anything: it is still here.
    const refused = (error as Error).name !== "AbortError";
    now({ is: "here", file, sent, refused });
  } finally {
    open = false;
  }
}

/** What the one button does as it is tapped: the film comes, and the tap after that shares it. */
export function pressVideo(bytes: number) {
  if (video.is === "here") void shareVideo(video.file, video.sent);
  else if (video.is !== "coming") void fetchVideo(bytes);
}

/** What the button says. */
export function videoWords(state: Video): string {
  if (state.is === "coming") return `Getting the video, ${Math.round(state.come * 100)}%`;
  if (state.is === "lost") return "The video didn’t come. Try again";
  if (state.is === "here") return state.refused ? "Sharing didn’t work. Try again" : "Share the video";
  return "Save or share the video";
}

/** What a screen reader is told by itself: that it has come, or hasn't. */
export function videoNews(state: Video): string {
  if (state.is === "lost") return "The video didn’t come.";
  if (state.is === "here") return state.refused ? "Sharing didn’t work." : "The video is here.";
  return "";
}
