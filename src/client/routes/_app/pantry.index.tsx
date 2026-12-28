import type { Spool } from "@shared/api";
import { recipesFor } from "@shared/recipes";
import { spoolName } from "@shared/spools";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import { AmsLoadout } from "@/components/pantry/Ams";
import { RunningLow } from "@/components/pantry/RunningLow";
import { SpoolCard, SpoolChip } from "@/components/pantry/SpoolCard";
import { SpoolRow } from "@/components/pantry/SpoolRow";
import { PageHeader } from "@/components/shell/PageHeader";
import { ActionBar } from "@/components/ui/ActionBar";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { PlusIcon, PrinterIcon } from "@/components/ui/icons";
import { Section } from "@/components/ui/Section";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Skeleton } from "@/components/ui/Skeleton";
import { toast } from "@/components/ui/Toast";
import { shortcutCaps, useHotkeys } from "@/lib/hotkeys";
import { useListPicker } from "@/lib/list-picker";
import { scrollBehavior } from "@/lib/motion";
import { useScreenActions } from "@/lib/palette";
import { printerQuery, spoolsQuery, waitsFor } from "@/lib/pantry-queries";
import { loadSlot } from "@/lib/pantry-slots";
import { COMPACT_ABOVE, type PantryDensity, type PantryView, usePantryDensity, usePantryView } from "@/lib/pantry-view";
import { preloaded } from "@/lib/preloaded";
import { canEdit, useReadOnly } from "@/lib/read-only";
import { recipesQuery } from "@/lib/recipes-query";
import { useReplaySpoolPhotos } from "@/lib/replay-spool-photos";
import { useRunningLow } from "@/lib/running-low";
import { addedToastId, useSpoolJustAdded } from "@/lib/spool-added";
import { useIsDesktop } from "@/lib/use-media-query";
import { useWarmSoon } from "@/lib/warm-soon";

// The sheet is not part of the pantry's first load: it is fetched just after the page, or at the first key press or
// touch, and mounts the first time it opens, straight from the loaded module (through React.lazy it suspended at that
// first open, and React held its reveal back ~300 ms after the tap: see lib/preloaded.ts).
const addSpoolSheet = preloaded(() => import("@/components/pantry/AddSpoolSheet"));
const warmAddSpoolSheet = () => addSpoolSheet.start();

export const Route = createFileRoute("/_app/pantry/")({
  validateSearch: (search: Record<string, unknown>): { add?: boolean } =>
    search.add === true || search.add === "true" ? { add: true } : {},
  component: Pantry,
});

const compactGrid = "grid grid-cols-3 gap-2";
const grid = "grid grid-cols-2 gap-3 md:gap-4 md:max-lg:grid-cols-1 xl:grid-cols-3";

// Only a bare pantry draws it.
const PantryJar = lazy(() => import("@/components/illustrations/PantryJar").then((m) => ({ default: m.PantryJar })));
const GroupRecipes = lazy(() => import("@/components/recipes/GroupRecipes").then((m) => ({ default: m.GroupRecipes })));

/** The recipes of a group, fetched as code only when the group has one (a pantry with none never loads them). */
function GroupRecipesIfAny({ material }: { material: string }) {
  const { data } = useQuery(recipesQuery);
  if (!data || recipesFor(data, { material }).length === 0) return null;
  return (
    <Suspense fallback={null}>
      <GroupRecipes material={material} />
    </Suspense>
  );
}

/** Spools grouped by material, the most stocked first; the empty ones last. */
function groups(spools: Spool[]): Array<{ material: string; spools: Spool[] }> {
  const byMaterial = new Map<string, Spool[]>();
  for (const spool of spools) {
    // PLA+ sits with PLA (its own line still says PLA+).
    const upper = spool.material.trim().toUpperCase();
    const key = upper === "PLA+" ? "PLA" : upper;
    byMaterial.set(key, [...(byMaterial.get(key) ?? []), spool]);
  }
  const order = (spool: Spool) => (spool.remaining === "empty" ? 1 : 0);
  return [...byMaterial.entries()]
    .map(([material, list]) => ({
      material,
      spools: list.sort((a, b) => order(a) - order(b) || (a.colorName ?? "").localeCompare(b.colorName ?? "")),
    }))
    .sort((a, b) => b.spools.length - a.spools.length || a.material.localeCompare(b.material));
}

/** In the list, what needs attention comes first: low, half, full, and the empty ones last. */
const LIST_ORDER: Record<Spool["remaining"], number> = { low: 0, half: 1, full: 2, empty: 3 };
const byRemaining = (a: Spool, b: Spool) =>
  LIST_ORDER[a.remaining] - LIST_ORDER[b.remaining] || (a.colorName ?? "").localeCompare(b.colorName ?? "");

/**
 * Brings the spool just added into view in All spools: smooth, only if it isn't already visible, and not once the person
 * has scrolled or pressed a key since (the sheet's close takes a beat, so it tries for a second or so).
 */
