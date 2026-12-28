import type { Spool } from "@shared/api";
import { CutName } from "@/components/ui/CutName";

export interface SpoolNameProps {
  /** Its title or the line under it (`spoolName`). */
  children: string;
  spool: Spool;
  className?: string;
}

/** A spool's words on one line, cut before what tells it from its siblings: "Bambu Lab… PLA Matte", never "PLA B…". */
export function SpoolName({ children, spool: { material, finish }, className }: SpoolNameProps) {
  // A product line may name the material too ("PLA Basic Gradient PLA"): without a finish, the line is what tells it.
  const at = finish ? children.lastIndexOf(material) : children.indexOf(material);
  return (
    <CutName className={className} keep={at > 0 ? children.slice(at) : undefined}>
      {children}
    </CutName>
  );
}
