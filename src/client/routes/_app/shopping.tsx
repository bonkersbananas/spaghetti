import type { ShoppingItem } from "@shared/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Reorder } from "motion/react";
import { type FormEvent, lazy, type RefObject, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { EmptyBasket } from "@/components/illustrations/EmptyBasket";
import { PageHeader } from "@/components/shell/PageHeader";
import { listHasSlot, ShoppingRow, useShoppingName } from "@/components/shopping/ShoppingRow";
import { Button } from "@/components/ui/Button";
import { checklistSurface } from "@/components/ui/Checklist";
import { ClaudeLine } from "@/components/ui/ClaudeLine";
import { DragHandle } from "@/components/ui/DragHandle";
import { EmptyState } from "@/components/ui/EmptyState";
import { TextField } from "@/components/ui/Field";
import { PlusIcon, PriceIcon } from "@/components/ui/icons";
import { Kbd } from "@/components/ui/Kbd";
import { OfferCard } from "@/components/ui/OfferCard";
import { Section } from "@/components/ui/Section";
import { Skeleton } from "@/components/ui/Skeleton";
import { toast } from "@/components/ui/Toast";
import { cn } from "@/lib/cn";
import { useHandleDrag } from "@/lib/handle-drag";
import { tap } from "@/lib/haptics";
import { shortcutCaps, useHotkeys } from "@/lib/hotkeys";
import { useScreenActions } from "@/lib/palette";
import { peopleQuery, sessionQuery } from "@/lib/queries";
import { canEdit, useReadOnly } from "@/lib/read-only";
import {
  addFieldFocus,
  addToShopping,
  moveShopping,
  removeShopping,
  reorderShopping,
  replayTicks,
  setBought,
  takeWaitingLine,
  untick,
  useAddField,
  useShopping,
  useToMatch,
  useWaitingLine,
} from "@/lib/shopping";
import { useMediaQuery } from "@/lib/use-media-query";

// Opened with a tap: their own chunks.
const MatchPricesSheet = lazy(() =>
  import("@/components/shopping/MatchPricesSheet").then((m) => ({ default: m.MatchPricesSheet })),
);
const ShoppingSheet = lazy(() =>
  import("@/components/shopping/ShoppingSheet").then((m) => ({ default: m.ShoppingSheet })),
);

export const Route = createFileRoute("/_app/shopping")({
  component: Shopping,
});

/**
 * A ticked thing moves to the other list, and its row is made anew there: a keyboard that ticked it would be left on the
 * page's body. Once the row has landed, focus goes to its box again (unless it has gone somewhere on purpose).
 */
function keepFocusOnTick() {
  const box = document.activeElement;
  const label =
    box instanceof HTMLElement && box.getAttribute("role") === "checkbox" ? box.getAttribute("aria-label") : null;
  if (!label) return;
  let tries = 0;
  const timer = window.setInterval(() => {
    const active = document.activeElement;
    if ((active && active !== document.body && active.getAttribute("aria-label") !== label) || ++tries > 20)
      return window.clearInterval(timer);
    const next = [...document.querySelectorAll<HTMLElement>('[role="checkbox"]')].find(
      (element) => element.getAttribute("aria-label") === label,
    );
    if (!next || next === active) return;
    next.focus({ preventScroll: true });
    window.clearInterval(timer);
  }, 100);
}

/** A name for one line of a toast: a long product name is cut at a word, with an ellipsis. */
function shortName(name: string, most = 26): string {
  if (name.length <= most) return name;
  const cut = name.slice(0, most + 1).replace(/[\s,;:·–-]+\S*$/, "");
  return `${cut.length > most / 2 ? cut : name.slice(0, most)}…`;
}

/** Bought things shown before "Show all". */
const BOUGHT_SHOWN = 8;

function Shopping() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(sessionQuery);
  const { data: people } = useQuery(peopleQuery);
  const { toBuy, bought, isPending, data, isFetchedAfterMount } = useShopping();
  const readOnly = useReadOnly();
  const [openId, setOpenId] = useState<string | null>(null);
  const [allBought, setAllBought] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // The thing the one "bought" toast is for: only unticking that one takes the toast away.
  const tickedToast = useRef<string | null>(null);
  const byId = new Map(people?.map((person) => [person.id, person]));
  // Without the session yet the tick still counts: the server knows who it is, and its copy replaces this one.
  const tick = (item: ShoppingItem, next: boolean, name: string) => {
    keepFocusOnTick();
    void setBought(queryClient, item, next, me?.id ?? null);
    // Ticked again the other way by hand: the "bought" toast's Undo has nothing left to undo.
    if (!next && tickedToast.current === item.id) toast.dismiss("shopping-tick");
  };
  // The "bought" toast comes with the tap, while the row still waits its short pause: its Undo then just takes the tick
  // back; once the tick has gone out, it puts the thing back where it was (below the list on a phone, beside it on a
  // laptop: the undo is in the toast, where the thumb is).
  const pending = (item: ShoppingItem, name: string, cancel: () => boolean) => {
    if (!canEdit()) return;
    const order = toBuy.map((thing) => thing.id);
    tickedToast.current = item.id;
    // One line, so it covers no more of the list than it must, right where the thumb ticks next.
    toast.undo(`${shortName(name)} bought`, {
      id: "shopping-tick",
      onUndo: () => {
        if (!cancel()) void untick(queryClient, item.id, order, me?.id ?? null);
      },
    });
  };
  const unpended = (item: ShoppingItem) => {
    if (tickedToast.current === item.id) toast.dismiss("shopping-tick");
  };
  const toMatch = useToMatch(toBuy);
  const [matching, setMatching] = useState(false);

  // A tick a closed page left waiting for its thing's add goes out now that the list is the server's.
  // Once per visit: later changes of the list are this page's own ticks, which are still on their way.
  const replayed = useRef(false);
  useEffect(() => {
    if (replayed.current || !isFetchedAfterMount || !data || !canEdit()) return;
    replayed.current = true;
    replayTicks(queryClient, data, me?.id ?? null);
  }, [isFetchedAfterMount, data, me?.id, queryClient]);

  const focusAdd = () => field.current?.focus();
  useHotkeys({ shoppingAdd: readOnly ? undefined : focusAdd });
  useScreenActions(
    "Shopping list",
    readOnly
      ? []
      : [
          { id: "shopping-add", label: "Add something to buy", icon: PlusIcon, shortcut: "shoppingAdd", run: focusAdd },
          ...(toMatch.length > 0
            ? [
                {
                  id: "shopping-match",
                  label: "Match prices",
                  icon: PriceIcon,
                  keywords: "prisjakt cheapest",
                  run: () => setMatching(true),
                },
              ]
            : []),
        ],
  );

  const shownBought = allBought ? bought : bought.slice(0, BOUGHT_SHOWN);
  const boughtSlot = listHasSlot(shownBought);
  const wide = useMediaQuery("(min-width: 80rem)");
  return (
    <>
      <PageHeader title="Shopping list" subtitle="What the printer needs next." />
      {/* On a laptop, two columns: the field and the offer over the list, and Bought beside the list, level with it. */}
      <div className="max-w-content xl:max-w-wide flex flex-col xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] xl:items-start xl:gap-x-14 xl:gap-y-5">
        <div className="flex flex-col gap-4 md:gap-5 xl:col-start-1 xl:row-start-1">
          <AddToList fieldRef={field} disabled={readOnly || !me} userId={me?.id} />
          {!readOnly && toMatch.length > 0 && <MatchOffer count={toMatch.length} onOpen={() => setMatching(true)} />}
        </div>
        <div className="mt-4 md:mt-5 xl:col-start-1 xl:row-start-2 xl:mt-0">
          {isPending && !data ? (
            <Skeleton className="h-60 w-full rounded-lg" aria-hidden />
          ) : toBuy.length ? (
            <ToBuyList
              items={toBuy}
              readOnly={readOnly}
              onTick={tick}
              onPending={pending}
              onUnpended={unpended}
              onOpen={setOpenId}
            />
          ) : bought.length ? (
            <p className="text-body text-ink-soft">Nothing left to buy. Add the next thing when you run low.</p>
          ) : (
            <EmptyState
              size="inline"
              illustration={<EmptyBasket />}
              title="The cupboard is full"
              action={
                <Button variant="secondary" icon={PlusIcon} disabled={readOnly || !me} onClick={focusAdd}>
                  Add the first thing
                </Button>
              }
            >
              When you run low on filament, glue or nozzles, add it here, or paste a shop's link and it names itself.
            </EmptyState>
          )}
        </div>
        {bought.length > 0 && (
          <Section
            id="shopping-bought"
            title="Bought"
            size="title"
            className="mt-12 md:mt-16 xl:col-start-2 xl:row-start-2 xl:mt-0"
            count={bought.length}
            aside={
              <Button variant="quiet" size="sm" disabled={readOnly} onClick={() => removeShopping(queryClient, bought)}>
                Clear
              </Button>
            }
          >
            <ul className={wide ? undefined : checklistSurface} aria-label="Bought">
              {shownBought.map((item, index) => (
                <li key={item.id}>
                  <ShoppingRow
                    item={item}
                    boughtBy={item.boughtBy ? byId.get(item.boughtBy) : undefined}
                    readOnly={readOnly}
                    last={index === shownBought.length - 1}
                    slot={boughtSlot}
                    onTick={(next, name) => tick(item, next, name)}
                    onOpen={() => setOpenId(item.id)}
                  />
                </li>
              ))}
            </ul>
            {bought.length > BOUGHT_SHOWN && !allBought && (
              <Button variant="quiet" size="sm" className="self-start" onClick={() => setAllBought(true)}>
                Show all {bought.length}
              </Button>
            )}
          </Section>
        )}
      </div>
      <Suspense fallback={null}>
        {openId && <ShoppingSheet itemId={openId} onOpenChange={(open) => !open && setOpenId(null)} />}
        {matching && <MatchPricesSheet ids={toMatch.map((item) => item.id)} onClose={() => setMatching(false)} />}
      </Suspense>
    </>
  );
}

