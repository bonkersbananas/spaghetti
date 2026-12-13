import type { Outcome } from "@shared/attempts";
import type { PhotoRead } from "@shared/photo-read";
import { offTheBedLabel, offTheBedTime } from "@shared/print-progress";
import { type ReactNode, useRef } from "react";
import { Button, IconButton } from "@/components/ui/Button";
import { CameraIcon, FinishIcon } from "@/components/ui/icons";
import { Kbd } from "@/components/ui/Kbd";
import { cn } from "@/lib/cn";
import { takePicked } from "@/lib/picked";
import { OutcomePicker } from "./Outcome";
import { PhotoReadNote } from "./PhotoReadNote";

interface OffTheBedProps {
  /** When the printer says the print stopped, epoch ms. */
  endedAt: number;
  /** Picking one finishes the attempt (the sheet opens with it chosen). Without it, only the sentence shows. */
  onPick?: (outcome: Outcome) => void;
  /** What Claude made of the print's photo: a gentle hint on the matching button, never picked for anyone. */
  photoRead?: PhotoRead | null;
  /** The outcome just tapped, shown picked while its sheet opens (a card that leads to the build page). */
  picked?: Outcome | null;
  /** Show the tags Claude would add under its reason. Today leaves them for the sheet. */
  withTags?: boolean;
  /**
   * Standing at the printer: a photo of the print, right here (the camera on phones), so Claude can suggest an answer
   * on these same buttons. Shown while the attempt has no photo yet.
   */
  onPhotos?: (files: File[]) => void;
  /** A camera button of the caller's own (the card's "Snap this print"), beside the sentence; it replaces "Take photo". */
  snap?: ReactNode;
  /** The caller has its own reason to hide "Take photo" (the attempt already has photos); the camera input stays. */
  cameraHidden?: boolean;
  /**
   * Phones, a card in Now's sideways row whose picture carries the "Off the bed" badge: the sentence is its time and the
   * question on one line ("11:45 AM · how did it go?"), so the card is as tall as the cards beside it.
   */
  brief?: boolean;
  /** Phones: Claude's reason is left for the sheet (Now's row), the suggested answer keeping its sparkle. */
  reasonHidden?: boolean;
  /** The keys that open the attempt's sheet from the page ("A" on a build), shown after the question on desktop. */
  shortcut?: string[];
  /**
   * A card in a grid of cards (Builds, from `lg`): the three outcomes sit last, at the foot of the card, with Claude's
   * suggestion on its own line under them, as on phones, so the answer rows of cards side by side line up whatever the lines above.
   */
  pinned?: boolean;
  /** The outcomes as one flat row (`OutcomePicker`'s `flat`), for a card that is itself the raised surface. */
  flat?: boolean;
  className?: string;
}

/**
 * A print that finished printing but has no verdict yet: not "printing" and not an alarm, just a calm question.
 * "Off the bed at 10:42 · how did it go?" with the three outcomes right there. The printer can't know whether
 * it worked, so the bridge never answers for us.
 */
export function OffTheBed({
  endedAt,
  onPick,
  picked = null,
  photoRead,
  withTags = true,
  onPhotos,
  snap,
  cameraHidden = false,
  brief = false,
  reasonHidden = false,
  shortcut,
  pinned = false,
  flat = false,
  className,
}: OffTheBedProps) {
  // Its own small input rather than PhotoTiles' picker: the question shows on screens (search, journal) that
  // otherwise carry none of the photo tiles' code.
  const cameraRef = useRef<HTMLInputElement>(null);
  // A small camera at the line's end (the print card's snap, or our own quiet icon on the flat track): the sentence
  // wraps beside it rather than pushing it onto a line of its own.
  const inLine = !!snap || (flat && !!onPhotos && !photoRead);
  return (
    <div className={cn("flex flex-col gap-2.5", className)}>
      {/* The sentence keeps its line; on a narrow card the Photo button goes under it instead of squeezing it. */}
      <div className={cn("flex justify-between gap-x-3 gap-y-1", inLine ? "items-start" : "flex-wrap items-center")}>
        <p
          className={cn("text-small text-ink-soft flex gap-2", inLine ? "min-w-0 flex-1 items-start" : "items-center")}
        >
          <FinishIcon size={16} className={cn("text-ink-faint shrink-0", inLine && "mt-0.5")} aria-hidden />
          <span className={cn(brief && "max-md:truncate")}>
            {brief ? (
              <>
                <span className="text-ink font-semibold md:hidden">{offTheBedTime(endedAt)}</span>
                <span className="text-ink font-semibold max-md:hidden">{offTheBedLabel(endedAt)}</span>
              </>
            ) : (
              <span className="text-ink font-semibold">{offTheBedLabel(endedAt)}</span>
            )}{" "}
            {/* The question never splits across lines. */}
            <span className="whitespace-nowrap">· how did it go?</span>
          </span>
          {shortcut && <Kbd keys={shortcut} />}
        </p>
        {snap && <div className="-m-1.5 shrink-0">{snap}</div>}
        {onPhotos && !snap && !photoRead && !cameraHidden && (
          <>
            {flat ? (
              // On a raised card with the flat track the camera is a quiet icon, the one button on its line, as on the
              // print cards (design.md: the card stays the only raised thing).
              <IconButton
                icon={CameraIcon}
                label="Take photo"
                variant="soft"
                size="sm"
                onClick={() => cameraRef.current?.click()}
                className="-m-1.5 shrink-0"
              />
            ) : (
              <Button
                variant="secondary"
                size="sm"
                icon={CameraIcon}
                onClick={() => cameraRef.current?.click()}
                className="shrink-0"
              >
                Take photo
              </Button>
            )}
          </>
        )}
        {/* The input stays mounted whenever photos are taken here, even once the button is gone: the camera is a
            separate app on a phone, and a photo read or a first photo arriving meanwhile must not unmount the input
            the photo comes back to (its change event would be lost). */}
        {onPhotos && !snap && (
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            data-testid="camera-input"
            onChange={(event) => {
              void takePicked(event.target).then((files) => {
                if (files.length) onPhotos(files);
              });
            }}
          />
        )}
      </div>
      {onPick && (
        // data-off-bed-picker: the build page's action bar steps aside while this is on screen (decision 0103).
        <div data-off-bed-picker="" className={cn(pinned && "flex flex-col gap-2.5 lg:order-last lg:mt-auto")}>
          <OutcomePicker
            value={picked}
            onChange={(outcome) => {
              onPick(outcome);
            }}
            size="md"
            flat={flat}
            suggested={photoRead?.outcome ?? null}
          />
          {/* A grid card: Claude's line sits under the buttons, in room kept for two lines on every card, so the rows line up. */}
          {pinned && (
            <div className="max-lg:empty:hidden lg:min-h-10">
              {photoRead && (
                <PhotoReadNote
                  read={photoRead}
                  withTags={withTags}
                  clamp
                  className={cn(reasonHidden && "max-md:hidden")}
                />
              )}
            </div>
          )}
        </div>
      )}
      {!pinned && photoRead && (
        <PhotoReadNote read={photoRead} withTags={withTags} className={cn(reasonHidden && "max-md:hidden")} />
      )}
    </div>
  );
}
