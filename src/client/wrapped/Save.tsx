import { VIDEO_NAME } from "@shared/wrapped/video";
import { type ReactNode, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/Button";
import { DownloadIcon, ShareIcon } from "@/components/ui/icons";
import { pressVideo, sharesVideos, useVideo, VIDEO_URL, videoNews, videoWords } from "./video.ts";

/** The film on a phone's Year page, under the card: the page's own button, with how much has come behind its words. */
export function SaveVideo({ bytes }: { bytes: number }) {
  const state = useVideo();
  const [shares] = useState(sharesVideos);
  if (!shares)
    return (
      <ButtonLink fullWidth className="mt-3" icon={DownloadIcon} href={VIDEO_URL} download={VIDEO_NAME}>
        Download the video
      </ButtonLink>
    );
  const coming = state.is === "coming";
  return (
    <>
      <Button
        fullWidth
        icon={state.is === "here" ? ShareIcon : DownloadIcon}
        className="relative isolate mt-3 overflow-hidden"
        aria-busy={coming || undefined}
        onClick={() => pressVideo(bytes)}
      >
        {videoWords(state)}
        {coming && (
          <span
            className="bg-tomato-soft duration-base absolute inset-0 -z-10 origin-left transition-transform ease-out"
            style={{ transform: `scaleX(${state.come})` }}
            aria-hidden
          />
        )}
      </Button>
      <p role="status" className="sr-only">
        {videoNews(state)}
      </p>
    </>
  );
}

/** The film on a laptop's Year page, beside the card's picture (`children`): a plain download. */
export function DownloadVideo({ bytes, children }: { bytes: number; children: ReactNode }) {
  return (
    <div className="mb-6 h-24">
      <div className="bg-cream shadow-soft flex w-fit items-center gap-5 rounded-xl p-2 pr-5">
        <div className="wr-open wr-tile" aria-hidden>
          {children}
        </div>
        <div className="mr-6 flex flex-col gap-0.5">
          <p className="text-body text-ink font-semibold">2026 Wrapped, the video</p>
          <p className="text-small text-ink-soft">Two minutes, {Math.round(bytes / 1_000_000)} MB</p>
        </div>
        <ButtonLink icon={DownloadIcon} href={VIDEO_URL} download={VIDEO_NAME}>
          Download
        </ButtonLink>
      </div>
    </div>
  );
}
