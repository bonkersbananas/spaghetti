import { colorTone } from "@shared/spools";
import { useId } from "react";
import { cn } from "@/lib/cn";
import { PaletteIcon } from "./icons";

/** Common filament colors, offered first in the color picker. Data, not design tokens. */
const FILAMENT_COLORS = [
  "#f4f1ea", // design-lint-ignore: jade white
  "#1d1d1f", // design-lint-ignore: black
  "#8e9089", // design-lint-ignore: gray
  "#c12e1f", // design-lint-ignore: red
  "#f0b323", // design-lint-ignore: sunflower yellow
  "#00ae42", // design-lint-ignore: bambu green
  "#0a2989", // design-lint-ignore: blue
  "#9d4f2d", // design-lint-ignore: terracotta
];

interface SwatchProps {
  /** #rrggbb, or nothing for "no color set". */
  color?: string;
  size?: "sm" | "md";
  label?: string;
  className?: string;
}

/**
 * A color as a small round chip: a filament's, or a model's own (a flat dot, where a SpoolDisc is a spool). A color
 * that would vanish into its surface (a black in dark mode, a cream in light) gets a stronger rim, as a SpoolDisc's.
 * Without a color, a quiet empty ring.
 */
export function Swatch({ color, size = "sm", label, className }: SwatchProps) {
  return (
    <span
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      className={cn(
        "inline-block shrink-0 rounded-full",
        size === "sm" ? "size-3.5" : "size-7",
        color ? "swatch shadow-well ring-1 ring-(--swatch-rim) ring-inset" : "ring-ink-ghost ring-1 ring-inset",
        className,
      )}
      data-tone={color ? colorTone(color) : undefined}
      // A filament's color is data, not design.
      style={color ? { backgroundColor: color } : undefined} // design-lint-ignore
    />
  );
}

interface SwatchPickerProps {
  value: string | undefined;
  onChange: (color: string) => void;
  label?: string;
  /** Its size and corners, in place of its own: one of a row of round colours, say. */
  className?: string;
}

/**
 * A swatch to tap: opens the device's color picker, with common filament
 * colors offered first. 44 px to press on touch screens, whatever its size.
 */
export function SwatchPicker({
  value,
  onChange,
  label = "Filament color",
  className = "size-11 rounded-md md:size-9",
}: SwatchPickerProps) {
  const id = useId();
  return (
    <label
      className={cn(
        "pressable touch-target bg-ink/4 shadow-well hover:bg-ink/6 has-focus-visible:shadow-ring relative flex shrink-0 cursor-pointer items-center justify-center",
        className,
      )}
      title={label}
    >
      {value ? <Swatch color={value} size="md" /> : <PaletteIcon size={20} className="text-ink-faint" aria-hidden />}
      <input
        type="color"
        aria-label={label}
        list={`${id}-colors`}
        value={value ?? "#ffffff"} // design-lint-ignore: the picker needs a starting color
        onChange={(event) => onChange(event.target.value.toLowerCase())}
        className="absolute inset-0 cursor-pointer opacity-0"
      />
      <datalist id={`${id}-colors`}>
        {FILAMENT_COLORS.map((color) => (
          <option key={color} value={color} />
        ))}
      </datalist>
    </label>
  );
}
