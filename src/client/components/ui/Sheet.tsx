import * as Dialog from "@radix-ui/react-dialog";
import { type ReactNode, useRef, useState } from "react";
import { Drawer } from "vaul";
import { cn } from "@/lib/cn";
import { keyboardProxy } from "@/lib/keyboard-proxy";
import { useReturnFocus } from "@/lib/return-focus";
import { useIsDesktop } from "@/lib/use-media-query";
import { IconButton } from "./Button";
import { BackIcon, CloseIcon } from "./icons";

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /**
   * Stands in for the visible title, in the header row (opposite the close button on desktop): something that already
   * says what the sheet is (the capture sheet's segment, "New idea" · "This print"). The title stays for screen readers,
   * and the description sits under it.
   */
  lead?: ReactNode;
  /** A small picture before the title (which print this sheet is about, when its title is the build's name). */
  titleMark?: ReactNode;
  description?: ReactNode;
  /** Sticky actions at the bottom (phone) or footer (desktop). */
  footer?: ReactNode;
  /** A step back, as a chevron before the title (a sheet with a second step). */
  back?: { label: string; onClick: () => void };
  /** Small buttons at the right of the header, beside the title (stepping between things): next to the close button on desktop. */
  headerActions?: ReactNode;
  /**
   * How it appears on desktop: a centered "dialog" for quick, focused tasks
   * (capture), or a "panel" sliding in from the right for detail views.
   * On phones it is always a bottom sheet.
   */
  desktop?: "dialog" | "panel";
  /** A wider desktop dialog, for content that sits in columns (the shortcut list); as a panel, wide enough for two columns beside a picture. */
  wide?: boolean;
  /**
   * A desktop panel with no scrim and no lock on the page: what it changes shows beside it (a model's slicing
   * settings, whose result stays in view). A press outside, or Esc, closes it. Phones still get the bottom sheet.
   */
  modeless?: boolean;
  /** On phones, as tall as a sheet gets instead of as tall as its content (the compare sheet's two attempts). */
  tall?: boolean;
  /** The body fills the sheet edge to edge, with no padding or scrolling, for content that draws itself (the 3D view). Taller, and wider on desktop. */
  fill?: boolean;
  children: ReactNode;
}

/**
 * Radix's dialog, for an overlay of the design system that isn't a sheet (ui/LargePhotos.tsx): taken from here, it
 * stays in this module's chunk instead of becoming a chunk of its own that every page's preload list must name.
 */
export { Dialog };

/** A press on a toast (Undo) isn't "outside" the sheet: it must not close it. */
const keepOpenForToast = (event: { target: EventTarget | null; preventDefault: () => void }) => {
  if (event.target instanceof Element && event.target.closest("[data-sonner-toaster]")) event.preventDefault();
};

/** What can take focus first in a sheet's body (disabled and hidden controls left out). */
const FOCUSABLE =
  "input:not([type=hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])";

/**
 * Whether a sheet's body has scrolled under its header: the header then shows a hairline, where it is otherwise as
 * plain as the sheet. Only flips at the edge, so scrolling doesn't re-render.
 */
function useScrolled(open: boolean) {
  const [scrolled, setScrolled] = useState(false);
  // A closed sheet's body unmounts and its scroll resets: so does the hairline.
  if (!open && scrolled) setScrolled(false);
  return {
    scrolled,
    onScroll: (event: { currentTarget: HTMLElement }) => setScrolled(event.currentTarget.scrollTop > 1),
  };
}

/** The header's own edge: invisible at rest, a hairline while the body is scrolled under it. */
const headerEdge = (scrolled: boolean) =>
  cn("border-b transition-colors duration-150", scrolled ? "border-hairline" : "border-transparent");

/**
 * The one overlay. Bottom sheet on phones (drag down to dismiss, thumb-reach
 * actions), dialog or side panel on desktop. Never an "are you sure?" box:
 * deletes use an undo toast instead.
 */
export function Sheet(props: SheetProps) {
  const isDesktop = useIsDesktop();
  return isDesktop ? <DesktopSheet {...props} /> : <PhoneSheet {...props} />;
}

