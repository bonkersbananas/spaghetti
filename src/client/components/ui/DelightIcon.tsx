import { SparkleIcon } from "./icons";

/** The sparkle on a delight toast: its own file so only the toast that shows it fetches the glyph (see Toast.tsx). */
export function DelightIcon() {
  return <SparkleIcon size={18} weight="fill" />;
}
