import type { AttemptFilament } from "@shared/attempts";
import type { ReactNode } from "react";
import { MetaList } from "@/components/ui/MetaList";
import { Swatch } from "@/components/ui/Swatch";
import { cn } from "@/lib/cn";

interface SettingsLineProps {
  filaments: AttemptFilament[];
  /** Short pieces from summarizeSettings / summarizeResults. */
  parts: string[];
  /** How a filament is named here: "Jade white PLA". */
  name?: (filament: AttemptFilament) => string;
  /** The names, one per filament, instead of `name` (a brand they share said once: filamentNames). */
  names?: readonly string[];
  /** The last two pieces wrap together, so a line never ends on one piece alone. */
  keepEndTogether?: boolean;
  className?: string;
  /** Filament names stand out a little more than the rest. */
  filamentClassName?: string;
  /** How each piece of text is drawn, such as with search matches highlighted. */
  renderText?: (text: string) => ReactNode;
}

/**
 * An attempt's settings in one quiet line: each filament with its swatch (none
 * when it has no colour: an empty ring would read as a radio button), then the
 * rest, dot-separated (a MetaList, so no dot begins or ends a line).
 */
export function SettingsLine({
  filaments,
  parts,
  name,
  names,
  keepEndTogether,
  className,
  filamentClassName,
  renderText = (text) => text,
}: SettingsLineProps) {
  return (
    <MetaList className={cn("tabular", className)} keepEndTogether={keepEndTogether}>
      {filaments.map((filament, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: filaments are their position.
        <span key={`f${index}`} className={cn("inline-flex items-center gap-1.5 font-medium", filamentClassName)}>
          {filament.colorHex && <Swatch color={filament.colorHex} />}
          {renderText(names?.[index] ?? name?.(filament) ?? "Filament")}
        </span>
      ))}
      {parts.map((part) => (
        <span key={part} className="whitespace-nowrap">
          {renderText(part)}
        </span>
      ))}
    </MetaList>
  );
}
