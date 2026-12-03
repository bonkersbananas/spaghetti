import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Button } from "./Button";
import { CameraIcon, type Icon, ImageIcon } from "./icons";
import { AddPhotoTile } from "./PhotoTiles";

/**
 * The way to add photos where there are none yet: the camera and the library, side by side, always in the same words
 * ("Take photo", "Library"; a screen with its own first action says so with `cameraLabel`, as the spool page's "Read
 * the label"). One pair, two sizes:
 *
 * - `pill` (default): two secondary buttons, an offer to act under a title or a picture (idea page, capture sheet,
 *   spool page);
 * - `quiet`: a small secondary button and a quiet one, side by side, for a page whose own action is the main one (the
 *   spool page, beside "Weigh it");
 * - `tile`: the answer sheet's and the capture sheet's two wide 64 px wells, for a thumb at the printer: don't make these smaller.
 *
 * Without `onCamera` (a keyboard has none) the library button stands alone at one column's width.
 */
export function PhotoAddPair({
  size = "pill",
  onCamera,
  onLibrary,
  cameraLabel = "Take photo",
  cameraIcon = CameraIcon,
  libraryLabel = "Library",
  libraryIcon = ImageIcon,
  disabled,
  className,
}: {
  size?: "pill" | "quiet" | "tile";
  onCamera?: () => void;
  onLibrary: () => void;
  cameraLabel?: string;
  cameraIcon?: Icon;
  libraryLabel?: string;
  libraryIcon?: Icon;
  disabled?: boolean;
  className?: string;
}): ReactNode {
  if (size === "quiet") {
    return (
      <div className={cn("flex flex-wrap gap-2", className)}>
        {onCamera && (
          <Button variant="secondary" size="sm" icon={cameraIcon} onClick={onCamera} disabled={disabled}>
            {cameraLabel}
          </Button>
        )}
        <Button
          variant={onCamera ? "quiet" : "secondary"}
          size="sm"
          icon={libraryIcon}
          onClick={onLibrary}
          disabled={disabled}
        >
          {libraryLabel}
        </Button>
      </div>
    );
  }
  const one = (icon: Icon, label: string, onClick: () => void) =>
    size === "tile" ? (
      <AddPhotoTile size="row" icon={icon} label={label} onClick={onClick} disabled={disabled} />
    ) : (
      <Button icon={icon} onClick={onClick} disabled={disabled}>
        {label}
      </Button>
    );
  return (
    <div className={cn("grid grid-cols-2 gap-3", className)}>
      {onCamera && one(cameraIcon, cameraLabel, onCamera)}
      {one(libraryIcon, libraryLabel, onLibrary)}
    </div>
  );
}
