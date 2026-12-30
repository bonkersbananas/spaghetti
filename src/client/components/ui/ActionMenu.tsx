import { createContext, type ReactNode, type RefObject, use, useState } from "react";
import { cn } from "@/lib/cn";
import { useIsDesktop } from "@/lib/use-media-query";
import { Button, IconButton } from "./Button";
import { CheckIcon, type Icon, MoreIcon } from "./icons";
import { focusMovedOn, PopoverAnchor, PopoverPanel, PopoverRoot, PopoverTrigger } from "./Popover";
import { Sheet } from "./Sheet";

/** Closes the menu around the row that was chosen. */
const CloseContext = createContext<() => void>(() => {});

/** Something a popover can hang from: an element, or a point (a right click). */
export interface MenuAnchor {
  getBoundingClientRect: () => DOMRect;
}

interface ActionMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The sheet's title on phones ("Photo 2 of 3"); also names the popover on desktop. */
  title: string;
  /** A quiet line under the sheet's title on phones: which one, where the title says what kind ("File", its name). */
  description?: ReactNode;
  /** What it hangs from on desktop: the thumbnail it was opened on. */
  anchor?: RefObject<MenuAnchor | null>;
  /** Where focus goes when it closes (it was opened without a trigger: a long press, a second tap). */
  returnFocus?: RefObject<HTMLElement | null>;
  /** In a sheet already: a popover on phones too, never a sheet over a sheet. */
  inSheet?: boolean;
  /** The title as a quiet line atop the popover too, where its rows alone don't say what they pick ("Who started it?"). */
  titled?: boolean;
  /** Which edge of the anchor the popover lines up with: "end" for one at the end of its row. */
  align?: "start" | "end";
  children: ReactNode;
}

/**
 * The rare actions on a thing, out of the way of its common ones: a sheet on phones (under the thumb) and a small
 * popover on desktop. Its rows are `ActionMenuItem`s; one that removes is `tone="danger"`, last. This one is opened
 * by its owner (a long press, a second tap, a right click); `MoreMenu` is the same behind its own "…" button.
 */
export function ActionMenu({
  open,
  onOpenChange,
  title,
  description,
  anchor,
  returnFocus,
  inSheet,
  titled,
  align = "start",
  children,
}: ActionMenuProps) {
  const isDesktop = useIsDesktop();
  const close = () => onOpenChange(false);
  if (!isDesktop && !inSheet) {
    // In a sheet the rows' icons line up with its title: the rows' own padding reaches into the sheet's.
    return (
      <Sheet open={open} onOpenChange={onOpenChange} title={title} description={description}>
        <CloseContext value={close}>
          <div className="-mx-3 flex flex-col">{children}</div>
        </CloseContext>
      </Sheet>
    );
  }
  const rows = (
    <CloseContext value={close}>
      {titled && <p className="text-small text-ink-faint px-3 pt-1.5 pb-1">{title}</p>}
      <div className="flex flex-col">{children}</div>
    </CloseContext>
  );
  return (
    <PopoverRoot open={open} onOpenChange={onOpenChange}>
      {anchor && <PopoverAnchor virtualRef={anchor as RefObject<MenuAnchor>} />}
      <PopoverPanel
        label={title}
        side="bottom"
        align={align}
        size="compact"
        onCloseAutoFocus={(event) => {
          if (!returnFocus?.current) return;
          event.preventDefault();
          if (!focusMovedOn()) returnFocus.current.focus({ preventScroll: true });
        }}
      >
        {rows}
      </PopoverPanel>
    </PopoverRoot>
  );
}

interface MoreMenuProps {
  /** The button's accessible name: "More for desk-clips.3mf". */
  label: string;
  /** The sheet's title on phones, and the popover's name on desktop. */
  title: string;
  /** A quiet line under the sheet's title (a file's name, under "File"). */
  description?: ReactNode;
  inSheet?: boolean;
  /** Placed where its row needs it (the end of a card's actions). */
  className?: string;
  children: ReactNode;
}

