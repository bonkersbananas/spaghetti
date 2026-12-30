import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, type ReactNode, Suspense, useRef, useState } from "react";
import {
  ArchiveIcon,
  MoreIcon,
  MoveDownIcon,
  MoveIntoIcon,
  MoveUpIcon,
  ReopenIcon,
  TrashIcon,
  UpNextIcon,
  WishIcon,
} from "@/components/ui/icons";
import { Popover, PopoverClose } from "@/components/ui/Popover";
import { Sheet } from "@/components/ui/Sheet";
import { toast } from "@/components/ui/Toast";
import { archiveIdea } from "@/lib/archive";
import { cn } from "@/lib/cn";
import { deleteItem, type ItemView } from "@/lib/items";
import { shortWhyNotMove, whyNotMove } from "@/lib/move";
import { sessionQuery } from "@/lib/queries";
import { canEdit } from "@/lib/read-only";
import { useIsDesktop } from "@/lib/use-media-query";
import { toggleWishlist, useWishlistIds } from "@/lib/wishlist";
import type { UpNextMenu } from "./IdeaCard";

const MoveToBuildSheet = lazy(() => import("./MoveToBuildSheet").then((m) => ({ default: m.MoveToBuildSheet })));

/** The card's "…" button: Up next, where it stands in the queue, your wishlist and adding it to a build. A link can't hold a button, so it sits over the card. */
export function CardMenu({
  menu,
  name,
  item,
  compact,
  slim,
  tile,
  sheet,
  controlled,
  noButton,
}: {
  menu: UpNextMenu;
  name: string;
  item: ItemView;
  /** On a mini card: a small round button over the photo's top-right corner, not under the card; with a mouse it shows on hover or focus, on touch screens always. */
  compact?: boolean;
  /** On a one-line mini card (MiniCard `slim`, phones): a quiet "…" at the card's right end, centred on its line. */
  slim?: boolean;
  /** On an inbox tile (MiniCard `tile`): the compact button a size smaller and nearer the corner, so a phone's three-across tile keeps its picture. */
  tile?: boolean;
  /** The sheet even on a wide window: where the menu is opened by a long press on a touch screen (an inbox tile on an iPad). */
  sheet?: boolean;
  /** Opened and closed from outside (a tile's long press); the menu mounts as it first opens. */
  controlled?: { open: boolean; onOpenChange: (open: boolean) => void };
  /** No "…" of its own: only `controlled` opens it (touch tiles carry no dot; a long press is the way in). */
  noButton?: boolean;
}) {
  const wide = useIsDesktop();
  const isDesktop = wide && !sheet;
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlled ? controlled.open : ownOpen;
  const setOpen = controlled ? controlled.onOpenChange : setOwnOpen;
  // A closed phone sheet still costs a vaul root with its scroll and resize listeners, and every card has one:
  // mount it with the first tap (it stays mounted afterwards, so closing animates).
  const [asked, setAsked] = useState(false);
  // The build picker is its own chunk, fetched when the row is first chosen.
  const [moving, setMoving] = useState<"closed" | "open">("closed");
  const [moveAsked, setMoveAsked] = useState(false);
  const queryClient = useQueryClient();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const me = useQuery(sessionQuery).data?.id;
  const wished = useWishlistIds(me).includes(menu.wish?.id ?? "");
  const rowBase =
    "text-body hover:bg-ink/5 focus-visible:bg-ink/5 flex min-h-12 w-full items-center gap-3 rounded-md px-3 text-left outline-none md:min-h-11";
  const row = `${rowBase} text-ink`;
  // The card leaves, and its ⋯ with it (deleted or archived): focus goes to a neighbour's ⋯ (else the list), not to the
  // page's top. Call it before the change; the returned function runs after.
  const leaving = () => {
    const card = triggerRef.current?.closest("li");
    const next = card?.nextElementSibling ?? card?.previousElementSibling;
    const list = card?.parentElement;
    return () => {
      if (!isDesktop) return;
      setTimeout(() => {
        const target = next?.isConnected
          ? next.querySelector<HTMLElement>("button[title='Options']")
          : list?.isConnected
            ? list
            : document.querySelector<HTMLElement>("main [data-picks]");
        if (target && !target.hasAttribute("tabindex") && target.tagName === "UL") target.tabIndex = -1;
        target?.focus({ preventScroll: true });
      }, 50);
    };
  };
  // Refused anyway, so shown disabled with its short reason instead of offered (what the thread holds is known once it has loaded).
  const notMovable = whyNotMove(queryClient, item);
  const actions = (
    <div className="flex flex-col">
      {menu.onBringBack ? (
        <MenuRow onSelect={menu.onBringBack} className={row} close={isDesktop ? undefined : () => setOpen(false)}>
          <ReopenIcon size={20} aria-hidden />
          Bring back
        </MenuRow>
      ) : (
        <MenuRow onSelect={menu.onToggle} className={row} close={isDesktop ? undefined : () => setOpen(false)}>
          <UpNextIcon size={20} aria-hidden />
          {menu.queued ? "Take off Up next" : "Up next"}
        </MenuRow>
      )}
      {menu.onMoveUp && (
        <MenuRow onSelect={menu.onMoveUp} className={row} close={isDesktop ? undefined : () => setOpen(false)}>
          <MoveUpIcon size={20} aria-hidden />
          Move up
        </MenuRow>
      )}
      {menu.onMoveDown && (
        <MenuRow onSelect={menu.onMoveDown} className={row} close={isDesktop ? undefined : () => setOpen(false)}>
          <MoveDownIcon size={20} aria-hidden />
          Move down
        </MenuRow>
      )}
      {menu.wish && me && !menu.onBringBack && (
        <MenuRow
          onSelect={() => menu.wish && toggleWishlist(queryClient, me, menu.wish)}
          className={row}
          close={isDesktop ? undefined : () => setOpen(false)}
        >
          <WishIcon size={20} weight={wished ? "fill" : "regular"} aria-hidden />
          {wished ? "Take off your wishlist" : "Add to your wishlist"}
        </MenuRow>
      )}
      {!menu.onBringBack && (
        <MenuRow
          disabled={!!notMovable}
          onSelect={() => {
            const why = whyNotMove(queryClient, item);
            if (why) return toast.message("It stays where it is", why);
            setMoveAsked(true);
            setMoving("open");
          }}
          className={notMovable ? cn(row, "items-start py-3") : row}
          close={isDesktop ? undefined : () => setOpen(false)}
        >
          <MoveIntoIcon size={20} aria-hidden className={notMovable ? "mt-0.5" : undefined} />
          <span className="min-w-0">
            Add to a build…
            {notMovable && <span className="text-small text-ink-faint block">{shortWhyNotMove(notMovable)}</span>}
          </span>
        </MenuRow>
      )}
      {menu.canArchive && (
        <MenuRow
          onSelect={() => {
            if (!canEdit(item.pending)) return;
            const refocus = leaving();
            archiveIdea(queryClient, item);
            refocus();
          }}
          className={row}
          close={isDesktop ? undefined : () => setOpen(false)}
        >
          <ArchiveIcon size={20} aria-hidden />
          Archive
        </MenuRow>
      )}
      <MenuRow
        onSelect={() => {
          // Offline it only says so (and nothing leaves): focus stays where it is.
          if (!canEdit(item.pending)) return;
          const refocus = leaving();
          deleteItem(queryClient, item);
          refocus();
        }}
        className={`${rowBase} menu-apart text-tomato-ink`}
        close={isDesktop ? undefined : () => setOpen(false)}
      >
        <TrashIcon size={20} aria-hidden />
        Delete idea
      </MenuRow>
    </div>
  );
  const picker = moveAsked && (
    <Suspense fallback={null}>
      <MoveToBuildSheet
        open={moving === "open"}
        onOpenChange={(next) => setMoving(next ? "open" : "closed")}
        idea={item}
      />
    </Suspense>
  );
  // Over the card's bottom-right corner, at the end of the avatar's row: the photo and a note's words stay clear.
  const button = (
    <button
      ref={triggerRef}
      type="button"
      aria-label={`Options for ${name}`}
      title="Options"
      onClick={
        isDesktop
          ? undefined
          : () => {
              setAsked(true);
              setOpen(true);
            }
      }
      className={
        slim
          ? "pressable focus-ring touch-target text-ink-faint hover:text-ink absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full"
          : compact
            ? `pressable focus-ring touch-target bg-veil text-on-veil absolute ${tile ? "top-1.5 right-1.5 size-6" : "top-2 right-2 size-7"} flex items-center justify-center rounded-full backdrop-blur-md [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:transition-opacity [@media(hover:hover)_and_(pointer:fine)]:group-focus-within/mini:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:group-hover/mini:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:data-[state=open]:opacity-100`
            : "pressable focus-ring touch-target text-ink-soft hover:bg-ink/5 hover:text-ink absolute right-1 bottom-3 flex size-10 items-center justify-center rounded-full transition-colors"
      }
    >
      <MoreIcon size={compact || slim ? 16 : 20} weight="bold" aria-hidden />
    </button>
  );
  if (!isDesktop) {
    return (
      <>
        {!noButton && button}
        {(asked || open) && (
          <Sheet
            open={open}
            onOpenChange={setOpen}
            title={name}
            description="Up next is the queue you share; your wishlist is your own top ideas."
          >
            {actions}
          </Sheet>
        )}
        {picker}
      </>
    );
  }
  return (
    <>
      <Popover label={`Options for ${name}`} side="bottom" align="end" size="compact" trigger={button}>
        {actions}
      </Popover>
      {picker}
    </>
  );
}

/** One action in the menu; on desktop the popover closes around it, on phones the sheet is closed by hand. */
function MenuRow({
  onSelect,
  close,
  className,
  disabled,
  children,
}: {
  onSelect: () => void;
  close?: () => void;
  className: string;
  /** Can't be done now: faint, and it does nothing (the row's own words say why). */
  disabled?: boolean;
  children: ReactNode;
}) {
  const button = (
    <button
      type="button"
      className={cn(className, "disabled:text-ink-ghost disabled:pointer-events-none")}
      disabled={disabled}
      onClick={() => {
        onSelect();
        close?.();
      }}
    >
      {children}
    </button>
  );
  return close ? button : <PopoverClose asChild>{button}</PopoverClose>;
}