function PhoneSheet({
  open,
  onOpenChange,
  title,
  lead,
  titleMark,
  description,
  footer,
  headerActions,
  back,
  tall,
  fill,
  children,
}: SheetProps) {
  const returnFocus = useReturnFocus(open);
  const { scrolled, onScroll } = useScrolled(open);
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} repositionInputs={false}>
      <Drawer.Portal>
        <Drawer.Overlay className="bg-scrim fixed inset-0 z-40" />
        <Drawer.Content
          // vaul leaves focus on what opened the sheet (so no field grabs it and pops the keyboard up):
          // move it to the sheet itself, so Tab starts inside and stays there. A field that asked for focus keeps it.
          onOpenAutoFocus={(event) => {
            const sheet = event.currentTarget;
            if (!(sheet instanceof HTMLElement)) return;
            requestAnimationFrame(() => {
              // Nor the stand-in that holds the keyboard up for the sheet's field (lib/keyboard-proxy.ts): moving it
              // to the sheet would drop the keyboard.
              if (!sheet.contains(document.activeElement) && !keyboardProxy()) sheet.focus({ preventScroll: true });
            });
          }}
          onCloseAutoFocus={returnFocus}
          onInteractOutside={keepOpenForToast}
          // Sits on the keyboard when it is up (lib/viewport.ts), so the footer's button stays in view.
          className={cn(
            "sg-lifted-surface bg-lifted shadow-float fixed inset-x-0 bottom-[var(--sg-keyboard-inset)] z-50 flex flex-col rounded-t-xl focus:outline-none",
            tall || fill
              ? "h-[min(92dvh,calc(var(--sg-visible-height)-var(--sg-safe-top)-0.75rem))]"
              : "max-h-[min(92dvh,calc(var(--sg-visible-height)-var(--sg-safe-top)-0.75rem))]",
          )}
        >
          <div className="rounded-pill bg-ink/15 mx-auto mt-2.5 mb-1 h-1.5 w-10 shrink-0" aria-hidden />
          <div className={cn("shrink-0", headerEdge(scrolled))}>
            <div className={cn("flex justify-between gap-3 px-5 pt-2 pb-1", lead ? "items-center" : "items-start")}>
              {back && <IconButton icon={BackIcon} label={back.label} onClick={back.onClick} className="-ml-2.5" />}
              {titleMark}
              <div className="min-w-0 flex-1">
                <Drawer.Title
                  className={cn(
                    "font-display text-title text-ink line-clamp-3 font-semibold break-words",
                    !!lead && "sr-only",
                  )}
                >
                  {title}
                </Drawer.Title>
                {lead}
                {!lead && description ? (
                  <Drawer.Description className="text-small text-ink-faint mt-0.5">{description}</Drawer.Description>
                ) : !lead ? (
                  <Drawer.Description className="sr-only">{title}</Drawer.Description>
                ) : null}
              </div>
              {headerActions && <div className="-mr-2 flex shrink-0 items-center gap-1">{headerActions}</div>}
            </div>
            {lead && (
              <Drawer.Description className="text-small text-ink-faint px-5 pt-1 pb-2">
                {description ?? title}
              </Drawer.Description>
            )}
          </div>
          {fill ? (
            <div className="min-h-0 flex-1 overflow-hidden pt-2">{children}</div>
          ) : (
            <div
              onScroll={onScroll}
              className="scroll-fade min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-3 pb-6"
            >
              {children}
            </div>
          )}
          {footer && (
            <div className="flex shrink-0 items-center gap-3 px-5 pt-2 pb-[max(1rem,var(--sg-safe-bottom))]">
              {footer}
            </div>
          )}
          {!footer && <div className="pb-safe" />}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

