import { cn } from "@/lib/cn";

interface KbdProps {
  /** One or more keys, shown as separate caps: ["G", "I"]. */
  keys: string[];
  /**
   * "onAccent" for use on a tomato button. "quiet" for a column of them (the sidebar's sections): plain letters, whose
   * cap comes as the `group` they sit in is hovered or has the keyboard's focus. The letter's box is the cap's all along.
   */
  tone?: "default" | "onAccent" | "quiet";
  className?: string;
  /** Show on phones too (the styleguide's lists); elsewhere keys are for desktop only. */
  always?: boolean;
}

/** Keys held together (a chord, "Ctrl" or "⌘" first) read "Ctrl + K", so they aren't mistaken for two in a row ("G T"). */
const isChord = (keys: string[]) => keys.length > 1 && (keys[0] === "Ctrl" || keys[0] === "⌘");

/** A keyboard hint. Desktop only: hidden on phones, which have no keyboard. */
export function Kbd({ keys, tone = "default", className, always }: KbdProps) {
  const chord = isChord(keys);
  return (
    <span
      className={cn(
        always ? "inline-flex items-center gap-0.5" : "hidden items-center gap-0.5 md:inline-flex",
        className,
      )}
      aria-hidden
    >
      {keys.map((key, index) => (
        <span key={key} className="inline-flex items-center gap-0.5">
          {chord && index > 0 && (
            <span className={cn("text-caption", tone === "onAccent" ? "text-on-accent" : "text-ink-soft")}>+</span>
          )}
          <kbd
            className={cn(
              "text-caption inline-flex h-5 min-w-5 items-center justify-center rounded-xs px-1 font-sans",
              // The cap on tomato is a shade deeper, not lighter: cream on a lighter tomato falls under 4.5:1.
              tone === "onAccent"
                ? "bg-tomato-pressed/50 text-on-accent font-semibold"
                : tone === "quiet"
                  ? "text-ink-soft group-hover:bg-ink/6 group-focus-visible:bg-ink/6 duration-fast font-normal transition-colors"
                  : "bg-ink/6 text-ink-soft font-semibold",
            )}
          >
            {key}
          </kbd>
        </span>
      ))}
    </span>
  );
}