/** An `ActionMenu` behind a quiet "…" button: a popover from it on desktop, a sheet on phones. */
export function MoreMenu({ label, title, description, inSheet, className, children }: MoreMenuProps) {
  const isDesktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  // A closed phone sheet still costs a vaul root: mounted with the first tap, kept afterwards so it closes smoothly.
  const [asked, setAsked] = useState(false);
  const button = (
    <IconButton
      icon={MoreIcon}
      label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      className={className}
      onClick={
        isDesktop || inSheet
          ? undefined
          : () => {
              setAsked(true);
              setOpen(true);
            }
      }
    />
  );
  if (isDesktop || inSheet) {
    return (
      <PopoverRoot open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>{button}</PopoverTrigger>
        <PopoverPanel label={title} side="bottom" align="end" size="compact">
          <CloseContext value={() => setOpen(false)}>
            <div className="flex flex-col">{children}</div>
          </CloseContext>
        </PopoverPanel>
      </PopoverRoot>
    );
  }
  return (
    <>
      {button}
      {asked && (
        <ActionMenu open={open} onOpenChange={setOpen} title={title} description={description}>
          {children}
        </ActionMenu>
      )}
    </>
  );
}

interface ActionMenuItemProps {
  icon?: Icon;
  /** In the icon's place: a person's avatar, the printer's mark (a row that picks who). */
  picture?: ReactNode;
  /** The choice it is now: a check at the row's end. */
  current?: boolean;
  onSelect: () => void;
  /** The menu stays open after the choice (the row asks in place). */
  keepOpen?: boolean;
  /** Removes or deletes: tomato words, the last row, and apart from the others. */
  tone?: "danger";
  /** Apart like one that removes, in ink (`ActionMenuAskRow`'s, which asks first). */
  apart?: boolean;
  /** Can't be done right now (offline, a saved thing is read-only): shown, faint, and does nothing. */
  disabled?: boolean;
  children: ReactNode;
}

/** One row of an `ActionMenu`: the menu closes, then it acts. */
export function ActionMenuItem({
  icon: IconComponent,
  picture,
  current,
  onSelect,
  keepOpen,
  tone,
  apart,
  disabled,
  children,
}: ActionMenuItemProps) {
  const close = use(CloseContext);
  return (
    <button
      type="button"
      disabled={disabled}
      aria-current={current || undefined}
      onClick={() => {
        if (!keepOpen) close();
        onSelect();
      }}
      className={cn(
        "pressable focus-ring text-body hover:bg-ink/5 disabled:text-ink-ghost flex min-h-12 w-full items-center gap-3 rounded-md px-3 text-left disabled:pointer-events-none md:min-h-11",
        tone === "danger" ? "menu-apart text-tomato-ink" : "text-ink",
        apart && "menu-apart",
      )}
    >
      {picture ?? (IconComponent && <IconComponent size={20} aria-hidden />)}
      <span className="min-w-0 flex-1">{children}</span>
      {current && <CheckIcon size={18} aria-hidden className="text-ink-soft shrink-0" />}
    </button>
  );
}

interface ActionMenuAskRowProps {
  icon?: Icon;
  /** The row's words while it waits to be chosen: "Turn back into an idea". */
  children: ReactNode;
  /** The question it turns into on a phone: "Back to Ideas?". */
  question: string;
  /** What else goes with it, under the question. */
  detail?: string;
  /** The tomato-free primary button's words: "Back to Ideas". */
  verb: string;
  /** Does it, once confirmed in the sheet (a phone). */
  onConfirm: () => void;
  /** Where the page asks itself (desktop's popover closes and the page's own question takes over). */
  onAsk: () => void;
  disabled?: boolean;
}

/**
 * A row that takes something away and so asks before it acts, in place (decision 0062's two steps). In a phone's sheet the row turns into its
 * question with "Keep" and the verb, under the thumb that chose it; on desktop the popover closes and the page asks.
 */
export function ActionMenuAskRow({
  icon,
  children,
  question,
  detail,
  verb,
  onConfirm,
  onAsk,
  disabled,
}: ActionMenuAskRowProps) {
  const close = use(CloseContext);
  const isDesktop = useIsDesktop();
  const [asking, setAsking] = useState(false);
  if (!asking || isDesktop) {
    return (
      <ActionMenuItem
        icon={icon}
        disabled={disabled}
        onSelect={() => {
          if (isDesktop) onAsk();
          else setAsking(true);
        }}
        keepOpen={!isDesktop}
        apart
      >
        {children}
      </ActionMenuItem>
    );
  }
  return (
    <div className="menu-apart flex flex-col gap-3 px-3 py-2">
      <p className="text-body text-ink font-semibold">{question}</p>
      {detail && <p className="text-small text-ink-soft -mt-2">{detail}</p>}
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={() => setAsking(false)}>
          Keep
        </Button>
        <Button
          variant="primary"
          icon={icon}
          className="flex-1"
          onClick={() => {
            setAsking(false);
            close();
            onConfirm();
          }}
        >
          {verb}
        </Button>
      </div>
    </div>
  );
}