function DesktopSheet({
  open,
  onOpenChange,
  title,
  lead,
  titleMark,
  description,
  footer,
  headerActions,
  back,
  desktop = "dialog",
  wide,
  modeless,
  fill,
  children,
}: SheetProps) {
  const isPanel = desktop === "panel";
  const returnFocus = useReturnFocus(open);
  const body = useRef<HTMLDivElement>(null);
  const { scrolled, onScroll } = useScrolled(open);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} modal={!(isPanel && modeless)}>
      <Dialog.Portal>
        {!(isPanel && modeless) && <Dialog.Overlay className="sg-overlay bg-scrim fixed inset-0 z-40" />}
        <Dialog.Content
          // Keyboard use starts where the task does: the first control in the body (the note to write, the outcome
          // to pick), not the header's arrows or Close. Something in the body that took focus itself keeps it.
          onOpenAutoFocus={(event) => {
            const content = body.current;
            if (!content) return;
            if (content.contains(document.activeElement)) return event.preventDefault();
            // The first one that is drawn: hidden file inputs and collapsed controls can't take focus.
            // A body can name its own landing place with data-autofocus (the 3D view's stage).
            const first =
              content.querySelector<HTMLElement>("[data-autofocus]") ??
              [...content.querySelectorAll<HTMLElement>(FOCUSABLE)].find(
                (element) => element.getClientRects().length > 0,
              );
            if (!first) return;
            event.preventDefault();
            // A radio group is entered at the one that is picked (as Tab does), not at its first.
            const picked =
              first instanceof HTMLInputElement && first.type === "radio" && !first.checked
                ? [
                    ...content.querySelectorAll<HTMLInputElement>(
                      `input[type=radio][name="${CSS.escape(first.name)}"]`,
                    ),
                  ].find((radio) => radio.checked && !radio.disabled)
                : undefined;
            (picked ?? first).focus({ preventScroll: true });
          }}
          onCloseAutoFocus={returnFocus}
          onInteractOutside={(event) => {
            keepOpenForToast(event);
            // A modeless panel stays open for the control that opens it (data-keeps-panel): pressing it again is not
            // "outside", which would close the panel and open it anew.
            if (modeless && event.target instanceof Element && event.target.closest("[data-keeps-panel]"))
              event.preventDefault();
          }}
          className={cn(
            "sg-lifted-surface bg-lifted shadow-float fixed z-50 flex flex-col focus:outline-none",
            isPanel
              ? cn("sg-panel inset-y-3 right-3 w-full rounded-xl", wide ? "max-w-[44rem]" : "max-w-md")
              : cn(
                  "sg-dialog left-1/2 w-full -translate-x-1/2 rounded-xl",
                  fill
                    ? "top-[3vh] h-[94vh] max-w-7xl overflow-hidden"
                    : wide
                      ? "top-[8vh] max-h-[84vh] max-w-4xl"
                      : "top-[14vh] max-h-[82vh] max-w-xl",
                ),
          )}
        >
          <div className={cn("shrink-0", headerEdge(scrolled))}>
            <div className={cn("flex justify-between gap-4 px-6 pt-5 pb-1", lead ? "items-center" : "items-start")}>
              {back && (
                <IconButton
                  icon={BackIcon}
                  label={back.label}
                  onClick={back.onClick}
                  size="sm"
                  className="-mt-0.5 -ml-2"
                />
              )}
              {titleMark}
              <div className="min-w-0 flex-1">
                <Dialog.Title
                  className={cn(
                    "font-display text-title text-ink line-clamp-3 font-semibold break-words",
                    !!lead && "sr-only",
                  )}
                >
                  {title}
                </Dialog.Title>
                {lead}
                {!lead && description ? (
                  <Dialog.Description className="text-small text-ink-faint mt-0.5">{description}</Dialog.Description>
                ) : !lead ? (
                  <Dialog.Description className="sr-only">{title}</Dialog.Description>
                ) : null}
              </div>
              <div className="-mt-0.5 -mr-2 flex shrink-0 items-center gap-0.5">
                {headerActions}
                <Dialog.Close asChild>
                  <IconButton icon={CloseIcon} label="Close" title="Close (Esc)" size="sm" />
                </Dialog.Close>
              </div>
            </div>
            {lead && (
              <Dialog.Description className="text-small text-ink-faint px-6 pt-1 pb-2">
                {description ?? title}
              </Dialog.Description>
            )}
          </div>
          <div
            ref={body}
            onScroll={fill ? undefined : onScroll}
            className={
              fill
                ? "min-h-0 flex-1 overflow-hidden pt-3"
                : "scroll-fade min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-3 pb-8"
            }
          >
            {children}
          </div>
          {footer && (
            <div className="bg-paper/60 flex shrink-0 items-center gap-3 rounded-b-xl px-6 py-3.5">{footer}</div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
