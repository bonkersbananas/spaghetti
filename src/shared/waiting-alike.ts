/**
 * Prints waiting for their answer that are the same print, so one tap can answer them all (decision 0110). The same
 * thing printed (`printKey`) with nothing that says one of them may have gone differently. When in doubt: null, and
 * the print is asked about on its own.
 */
import type { AttemptPrint } from "./api.ts";
import type { AttemptSettings } from "./attempts.ts";
import type { PhotoRead } from "./photo-read.ts";
import { isOffTheBed } from "./print-progress.ts";
import { printKey } from "./same-print.ts";

interface WaitingPrint {
  itemId: string;
  outcome: string | null;
  endedAt: number | null;
  note: string;
  failureTags: readonly string[];
  successNotes: readonly string[];
  parts?: readonly unknown[] | null;
  settings: AttemptSettings;
  fromPrinter?: boolean;
  startedBy?: string | null;
  print?: Pick<AttemptPrint, "name" | "plate"> | null;
  suggestedFailureTag?: string | null;
  photoRead?: Pick<PhotoRead, "status" | "outcome"> | null;
}

/** `ownWords`: a person added something here (a photo of their own, or words not yet sent). */
export function waitingAlikeKey(print: WaitingPrint, ownWords: boolean): string | null {
  const job = print.print;
  if (!print.fromPrinter || !job?.name || !isOffTheBed(print) || ownWords) return null;
  if (print.note.trim() || print.failureTags.length || print.successNotes.length || print.parts?.length) return null;
  // The printer, or Claude from its frame, saw something go wrong: that one is looked at on its own.
  if (print.suggestedFailureTag) return null;
  const read = print.photoRead;
  if (read?.status === "read" && read.outcome && read.outcome !== "success") return null;
  return printKey(print, { name: job.name, plate: job.plate });
}