/**
 * The one field that adds: words, a shop's link, a Prisjakt link or all of them on one line. Enter adds it at the top
 * and the field stays, ready for the next.
 */
function AddToList({
  fieldRef,
  disabled,
  userId,
}: {
  fieldRef: RefObject<HTMLInputElement | null>;
  disabled: boolean;
  userId?: string;
}) {
  const queryClient = useQueryClient();
  // A line typed and not yet added is still there after a reload or a killed tab; one that couldn't be added comes back.
  const [text, setText] = useAddField();
  const [focused, setFocused] = useState(false);
  // Words a refused add left while the field was busy: they come back here when it is left, and say so meanwhile.
  const waiting = useWaitingLine(userId);
  // A line that couldn't be added while the field was busy waits for it to be empty and left: now, or when it is.
  useEffect(() => takeWaitingLine(userId), [userId]);
  // A field removed while focused (leaving the screen) gets no blur: it says so as it goes.
  const inField = useRef(false);
  useEffect(
    () => () => {
      if (inField.current) addFieldFocus(false, undefined);
    },
    [],
  );
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!userId || !text.trim()) return;
    const sent = text;
    setText("");
    void addToShopping(queryClient, sent, userId, true);
    // Added with the button (the field left): a line waiting for the field comes in.
    takeWaitingLine(userId);
  }
  return (
    <div className="flex flex-col gap-2">
      <form onSubmit={submit} className="relative flex items-center gap-2">
        <TextField
          ref={fieldRef}
          aria-label="Add something to buy"
          icon={PlusIcon}
          value={text}
          disabled={disabled}
          placeholder="Filament, glue… or paste a link"
          enterKeyHint="done"
          autoComplete="off"
          className="min-w-0 flex-1"
          onFocus={() => {
            setFocused(true);
            inField.current = true;
            addFieldFocus(true, userId);
          }}
          onBlur={() => {
            setFocused(false);
            inField.current = false;
            addFieldFocus(false, userId);
          }}
          onChange={(event) => setText(event.target.value)}
        />
        {/* On desktop, inside the field: the shortcut while it waits; once typing, Enter adds. */}
        <Kbd
          keys={focused || text ? ["↵"] : shortcutCaps("shoppingAdd")}
          className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2"
        />
        {text.trim() && (
          <Button type="submit" variant="secondary" className="md:hidden" disabled={disabled}>
            Add
          </Button>
        )}
      </form>
      {waiting && (
        <p role="status" className="text-small text-ink-faint line-clamp-3 px-1 break-words">
          <span className="text-ink font-medium">{waiting}</span> goes back in the field when you leave it.
        </p>
      )}
    </div>
  );
}

