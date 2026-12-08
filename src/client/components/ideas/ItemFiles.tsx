import type { AttemptFile } from "@shared/api";
import { qualityOf } from "@shared/slicing/settings.ts";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { breakable, PlateThumb, SavedFileCard } from "@/components/builds/SlicerFile";
import { formatMinutes } from "@/components/builds/settings";
import { Button } from "@/components/ui/Button";
import { ExpandIcon, SlicerFileIcon } from "@/components/ui/icons";
import { MetaList } from "@/components/ui/MetaList";
import { Overline } from "@/components/ui/Overline";
import { removeItemFile } from "@/lib/item-files";
import { fileThumbSrc } from "@/lib/previews";

/**
 * The files kept with an idea (and its build): slicer files and models (sliced in the browser, ModelFile.tsx), each
 * with its plate picture, name, size and estimate, Download, the 3D view on a sliced one, and Remove (with Undo).
 * Loaded only once there is a file to show.
 */
export default function ItemFiles({
  itemId,
  files,
  readOnly,
  folded,
  onAdd,
}: {
  itemId: string;
  files: AttemptFile[];
  readOnly?: boolean;
  /**
   * On a phone: with several files, each sliced one is a compact row (plate, its whole name over two lines, time,
   * grams, quality) that opens its full card; a file that needs a look (failed, not sliced) keeps its card. Past
   * `FOLD_AFTER` rows the rest wait behind "Show N more files".
   */
  folded?: boolean;
  /** Opens the picker: a quiet "Add a file" ends the list (a build, where the file list is the place to add one). */
  onAdd?: () => void;
}) {
  const queryClient = useQueryClient();
  const [all, setAll] = useState(false);
  const [seen, setSeen] = useState(files.length);
  // A file just added is shown, not folded away behind "Show all".
  if (files.length > seen) {
    setSeen(files.length);
    setAll(true);
  } else if (files.length < seen) setSeen(files.length);
  if (!files.length) return null;
  const rows = !!folded && files.length > 1;
  // Past the fifth only settled files fold away: one that needs a look (failed, not sliced, saving) stays in view.
  const folding = rows && !all && files.length > FOLD_AFTER + 1;
  const shown = folding ? files.filter((file, at) => at < FOLD_AFTER || !isSettled(file)) : files;
  const hidden = files.length - shown.length;
  return (
    <section aria-labelledby={`files-${itemId}`} className="my-1 flex flex-col gap-2">
      <Overline as="h2" id={`files-${itemId}`} count={files.length}>
        Files
      </Overline>
      <ul className="flex flex-col gap-2">
        {shown.map((file) => (
          <li key={file.id}>
            <FileLine file={file} folded={rows}>
              <SavedFileCard
                raised
                file={file}
                owner={readOnly ? undefined : { itemId, attemptId: null }}
                onRemove={
                  readOnly || (file as { pending?: boolean }).pending
                    ? undefined
                    : () => removeItemFile(queryClient, itemId, file)
                }
              />
            </FileLine>
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <Button
          variant="secondary"
          size="sm"
          icon={ExpandIcon}
          onClick={() => setAll(true)}
          className="mb-2 self-start"
        >
          Show {hidden} more files
        </Button>
      )}
      {onAdd && (
        <Button variant="quiet" icon={SlicerFileIcon} onClick={onAdd} disabled={readOnly} className="-mx-3 self-start">
          Add a file
        </Button>
      )}
    </section>
  );
}

/** Rows shown before "Show N more files" (a phone, a page with many files). */
const FOLD_AFTER = 5;

/** A file with nothing to do: not saving, and a model that is sliced. Only these fold to a row. */
const isSettled = (file: AttemptFile) =>
  !(file as { pending?: boolean }).pending && (file.kind !== "model" || file.slice?.status === "sliced");

/** What a folded file's second line says: "est. 36 min · 10.6 g · Standard". */
function foldedPieces(file: AttemptFile): string[] {
  const slicing = file.slice?.settings;
  const quality = slicing ? qualityOf(slicing.layerHeight, slicing.slicing?.nozzle)?.label : undefined;
  return [
    file.prefill.estimatedMinutes !== undefined ? `est. ${formatMinutes(file.prefill.estimatedMinutes)}` : "",
    file.prefill.weightGrams !== undefined
      ? `${file.prefill.weightGrams.toLocaleString("en", { maximumFractionDigits: 1 })} g`
      : "",
    quality ?? "",
  ].filter(Boolean);
}

function FileLine({ file, folded, children }: { file: AttemptFile; folded?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const settled = isSettled(file);
  const name = file.name.replace(/(\.gcode)?\.(3mf|stl|obj|step)$/i, "");
  if (!folded || open || !settled) return children;
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      aria-expanded={false}
      aria-label={`Show file ${[name, ...foldedPieces(file)].join(" ")}`}
      className="pressable focus-ring bg-cream shadow-soft hover:shadow-raised text-small text-ink-soft flex min-h-16 w-full min-w-0 items-center gap-3 rounded-lg p-2 pr-3 text-left"
    >
      <PlateThumb src={file.hasThumb ? fileThumbSrc(file) : undefined} alt="" className="size-12" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-small text-ink line-clamp-2 font-medium wrap-anywhere" title={file.name}>
          {breakable(name)}
        </span>
        <MetaList className="text-caption text-ink-faint tabular">
          {foldedPieces(file).map((piece) => (
            <span key={piece} className="whitespace-nowrap">
              {piece}
            </span>
          ))}
        </MetaList>
      </span>
      <ExpandIcon size={14} weight="bold" className="text-ink-faint shrink-0" aria-hidden />
    </button>
  );
}
