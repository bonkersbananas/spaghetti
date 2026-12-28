import { type PrinterSetup, X2D } from "@shared/spools";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { lazy, type ReactNode, Suspense, useMemo, useState } from "react";
import { AmsLoadout } from "@/components/pantry/Ams";
import { LowPlace } from "@/components/pantry/LowPlace";
import { BridgeCard } from "@/components/printer/BridgeCard";
import { PrinterBedPlace } from "@/components/printer/PrinterBedPlace";
import type { SetupFields } from "@/components/printer/SetupForm";
import { SlicingDefaultsSkeleton } from "@/components/printer/SlicingDefaultsSkeleton";
import { UpkeepPlace } from "@/components/printer/UpkeepPlace";
import { PageHeader } from "@/components/shell/PageHeader";
import { IconButton } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { Fact, FactList } from "@/components/ui/FactList";
import { InfoIcon, MinusIcon, PantryIcon, PlusIcon } from "@/components/ui/icons";
import { MetaList } from "@/components/ui/MetaList";
import { SaveStatus } from "@/components/ui/SaveStatus";
import { Section } from "@/components/ui/Section";
import { Skeleton } from "@/components/ui/Skeleton";
import { printerQuery } from "@/lib/pantry-queries";
import { loadSlot, savePrinterSetup } from "@/lib/pantry-slots";
import { preloaded } from "@/lib/preloaded";
import { useReadOnly } from "@/lib/read-only";
import { unsent } from "@/lib/unsent";
import { useLiveFields } from "@/lib/use-autosave";
import { useIdle } from "@/lib/use-idle";
import { useWarmSoon } from "@/lib/warm-soon";

const LowUnderBays = lazy(() => import("@/components/pantry/LowUnderBays").then((m) => ({ default: m.LowUnderBays })));
const OnTheBed = lazy(() => import("@/components/printer/OnTheBed").then((m) => ({ default: m.OnTheBed })));
const Upkeep = lazy(() => import("@/components/printer/Upkeep").then((m) => ({ default: m.Upkeep })));
// Folded under "Setup": its own chunk, not part of the first load.
const setupForm = preloaded(() => import("@/components/printer/SetupForm"));
const AddSpoolSheet = lazy(() =>
  import("@/components/pantry/AddSpoolSheet").then((m) => ({ default: m.AddSpoolSheet })),
);

export const Route = createFileRoute("/_app/printer")({
  component: Printer,
});

function Printer() {
  const { data, isPending } = useQuery(printerQuery);
  return (
    <>
      <PageHeader title="Printer" subtitle="Set up here. Spaghetti never controls it." />
      {isPending || !data ? (
        <div className="flex flex-col gap-6" aria-hidden>
          <Skeleton className="h-36 w-full rounded-xl md:max-w-3xl" />
          <Skeleton className="h-52 w-full rounded-xl md:max-w-3xl" />
        </div>
      ) : (
        <Setup key="setup" initial={data.setup} />
      )}
    </>
  );
}

