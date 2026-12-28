import type { Part, Photo as PhotoType } from "@shared/api";
import { cleanPartName, MAX_PART_NAME, MAX_PARTS } from "@shared/parts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button, IconButton } from "@/components/ui/Button";
import { ImageIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { Photo } from "@/components/ui/Photo";
import { Stepper } from "@/components/ui/Stepper";
import { WaitingWords } from "@/components/ui/WaitingWords";
import { cn } from "@/lib/cn";
import { addPart, partFieldFocus, partsLanded, takeWaitingPart, usePartField, useWaitingPart } from "@/lib/part-field";
import { removePart, saveParts } from "@/lib/parts";
import { photoSrc } from "@/lib/previews";
import { sessionQuery } from "@/lib/queries";
import { canEdit } from "@/lib/read-only";
import { unsent } from "@/lib/unsent";
import { useAutosave } from "@/lib/use-autosave";

const field =
  "bg-ink/4 shadow-well text-body md:text-small text-ink placeholder:text-ink-faint focus:shadow-ring h-11 min-w-0 flex-1 rounded-md px-3 font-semibold md:h-9";

function PartRow({ itemId, part, photos }: { itemId: string; part: Part; photos: PhotoType[] }) {
  const queryClient = useQueryClient();
  // What a killed tab left unsent for this part (lib/unsent.ts) is back in its fields, and saved.
  const [left] = useState(() => unsent<{ name: string; quantity: number }>(`part:${part.id}`));
  const [name, setName] = useState(left?.name ?? part.name);
  const [quantity, setQuantity] = useState(left?.quantity ?? part.quantity);
  const [picking, setPicking] = useState(false);
  // A blank name isn't saved: the part keeps its last name until one is typed.
  useAutosave(
    { name: cleanPartName(name), quantity },
    async (value) => {
      if (!value.name) return;
      await saveParts(queryClient, itemId, [{ id: part.id, ...value }]);
    },
    { keepAs: `part:${part.id}`, from: { name: part.name, quantity: part.quantity } },
  );
  const photo = photos.find((candidate) => candidate.id === part.photoId);
  return (
    <li className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        {photos.length > 0 && (
          <button
            type="button"
            aria-label={photo ? `Photo of ${part.name}` : `Pick a photo of ${part.name}`}
            title="Pick a photo"
            aria-expanded={picking}
            onClick={() => setPicking((open) => !open)}
            className="bg-ink/4 shadow-well focus-ring text-ink-faint touch-target relative flex size-11 shrink-0 items-center justify-center rounded-md md:size-9"
          >
            {photo ? (
              <Photo
                src={photoSrc(photo.id, "thumb")}
                alt=""
                color={photo.color || undefined}
                className="size-full rounded-md"
              />
            ) : (
              <ImageIcon size={18} aria-hidden />
            )}
          </button>
        )}
        <input
          aria-label={`Name of ${part.name}`}
          value={name}
          maxLength={MAX_PART_NAME}
          enterKeyHint="done"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
          className={field}
        />
        <Stepper label={`${part.name}, needed`} value={quantity} min={1} onChange={setQuantity} />
        <IconButton
          icon={TrashIcon}
          label={`Remove ${part.name}`}
          onClick={() => removePart(queryClient, itemId, part)}
        />
      </div>
      {picking && (
        <div className="-mx-5 flex gap-2 overflow-x-auto px-5 py-1 md:mx-0 md:px-0">
          {[null, ...photos].map((candidate) => (
            <button
              key={candidate?.id ?? "none"}
              type="button"
              aria-pressed={(candidate?.id ?? null) === (part.photoId ?? null)}
              aria-label={candidate ? "Use this photo" : "No photo"}
              title={candidate ? "Use this photo" : "No photo"}
              onClick={() => {
                void saveParts(queryClient, itemId, [
                  { id: part.id, name: part.name, quantity: part.quantity, photoId: candidate?.id ?? null },
                ]);
                setPicking(false);
              }}
              className={cn(
                "bg-ink/4 shadow-well focus-ring text-small text-ink-faint relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-md",
                (candidate?.id ?? null) === (part.photoId ?? null) && "shadow-ring",
              )}
            >
              {candidate ? (
                <Photo
                  src={photoSrc(candidate.id, "thumb")}
                  alt=""
                  color={candidate.color || undefined}
                  className="size-full"
                />
              ) : (
                "None"
              )}
            </button>
          ))}
        </div>
      )}
    </li>
  );
}

/**
 * Parts, edited where they are: a name, how many are needed, a photo, remove (with Undo). Every change autosaves.
 * Loaded when someone starts editing, so a build without parts costs nothing.
 */
export default function PartsEditor({
  itemId,
  parts,
  photos,
  onDone,
}: {
  itemId: string;
  parts: Part[];
  /** The build's own photos, for a part's picture. */
  photos: PhotoType[];
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const me = useQuery(sessionQuery).data?.id;
  const [draft, setDraft] = usePartField(itemId);
  const waiting = useWaitingPart(itemId, me);
  const ids = parts.map((part) => part.id).join();
  useEffect(() => partsLanded(itemId, ids.split(",")), [itemId, ids]);
  useEffect(() => takeWaitingPart(itemId, me), [itemId, me]);
  // The first part draws this editor anew: a field removed while focused gets no blur, so it says so as it goes.
  const focused = useRef(false);
  useEffect(
    () => () => {
      if (focused.current) partFieldFocus(itemId, false, undefined);
    },
    [itemId],
  );
  const add = () => {
    if (!cleanPartName(draft) || parts.length >= MAX_PARTS || !canEdit()) return;
    setDraft("");
    void addPart(queryClient, itemId, draft, me);
    // Added with the button (the field left): a name waiting for the field comes in.
    takeWaitingPart(itemId, me);
  };
  return (
    <div className="flex flex-col gap-3">
      {parts.length > 0 && (
        <ul className="flex flex-col gap-3" aria-label="Parts">
          {parts.map((part) => (
            <PartRow key={part.id} itemId={itemId} part={part} photos={photos} />
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <input
          // biome-ignore lint/a11y/noAutofocus: it appears because someone tapped "Add parts".
          autoFocus
          aria-label="New part"
          placeholder={parts.length ? "Another part" : "A part, like Hull half"}
          value={draft}
          maxLength={MAX_PART_NAME}
          enterKeyHint="done"
          onFocus={() => {
            focused.current = true;
            partFieldFocus(itemId, true, me);
          }}
          onBlur={() => {
            focused.current = false;
            partFieldFocus(itemId, false, me);
          }}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
          className={field}
        />
        <Button variant="secondary" icon={PlusIcon} onClick={add} disabled={!cleanPartName(draft)}>
          Add
        </Button>
      </div>
      <WaitingWords words={waiting} />
      <div>
        <Button variant="quiet" size="sm" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}
