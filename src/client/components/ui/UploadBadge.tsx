import { cn } from "@/lib/cn";
import { ClockIcon } from "./icons";
import { ProgressRing } from "./ProgressRing";

export type UploadBadgeState = "queued" | "processing" | "uploading" | "waiting";

interface UploadBadgeProps {
  state: UploadBadgeState;
  /** 0–1 while uploading. */
  progress?: number;
  className?: string;
}

/**
 * Sits on a photo that is still on its way to the server: a progress ring
 * while it uploads, and "Kept here, sends when it can" while it waits to be sent (a
 * retry is not a loss: the photo is kept on the device and goes when it can). It may take two lines on a narrow card.
 */
export function UploadBadge({ state, progress = 0, className }: UploadBadgeProps) {
  const waiting = state === "waiting";
  return (
    <span
      role="status"
      className={cn(
        "rounded-pill text-caption inline-flex min-h-7 max-w-full items-center gap-1.5 py-0.5 pr-2.5 pl-1.5 leading-tight font-semibold backdrop-blur-md",
        waiting ? "bg-semolina-soft/95 text-semolina-ink" : "bg-veil-strong text-on-veil",
        className,
      )}
    >
      {waiting ? (
        <ClockIcon size={16} weight="bold" className="shrink-0" aria-hidden />
      ) : (
        <ProgressRing value={state === "uploading" ? progress : null} />
      )}
      {waiting
        ? "Kept here, sends when it can"
        : state === "uploading"
          ? `Saving ${Math.round(progress * 100)}%`
          : "Saving"}
    </span>
  );
}