/** A shared Section whose id comes from its title. */
function PrinterSection({
  title,
  aside,
  description,
  size = "headline",
  as,
  children,
}: {
  title: string;
  aside?: ReactNode;
  description?: string;
  size?: "headline" | "title" | "overline";
  as?: "h2" | "h3";
  children: ReactNode;
}) {
  const id = `printer-${title.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <Section id={id} title={title} aside={aside} size={size} as={as} description={description}>
      {children}
    </Section>
  );
}

/** The folded setup in a line: the nozzles fitted and the plates owned. */
function setupWords(setup: PrinterSetup): string {
  const { main, auxiliary } = setup.nozzles;
  const nozzles =
    main.diameter === auxiliary.diameter
      ? `Two ${main.diameter}\u00A0mm nozzles`
      : `${main.diameter}\u00A0mm and ${auxiliary.diameter}\u00A0mm nozzles`;
  const plates = setup.plates.length === 1 ? "1 plate" : `${setup.plates.length} plates`;
  return `${nozzles} · ${plates}`;
}

function Setup({ initial }: { initial: PrinterSetup }) {
  const queryClient = useQueryClient();
  // Each part follows the server's copy (the other person's edit) except the one being edited here, and a
  // save sends only the parts changed here.
  const server = useMemo<SetupFields>(
    () => ({
      main: initial.nozzles.main,
      auxiliary: initial.nozzles.auxiliary,
      plates: initial.plates,
      amsUnits: initial.amsUnits,
      dryingDays: initial.dryingDays ?? {},
    }),
    [initial],
  );
  const { value, change, saveState } = useLiveFields<SetupFields>(
    server,
    ({ main, auxiliary, ...rest }) =>
      savePrinterSetup(queryClient, {
        ...rest,
        ...(main || auxiliary ? { nozzles: { ...(main && { main }), ...(auxiliary && { auxiliary }) } } : {}),
      }),
    { keepAs: "printer" },
  );
  const setup: PrinterSetup = {
    nozzles: { main: value.main, auxiliary: value.auxiliary },
    plates: value.plates,
    amsUnits: value.amsUnits,
    dryingDays: value.dryingDays,
  };
  const [adding, setAdding] = useState<string | null>(null);
  const idle = useIdle();
  useWarmSoon(() => setupForm.start());
  const SetupForm = setupForm.use()?.SetupForm;
  // Open from the start when slicing defaults were left unsent: they are saved by their own form, which only exists while it is open.
  const [setupOpen, setSetupOpen] = useState(() => unsent("slicing-defaults") !== undefined);
  if (setupOpen && !SetupForm) void setupForm.start();
  // The add-a-spool sheet's code loads with the first tap and stays mounted after, so it can slide away.
  const [sheetLoaded, setSheetLoaded] = useState(false);
  if (adding !== null && !sheetLoaded) setSheetLoaded(true);
  // Offline, the setup is only for reading (see lib/read-only.ts).
  const readOnly = useReadOnly();

  const units = setup.amsUnits;

  return (
    <div className="flex max-w-3xl flex-col gap-12 md:gap-16 xl:grid xl:max-w-6xl xl:grid-cols-2 xl:items-start xl:gap-x-14">
      {/* From 1280 the page is two columns: the machine and what it holds on the left, its upkeep on the right. */}
      <div className="flex flex-col gap-12 md:gap-16">
        {/* The page leads with the print on the bed (or says the bed is empty), as Today and Builds draw it. */}
        <Suspense fallback={<PrinterBedPlace />}>
          <OnTheBed />
        </Suspense>
        <PrinterSection title={X2D.name}>
          <div className="bg-cream shadow-soft flex flex-col gap-5 rounded-xl p-5 md:p-6">
            <div className="flex items-start justify-between gap-3">
              <span className="text-small text-ink-faint">
                Combo · {units === 0 ? "no AMS" : `${units} AMS 2 Pro`} · two nozzles
              </span>
              <SaveStatus state={saveState} />
            </div>
            {/* The machine's fixed numbers: label and value rows, the values starting in one place. */}
            <FactList>
              <Fact label="Build volume">
                {X2D.buildVolume.x} × {X2D.buildVolume.y} × {X2D.buildVolume.z}&nbsp;mm
              </Fact>
              <Fact label="Both nozzles">
                about {X2D.dualBuildVolume.x} × {X2D.dualBuildVolume.y} × {X2D.dualBuildVolume.z}&nbsp;mm
              </Fact>
              <Fact label="Max heat">
                <MetaList>
                  <span>nozzle {X2D.maxNozzleTemperature}&nbsp;°C</span>
                  <span>bed {X2D.maxBedTemperature}&nbsp;°C</span>
                  <span>chamber {X2D.maxChamberTemperature}&nbsp;°C</span>
                </MetaList>
              </Fact>
            </FactList>
            <BridgeCard />
          </div>
        </PrinterSection>

        <fieldset disabled={readOnly} className="contents">
          <PrinterSection
            title="AMS"
            aside={
              <Link
                to="/pantry"
                className="focus-ring touch-target text-small text-ink-soft hover:text-ink relative inline-flex items-center gap-1.5 rounded-sm font-semibold"
              >
                <PantryIcon size={16} aria-hidden />
                Pantry
              </Link>
            }
          >
            <AmsLoadout readOnly={readOnly} onAddSpool={setAdding} />
            <div className="flex items-center gap-3">
              <span className="text-small text-ink-soft flex-1">
                {units === 1 ? "One AMS unit" : units === 0 ? "No AMS units" : `${units} AMS units`}, up to{" "}
                {X2D.maxAmsUnits}.
              </span>
              <IconButton
                icon={MinusIcon}
                variant="secondary"
                size="sm"
                label="One AMS unit fewer"
                disabled={units <= 0}
                onClick={() => change((current) => ({ amsUnits: Math.max(0, current.amsUnits - 1) }))}
              />
              <IconButton
                icon={PlusIcon}
                variant="secondary"
                size="sm"
                label="One AMS unit more"
                disabled={units >= X2D.maxAmsUnits}
                onClick={() => change((current) => ({ amsUnits: Math.min(X2D.maxAmsUnits, current.amsUnits + 1) }))}
              />
            </div>
          </PrinterSection>
        </fieldset>
      </div>

      {/* From 1280 the right column is what needs you: what is low, then Upkeep (the left holds the machine and its
          bays), so the columns end near each other. Below 1280 it is one column with the same order, what is low
          under the bays. Never reordered with CSS `order`: Tab follows the page's order, so Upkeep first on screen
          and last in the DOM sent the keyboard past it into the list below. */}
      <div className="flex flex-col gap-12 max-xl:contents md:gap-16">
        {/* Held as tall as last time while its code and the spools come, so the chores under it stay put; with none low there is no gap. */}
        <div className="empty:hidden has-[>:empty]:hidden">
          <Suspense fallback={<LowPlace />}>
            <LowUnderBays />
          </Suspense>
        </div>
        <div>
          {idle ? (
            <Suspense fallback={<UpkeepPlace />}>
              <Upkeep />
            </Suspense>
          ) : (
            <UpkeepPlace />
          )}
        </div>
      </div>

      <div className="xl:col-span-2">
        <PrinterSection title="Setup" size="title">
          {/* What people change once and seldom again: folded, so the page leads with the printer and what it needs. */}
          <Disclosure
            open={setupOpen}
            onOpenChange={setSetupOpen}
            title="Nozzles, plates, slicing and drying"
            summary={setupWords(setup)}
          >
            {setupOpen &&
              // Its code comes just after the first screen, so it is here at the tap.
              ((SetupForm && <SetupForm setup={setup} change={change} readOnly={readOnly} />) || (
                <div className="px-4 pt-2 pb-5">
                  <SlicingDefaultsSkeleton />
                </div>
              ))}
          </Disclosure>
        </PrinterSection>
      </div>
      <p className="text-small text-ink-faint flex items-start gap-2 xl:col-span-2">
        <InfoIcon size={16} className="mt-0.5 shrink-0" aria-hidden />
        These are the checks behind the gentle hints while logging an attempt: temperatures past the X2D's limits, TPU
        on the auxiliary nozzle or through the AMS, and abrasive filament on a nozzle that isn't hardened.
      </p>
      {sheetLoaded && (
        <Suspense fallback={null}>
          <AddSpoolSheet
            open={adding !== null}
            onOpenChange={(open) => !open && setAdding(null)}
            stayPut
            slot={adding}
            onAdded={(spool, saved) => {
              if (!adding) return;
              void loadSlot(queryClient, adding, spool.id, saved);
              // Loaded with the first spool added to a slot, not with the page.
              void import("@/lib/next-slot").then((m) => m.offerNextSlot(queryClient, adding, setAdding));
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