function useBringIntoView(id: string | null) {
  useEffect(() => {
    if (!id) return;
    let stop = false;
    let timer: number | undefined;
    const cancel = () => {
      stop = true;
      window.clearTimeout(timer);
    };
    const events = ["wheel", "touchstart", "keydown"] as const;
    for (const name of events) window.addEventListener(name, cancel, { passive: true, once: true });
    const started = Date.now();
    const attempt = () => {
      if (stop) return;
      const row = document.querySelector<HTMLElement>(`main [data-spool="${CSS.escape(id)}"]`);
      if (!row) {
        if (Date.now() - started < 1500) timer = window.setTimeout(attempt, 100);
        return;
      }
      const rect = row.getBoundingClientRect();
      // Clear of the sticky top and the phone's action bar.
      if (rect.top < 72 || rect.bottom > window.innerHeight - 96) {
        row.scrollIntoView({ block: "center", behavior: scrollBehavior() });
      }
    };
    timer = window.setTimeout(attempt, 250);
    return () => {
      cancel();
      for (const name of events) window.removeEventListener(name, cancel);
    };
  }, [id]);
}

function Pantry() {
  useListPicker();
  useReplaySpoolPhotos();
  const justAdded = useSpoolJustAdded();
  useBringIntoView(justAdded);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const { data: spools, isPending: spoolsPending } = useQuery(spoolsQuery);
  // What is loaded is asked for with the spools, not once they are drawn: the AMS said "0 of 4 loaded" until its answer
  // came, then grew and pushed the shelf down. (Once that has failed, the shelf shows without it, and stays.)
  const isPending = waitsFor(useQuery(printerQuery)) || spoolsPending;
  const { add } = Route.useSearch();
  const { low } = useRunningLow();
  // Cards or a list, remembered on this device. Phones always show cards.
  const [storedView, setView] = usePantryView();
  const view: PantryView = isDesktop ? storedView : "cards";
  // Phones: with many spools the compact view (three across) is where it starts; a choice made here is remembered.
  const [storedDensity, setDensity] = usePantryDensity();
  const many = (spools?.length ?? 0) > COMPACT_ABOVE;
  const compact = !isDesktop && (storedDensity ?? (many ? "compact" : "tiles")) === "compact";
  const [adding, setAdding] = useState<{ open: boolean; slot: string | null }>({ open: !!add, slot: null });
  // Offline, the pantry is only for reading (see lib/read-only.ts).
  const readOnly = useReadOnly();
  const [sheetWanted, setSheetWanted] = useState(!!add);
  if (adding.open && !sheetWanted) setSheetWanted(true);
  useWarmSoon(warmAddSpoolSheet);
  const loadedSheet = addSpoolSheet.use();
  if (sheetWanted && !loadedSheet) void warmAddSpoolSheet();
  const AddSpoolSheet = sheetWanted ? loadedSheet?.AddSpoolSheet : undefined;
  const openAdd = (slot: string | null = null) => canEdit() && setAdding({ open: true, slot });
  useHotkeys({ pantryAdd: () => openAdd() });
  useScreenActions(
    "The pantry",
    readOnly
      ? []
      : [
          {
            id: "pantry-add",
            label: "Add a spool",
            icon: PlusIcon,
            keywords: "new filament",
            shortcut: "pantryAdd",
            run: () => openAdd(),
          },
        ],
  );

  const loaded = spools?.filter((spool) => spool.slot).length ?? 0;
  const subtitle = spools?.length
    ? `${spools.length} ${spools.length === 1 ? "spool" : "spools"} on hand, ${loaded} loaded in the printer.`
    : "Every spool on hand, and what's loaded in the AMS.";

  // On phones the "All spools" heading, with its choice, comes only with many spools (or while Compact is chosen).
  const underAll = isDesktop || many || compact;
  // The spools by material: under "All spools" on desktop, straight on the page on phones.
  const materials = (
    <div className="flex flex-col gap-10 md:gap-12">
      {groups(spools ?? []).map((group) => (
        <Section
          key={group.material}
          id={`material-${group.material}`}
          // Under "All spools" on desktop; on phones, where that heading isn't drawn, they are the page's own sections.
          as={underAll ? "h3" : "h2"}
          title={group.material}
          count={group.spools.length}
          size={view === "list" ? "overline" : "title"}
        >
          {view === "list" ? (
            <ul
              data-picks
              className="bg-cream shadow-soft overflow-hidden rounded-lg"
              aria-label={`${group.material} spools`}
            >
              {[...group.spools].sort(byRemaining).map((spool) => (
                <SpoolRow key={spool.id} spool={spool} draggable={!readOnly} marked={spool.id === justAdded} />
              ))}
            </ul>
          ) : compact ? (
            <ul data-picks className={compactGrid} aria-label={`${group.material} spools`}>
              {group.spools.map((spool) => (
                <SpoolChip key={spool.id} spool={spool} marked={spool.id === justAdded} />
              ))}
            </ul>
          ) : (
            <ul data-picks className={grid} aria-label={`${group.material} spools`}>
              {group.spools.map((spool) => (
                <SpoolCard
                  key={spool.id}
                  spool={spool}
                  draggable={isDesktop && !readOnly}
                  heading={group.material}
                  marked={spool.id === justAdded}
                />
              ))}
            </ul>
          )}
          <GroupRecipesIfAny material={group.material} />
        </Section>
      ))}
    </div>
  );

  return (
    <>
      <PageHeader
        title="Pantry"
        subtitle={subtitle}
        actions={
          <>
            <Link to="/printer" className="focus-ring rounded-md">
              <Button variant="quiet" icon={PrinterIcon} tabIndex={-1}>
                Printer
              </Button>
            </Link>
            <Button
              variant="secondary"
              icon={PlusIcon}
              shortcut={shortcutCaps("pantryAdd")}
              disabled={readOnly}
              onClick={() => openAdd()}
            >
              Add spool
            </Button>
          </>
        }
      />
      {isPending ? (
        <div className="flex flex-col gap-10" aria-hidden>
          <Skeleton className="h-44 w-full rounded-xl md:max-w-2xl" />
          <div className={grid}>
            {Array.from({ length: 4 }, (_, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity.
              <Skeleton key={index} className="h-44 rounded-lg md:h-[4.75rem]" />
            ))}
          </div>
        </div>
      ) : !spools?.length ? (
        <EmptyState
          illustration={
            <Suspense fallback={<div className="aspect-4/3 w-40" />}>
              <PantryJar />
            </Suspense>
          }
          title="The pantry's bare"
          action={
            <Button
              variant={isDesktop ? "secondary" : "primary"}
              icon={PlusIcon}
              disabled={readOnly}
              onClick={() => openAdd()}
            >
              Add a spool
            </Button>
          }
        >
          Add the spools on your shelf: snap the label, pick a material and a color. Then attempts can pick their
          filament from here, and each spool remembers how its prints went.
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-12 md:gap-16">
          <Section
            id="loaded"
            title="In the printer"
            aside={
              isDesktop && (
                <p className="text-small text-ink-faint">Drag a spool onto a slot, or click a slot to change it.</p>
              )
            }
          >
            <AmsLoadout readOnly={readOnly} onAddSpool={(slot) => openAdd(slot)} />
          </Section>
          <RunningLow low={low} />
          {underAll ? (
            <Section
              id="all-spools"
              title="All spools"
              count={spools.length}
              aside={
                isDesktop ? (
                  <SegmentedControl<PantryView>
                    label="View"
                    labelHidden
                    options={[
                      { value: "cards", label: "Cards" },
                      { value: "list", label: "List" },
                    ]}
                    value={view}
                    onChange={setView}
                    className="w-48"
                  />
                ) : (
                  // The same words as the desktop's: on a phone, List is the compact three-across view.
                  <SegmentedControl<PantryDensity>
                    label="View"
                    labelHidden
                    options={[
                      { value: "tiles", label: "Cards" },
                      { value: "compact", label: "List" },
                    ]}
                    value={compact ? "compact" : "tiles"}
                    onChange={setDensity}
                    className="w-48"
                  />
                )
              }
            >
              {materials}
            </Section>
          ) : (
            materials
          )}
        </div>
      )}
      {!isDesktop && (spools?.length ?? 0) > 0 && (
        <ActionBar>
          <Button
            variant="floating"
            size="lg"
            icon={PlusIcon}
            disabled={readOnly}
            onClick={() => openAdd()}
            className="mx-auto"
          >
            Add spool
          </Button>
        </ActionBar>
      )}
      {AddSpoolSheet && (
        <AddSpoolSheet
          open={adding.open}
          onOpenChange={(open) => setAdding((current) => ({ ...current, open }))}
          stayPut={!!adding.slot}
          slot={adding.slot}
          onAdded={(spool, saved, opens) => {
            const slot = adding.slot;
            if (!slot) {
              // The new spool lands in the list below the fold: say so, with the way to it (a label read goes there itself).
              if (!opens)
                toast.action(
                  "Added to the pantry",
                  {
                    label: "View",
                    onClick: () => void navigate({ to: "/pantry/$spoolId", params: { spoolId: spool.id } }),
                  },
                  spoolName(spool).title,
                  // The spool's own page takes it away when it opens (a tap on the card before the toast is gone).
                  addedToastId(spool.id),
                );
              return;
            }
            void loadSlot(queryClient, slot, spool.id, saved);
            // Loaded with the first spool added to a slot, not with the page.
            void import("@/lib/next-slot").then((m) => m.offerNextSlot(queryClient, slot, openAdd));
          }}
        />
      )}
    </>
  );
}
