import type { ShortcutId } from "@shared/shortcuts";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/Button";
import { NextIcon, PreviousIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { shortcutCaps } from "@/lib/hotkeys";

/** What a button says instead of "Previous" or "Next" ("2026"), and its full name ("Previous year, 2026"). */
interface StepText {
  label: string;
  name: string;
}

interface StepNavProps {
  /** What is stepped through: "Weeks", "Years". */
  label: string;
  /** The page being shown: a change of it is a step taken. */
  at: string | number;
  /** Left out where there is nothing that way: the button isn't drawn, the other keeps its side. */
  previous?: () => void;
  next?: () => void;
  previousText?: StepText;
  nextText?: StepText;
  previousShortcut: ShortcutId;
  nextShortcut: ShortcutId;
  className?: string;
}

/**
 * Previous and next of a page that comes in a row (a week, a year), a thumb's reach apart on a phone and a key press
 * on a keyboard (← and →, bound by the page). A button whose own press takes it away (the last step that way) hands
 * the focus to the one that is left.
 */
export function StepNav(props: StepNavProps) {
  const { label, at, previous, next, previousText, nextText, previousShortcut, nextShortcut, className } = props;
  const nav = useRef<HTMLElement>(null);
  const pressed = useRef<"previous" | "next">(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a step taken (`at`) asks where the focus went.
  useEffect(() => {
    const which = pressed.current;
    pressed.current = undefined;
    if (which && !(which === "previous" ? previous : next)) nav.current?.querySelector("button")?.focus();
  }, [at]);
  return (
    <nav ref={nav} aria-label={label} className={cn("flex items-center justify-between gap-3", className)}>
      {previous ? (
        <Button
          variant="secondary"
          icon={PreviousIcon}
          shortcut={shortcutCaps(previousShortcut)}
          aria-label={previousText?.name}
          onClick={() => {
            pressed.current = "previous";
            previous();
          }}
        >
          {previousText?.label ?? "Previous"}
        </Button>
      ) : (
        <span />
      )}
      {next ? (
        <Button
          variant="secondary"
          shortcut={shortcutCaps(nextShortcut)}
          aria-label={nextText?.name}
          onClick={() => {
            pressed.current = "next";
            next();
          }}
        >
          {nextText?.label ?? "Next"}
          <NextIcon size={20} weight="bold" aria-hidden />
        </Button>
      ) : (
        <span />
      )}
    </nav>
  );
}
