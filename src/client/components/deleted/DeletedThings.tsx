import type { DeletedHome, DeletedThing } from "@shared/api";
import { fileThumbUrl } from "@shared/api";
import { daysLeft } from "@shared/deleted";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import {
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
import { sessionQuery } from "@/lib/queries";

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

/** What a thing is called in a sentence ("the photo on Tugboat"), for the toast. */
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

const tile = "bg-ink/5 text-ink-faint flex size-12 shrink-0 items-center justify-center rounded-md";

interface RowProps {
  leading: ReactNode;
  /** The name: up to three balanced lines. A `quote` is words someone wrote, set quieter. */
  name: string;
  quote?: boolean;
  /** Kind, place and days, in one line. */
  meta: ReactNode[];
  readOnly: boolean;
  onBack: () => void;
}

/** One row, one form for every kind: a picture, the name over a line of meta, and a quiet Bring back beside it. */
export function DeletedRow({ leading, name, quote, meta, readOnly, onBack }: RowProps) {
  const nameId = useId();
  return (
    <li className="flex items-start gap-3.5 py-2.5">
      {leading}
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          id={nameId}
          className={`text-body line-clamp-3 text-balance break-words ${quote ? "text-ink-soft" : "text-ink font-semibold"}`}
        >
          {quote ? `“${name}”` : name}
        </span>
        <MetaList className="text-small text-ink-faint">
          {meta.map((piece, index) => (
            <span key={index.toString()}>{piece}</span>
          ))}
        </MetaList>
      </span>
      <Button
        variant="quiet"
        size="sm"
        icon={UndoIcon}
        disabled={readOnly}
        aria-describedby={nameId}
        onClick={onBack}
        className="shrink-0"
      >
        {/* On phones the icon alone: the name column needs the room (the words stay for screen readers). */}
        <span className="max-sm:sr-only">Bring back</span>
      </Button>
    </li>
  );
}

function Leading({ thing }: { thing: DeletedThing }) {
  const me = useQuery(sessionQuery).data;
  if (thing.kind === "file" && thing.hasThumb) {
    return (
      <Photo src={fileThumbUrl({ id: thing.id })} alt="" frame="render-tile" className="size-12 shrink-0 rounded-md" />
    );
  }
  if (thing.kind === "comment" && me) {
    return (
      <span className="flex size-12 shrink-0 items-center justify-center">
        <Avatar person={me} size="md" decorative />
      </span>
    );
  }
  if (thing.kind === "spool" || (thing.kind === "recipe" && thing.colorHex)) {
    const hex = thing.kind === "spool" ? thing.colorHex : thing.colorHex;
    return (
      <span className={tile}>
        <SpoolDisc
          color={hex ?? undefined}
          colors={thing.kind === "spool" ? (thing.colors ?? undefined) : undefined}
          size="md"
        />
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
          : thing.kind === "upkeep"
            ? PrinterIcon
            : ImageIcon;
  return (
    <span className={tile}>
      <Icon size={22} aria-hidden />
    </span>
  );
}

/** Kind and place of a thing that isn't a photo, before its days. */
function kindLine(thing: DeletedThing): string {
  switch (thing.kind) {
    case "file":
      return `${thing.fileKind === "model" ? "Model" : "Slicer file"} ${thing.from === "attempt" ? "on an attempt of" : "on"} ${homeName(thing.home)}`;
    case "comment":
      return `Comment on ${homeName(thing.home)}`;
    case "twist":
      return "Twist";
    case "spool":
      return thing.detail ? `Spool · ${thing.detail}` : "Spool";
    case "recipe":
      return `Recipe · ${thing.material}`;
    case "upkeep":
      return "Upkeep task on the Printer";
    case "photo":
      return `Photo on ${homeName(thing.home)}`;
  }
}

const nameOf = (thing: DeletedThing): string =>
  thing.kind === "comment" ? thing.body : thing.kind === "photo" ? "Photo" : thingLabel(thing);

interface Props {
  things: DeletedThing[];
  readOnly: boolean;
  onBack: (thing: DeletedThing) => void;
}

/** Rows for everything that isn't a photo, newest deleted first. */
export function DeletedThingRows({ things, readOnly, onBack }: Props) {
  return (
    <ul className="flex flex-col">
      {things.map((thing) => (
        <DeletedRow
          key={thing.id}
          leading={<Leading thing={thing} />}
          name={nameOf(thing)}
          quote={thing.kind === "comment"}
          meta={[kindLine(thing), goesFor(thing.deletedAt)]}
          readOnly={readOnly}
          onBack={() => onBack(thing)}
        />
      ))}
    </ul>
  );
}

/** Photos are pictures: a grid of them, each with a small Bring back over its corner and where it lived under it. */
export function DeletedPhotos({ things, readOnly, onBack }: Props) {
  return (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
      {things.map((thing) => {
        if (thing.kind !== "photo") return null;
        const where = homeName(thing.home);
        return (
          <li key={thing.id} className="flex min-w-0 flex-col gap-1.5">
            <div className="relative">
              <Photo
                src={photoSrc(thing.id, "thumb")}
                color={thing.color}
                alt={`Photo from ${where}`}
                className="aspect-4/3 w-full rounded-lg"
              />
              <button
                type="button"
                disabled={readOnly}
                onClick={() => onBack(thing)}
                title={goesFor(thing.deletedAt)}
                aria-label={`Bring back the photo on ${where}`}
                className="pressable focus-ring touch-target bg-veil text-on-veil text-small rounded-pill absolute right-2 bottom-2 flex h-8 items-center gap-1.5 px-3 font-semibold backdrop-blur-md disabled:opacity-50"
              >
                <UndoIcon size={16} aria-hidden />
                Bring back
              </button>
            </div>
            <span className="text-small text-ink-soft line-clamp-2 text-balance break-words">
              {thing.attemptNo ? `Attempt ${thing.attemptNo} · ${where}` : where}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
