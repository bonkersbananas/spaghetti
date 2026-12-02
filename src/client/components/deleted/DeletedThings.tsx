import type { DeletedHome, DeletedThing } from "@shared/api";
import { fileThumbUrl } from "@shared/api";
import { daysLeft } from "@shared/deleted";
import { inlineTime } from "@shared/time";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import {
  CommentIcon,
  ImageIcon,
  ModelIcon,
  PrinterIcon,
  RecipeIcon,
  SlicerFileIcon,
  TwistIcon,
  UndoIcon,
} from "@/components/ui/icons";
import { MetaList } from "@/components/ui/MetaList";
import { Photo } from "@/components/ui/Photo";
import { SpoolDisc } from "@/components/ui/SpoolDisc";
import { itemName } from "@/lib/item-name";
import { photoSrc } from "@/lib/previews";

export const goesFor = (deletedAt: number) => {
  const days = daysLeft(deletedAt, Date.now());
  return days === 1 ? "goes for good tomorrow" : `goes for good in ${days} days`;
};

/** "Yellow robot head case": what a thing lived on. */
export const homeName = (home: DeletedHome) => (home.type === "twist" ? home.name : itemName(home).text);

/** Where each thing lives once it is back. */
export function useViewThing() {
  const navigate = useNavigate();
  return (thing: DeletedThing) => () => {
    if (thing.kind === "spool") return void navigate({ to: "/pantry/$spoolId", params: { spoolId: thing.id } });
    if (thing.kind === "recipe") return void navigate({ to: "/pantry" });
    if (thing.kind === "upkeep") return void navigate({ to: "/printer" });
    if (thing.kind === "twist") return void navigate({ to: "/twists/$twistId", params: { twistId: thing.id } });
    const { home } = thing;
    if (home.type === "twist") return void navigate({ to: "/twists/$twistId", params: { twistId: home.id } });
    if (home.stage === "idea") return void navigate({ to: "/ideas/$ideaId", params: { ideaId: home.id } });
    return void navigate({ to: "/builds/$buildId", params: { buildId: home.id } });
  };
}

/** What a thing is called in a sentence ("the photo on Tugboat"), for its button and the toast. */
export function thingLabel(thing: DeletedThing): string {
  switch (thing.kind) {
    case "photo":
      return `the photo on ${homeName(thing.home)}`;
    case "comment":
      return `the comment on ${homeName(thing.home)}`;
    case "file":
      return thing.name;
    case "spool":
      return thing.title;
    case "upkeep":
    case "twist":
    case "recipe":
      return thing.name;
  }
}

/** The line under a thing's title: what it was, and where it lived. */
function kindLine(thing: DeletedThing): ReactNode[] {
  switch (thing.kind) {
    case "file":
      return [
        thing.fileKind === "model" ? "Model" : "Slicer file",
        `${thing.from === "attempt" ? "on an attempt of" : "on"} ${homeName(thing.home)}`,
      ];
    case "comment":
      return ["Comment", `on ${homeName(thing.home)}`];
    case "twist":
      return ["Twist"];
    case "spool":
      return ["Spool", thing.detail];
    case "recipe":
      return ["Recipe", thing.material];
    case "upkeep":
      return ["Upkeep task"];
    case "photo":
      return ["Photo", `on ${homeName(thing.home)}`];
  }
}

const titleOf = (thing: DeletedThing): string =>
  thing.kind === "comment"
    ? thing.body
    : thing.kind === "photo"
      ? `Photo of ${homeName(thing.home)}`
      : thingLabel(thing);

const tile = "bg-ink/5 text-ink-faint flex size-12 shrink-0 items-center justify-center rounded-md";

function Leading({ thing }: { thing: DeletedThing }) {
  if (thing.kind === "file" && thing.hasThumb) {
    return (
      <Photo src={fileThumbUrl({ id: thing.id })} alt="" frame="render-tile" className="size-12 shrink-0 rounded-md" />
    );
  }
  if (thing.kind === "spool") {
    return (
      <span className={tile}>
        <SpoolDisc color={thing.colorHex ?? undefined} colors={thing.colors ?? undefined} size="md" />
      </span>
    );
  }
  const Icon =
    thing.kind === "file"
      ? thing.fileKind === "model"
        ? ModelIcon
        : SlicerFileIcon
      : thing.kind === "twist"
        ? TwistIcon
        : thing.kind === "recipe"
          ? RecipeIcon
          : thing.kind === "comment"
            ? CommentIcon
            : thing.kind === "upkeep"
              ? PrinterIcon
              : ImageIcon;
  return (
    <span className={tile}>
      <Icon size={22} aria-hidden />
    </span>
  );
}

interface Props {
  things: DeletedThing[];
  readOnly: boolean;
  onBack: (thing: DeletedThing) => void;
}

/** Rows for everything that isn't a photo: what it was, where it lived, when it goes, and Bring back. */
export function DeletedThingRows({ things, readOnly, onBack }: Props) {
  return (
    <ul className="flex flex-col">
      {things.map((thing) => (
        <li key={thing.id} className="flex items-center gap-3.5 py-2">
          <Leading thing={thing} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span
              className={`text-body text-ink font-semibold ${thing.kind === "comment" ? "line-clamp-2" : "truncate"}`}
            >
              {titleOf(thing)}
            </span>
            <MetaList className="text-small text-ink-faint">
              {kindLine(thing).map((piece, index) => (
                <span key={index.toString()}>{piece}</span>
              ))}
              <span>deleted {inlineTime(thing.deletedAt)}</span>
            </MetaList>
            <span className="text-small text-ink-faint">{goesFor(thing.deletedAt)}</span>
          </span>
          <Button
            variant="secondary"
            size="sm"
            icon={UndoIcon}
            disabled={readOnly}
            aria-label={`Bring back ${thingLabel(thing)}`}
            onClick={() => onBack(thing)}
          >
            Bring back
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** Photos are pictures: a grid of them, each with where it lived and its own Bring back. */
export function DeletedPhotos({ things, readOnly, onBack }: Props) {
  return (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3">
      {things.map((thing) =>
        thing.kind === "photo" ? (
          <li key={thing.id} className="flex min-w-0 flex-col gap-2">
            <Photo
              src={photoSrc(thing.id, "thumb")}
              color={thing.color}
              alt={`Photo from ${homeName(thing.home)}`}
              className="aspect-square w-full rounded-lg"
            />
            <span className="flex min-w-0 flex-col">
              <span className="text-small text-ink truncate font-semibold">{homeName(thing.home)}</span>
              <span className="text-small text-ink-faint">{goesFor(thing.deletedAt)}</span>
            </span>
            <Button
              variant="secondary"
              size="sm"
              icon={UndoIcon}
              disabled={readOnly}
              aria-label={`Bring back ${thingLabel(thing)}`}
              onClick={() => onBack(thing)}
            >
              Bring back
            </Button>
          </li>
        ) : null,
      )}
    </ul>
  );
}
