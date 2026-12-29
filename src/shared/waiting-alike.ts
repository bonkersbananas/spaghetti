/**
 * Prints waiting for their answer that are the same print, so one tap can answer them all (decision 0110). The same
 * thing printed (`printKey`) with nothing that says one of them may have gone differently. When in doubt: null, and
 * the print is asked about on its own.
 */
import type { AttemptPrint } from "./api.ts";
import type { AttemptSettings } from "./attempts.ts";
import type { PhotoRead } from "./photo-read.ts";
import { isOffTheBed } from "./print-progress.ts";
import { samePrintKey } from "./same-print.ts";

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

/** The printer, or Claude from its frame, saw something go wrong: that one is looked at on its own. */
export function seenWrong({ suggestedFailureTag, photoRead }: Pick<WaitingPrint, "suggestedFailureTag" | "photoRead">) {
  if (suggestedFailureTag) return true;
  return photoRead?.status === "read" && !!photoRead.outcome && photoRead.outcome !== "success";
}

/** `ownWords`: a person added something here (a photo of their own, or words not yet sent). */
export function waitingAlikeKey(print: WaitingPrint, ownWords: boolean): string | null {
  if (!isOffTheBed(print) || seenWrong(print)) return null;
  // Otherwise what makes two finished prints the same: as it would be, had it worked.
  return samePrintKey({ ...print, outcome: "success" }, print.print, ownWords);
}