/**
 * What's still to buy: drag a row by its handle (mouse or finger; the page doesn't scroll under it), or focus the
 * handle and use the arrow keys. The new order shows at once and is sent when the row is let go.
 */
function ToBuyList({
  items,
  readOnly,
  onTick,
  onPending,
  onUnpended,
  onOpen,
}: {
  items: ShoppingItem[];
  readOnly: boolean;
  onTick: (item: ShoppingItem, bought: boolean, name: string) => void;
  onPending: (item: ShoppingItem, name: string, cancel: () => boolean) => void;
  onUnpended: (item: ShoppingItem) => void;
  onOpen: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const slot = listHasSlot(items);
  const ids = items.map((item) => item.id);
  const key = ids.join();
  const [order, setOrder] = useState(ids);
  const [dragging, setDragging] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const handles = useRef(new Map<string, HTMLButtonElement>());
  const [focusId, setFocusId] = useState<string | null>(null);

  // Follow the cache (an add, the other person, the server's answer) unless a row is in the air.
  // biome-ignore lint/correctness/useExhaustiveDependencies: key stands for ids.
  useEffect(() => {
    if (!dragging) setOrder(ids);
  }, [key, dragging]);

  // A row moved with the keyboard keeps the focus on its handle, wherever React put the node.
  useLayoutEffect(() => {
    if (!focusId) return;
    const handle = handles.current.get(focusId);
    if (handle && document.activeElement !== handle) handle.focus({ preventScroll: false });
    setFocusId(null);
  }, [focusId]);

  const byId = new Map(items.map((item) => [item.id, item]));
  const sortable = !readOnly && items.length > 1;

  return (
    <>
      <Reorder.Group
        as="ul"
        axis="y"
        values={order}
        onReorder={setOrder}
        className={checklistSurface}
        aria-label="To buy"
      >
        {order.map((id, index) => {
          const item = byId.get(id);
          if (!item) return null;
          return (
            <ToBuyRow
              key={id}
              item={item}
              slot={slot}
              place={index + 1}
              last={index === order.length - 1}
              lifted={dragging === id}
              readOnly={readOnly}
              sortable={sortable}
              handleRef={(node) => {
                if (node) handles.current.set(id, node);
                else handles.current.delete(id);
              }}
              onDragStart={() => {
                setDragging(id);
                tap();
              }}
              onDragEnd={() => {
                setDragging(null);
                if (order.join() !== key) void reorderShopping(queryClient, order);
              }}
              onMove={(step, name) => {
                const at = order.indexOf(id) + step;
                if (at < 0 || at >= order.length) return;
                setFocusId(id);
                moveShopping(queryClient, items, id, step);
                setSaid(`${name}, now ${at + 1} of ${order.length}.`);
              }}
              onTick={(next, name) => onTick(item, next, name)}
              onPending={(name, cancel) => onPending(item, name, cancel)}
              onUnpended={() => onUnpended(item)}
              onOpen={() => onOpen(id)}
            />
          );
        })}
      </Reorder.Group>
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
    </>
  );
}

interface ToBuyRowProps {
  item: ShoppingItem;
  place: number;
  last: boolean;
  slot: boolean;
  lifted: boolean;
  readOnly: boolean;
  sortable: boolean;
  handleRef: (node: HTMLButtonElement | null) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onMove: (step: -1 | 1, name: string) => void;
  onTick: (bought: boolean, name: string) => void;
  onPending: (name: string, cancel: () => boolean) => void;
  onUnpended: () => void;
  onOpen: () => void;
}

function ToBuyRow({
  item,
  slot,
  place,
  last,
  lifted,
  readOnly,
  sortable,
  handleRef,
  onDragStart,
  onDragEnd,
  onMove,
  onTick,
  onPending,
  onUnpended,
  onOpen,
}: ToBuyRowProps) {
  const controls = useHandleDrag();
  const name = useShoppingName(item);
  return (
    <Reorder.Item
      value={item.id}
      // Motion makes the first item a tab stop that does nothing: the row's own buttons are the stops.
      tabIndex={-1}
      dragListener={false}
      dragControls={controls}
      drag={sortable ? "y" : false}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      whileDrag={{ scale: 1.02 }}
      className={cn("relative list-none", lifted && "z-10")}
    >
      <ShoppingRow
        item={item}
        slot={slot}
        readOnly={readOnly}
        lifted={lifted}
        last={last}
        onTick={onTick}
        onPending={onPending}
        onUnpended={onUnpended}
        onOpen={onOpen}
        handle={
          sortable ? (
            <DragHandle
              size="line"
              ref={handleRef}
              label={`Move ${name}, at ${place}`}
              onPointerDown={(event) => {
                event.preventDefault();
                controls.start(event);
              }}
              onMove={(step) => onMove(step, name)}
            />
          ) : undefined
        }
      />
    </Reorder.Item>
  );
}

/**
 * One offer for the whole list, at its top, in place of a chip on every row: Claude found Prisjakt pages for some
 * things, and one tap opens them all to check, each used only once someone says so.
 */
function MatchOffer({ count, onOpen }: { count: number; onOpen: () => void }) {
  return (
    <OfferCard
      title={count === 1 ? "One price to match" : `${count} prices to match`}
      detail={<ClaudeLine>Claude found the pages</ClaudeLine>}
      action={
        <Button variant="secondary" size="sm" className="touch-target relative" onClick={onOpen}>
          Match prices
        </Button>
      }
    />
  );
}
