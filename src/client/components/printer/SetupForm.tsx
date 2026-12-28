import { BED_TYPES, NOZZLE_DIAMETERS, type Nozzle, plateName } from "@shared/attempts";
import { DRYING_DAYS } from "@shared/drying";
import type { NozzleSetup, PrinterSetup } from "@shared/spools";
import { lazy, Suspense, useState } from "react";
import { ToggleChip } from "@/components/ui/Chip";
import { Disclosure } from "@/components/ui/Disclosure";
import { HardenedIcon } from "@/components/ui/icons";
import { Section } from "@/components/ui/Section";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { SlicingDefaultsSkeleton } from "./SlicingDefaultsSkeleton";

const DryingTable = lazy(() => import("./DryingTable").then((m) => ({ default: m.DryingTable })));
// The workspace's slicing defaults (decision 0051), which load the slicing settings' tiles in turn.
const SlicingDefaults = lazy(() => import("./SlicingDefaults").then((m) => ({ default: m.SlicingDefaults })));

const NOZZLE_NAMES: Record<Nozzle, { title: string; detail: string }> = {
  main: { title: "Main nozzle", detail: "Direct drive, on the left. Takes TPU." },
  auxiliary: { title: "Auxiliary nozzle", detail: "Fed through a Bowden tube. Best for supports." },
};

/** The setup as the form's fields: each can be edited (and saved) on its own. */
export interface SetupFields extends Record<string, unknown> {
  main: NozzleSetup;
  auxiliary: NozzleSetup;
  plates: string[];
  amsUnits: number;
  dryingDays: Record<string, number>;
}

interface SetupFormProps {
  setup: PrinterSetup;
  change: (patch: Partial<SetupFields> | ((current: SetupFields) => Partial<SetupFields>)) => void;
  readOnly: boolean;
}

/** What is folded under "Setup" on the Printer page: the nozzles, the plates, the slicing defaults, the drying days. */
export function SetupForm({ setup, change, readOnly }: SetupFormProps) {
  const [dryingOpen, setDryingOpen] = useState(false);
  const setNozzle = (nozzle: Nozzle, patch: Partial<NozzleSetup>) =>
    change((current) => ({ [nozzle]: { ...current[nozzle], ...patch } }));
  const togglePlate = (plate: string) =>
    change((current) => ({
      plates: current.plates.includes(plate) ? current.plates.filter((p) => p !== plate) : [...current.plates, plate],
    }));
  return (
    <fieldset disabled={readOnly} className="flex flex-col gap-10 px-4 pt-2 pb-5">
      <Section id="printer-nozzles" title="Nozzles" size="overline" as="h3">
        <div className="grid gap-3 md:grid-cols-2">
          {(["main", "auxiliary"] as const).map((nozzle) => {
            const fitted = setup.nozzles[nozzle];
            return (
              <section
                key={nozzle}
                className="bg-cream shadow-soft flex flex-col gap-4 rounded-lg p-4"
                aria-label={NOZZLE_NAMES[nozzle].title}
              >
                <div className="flex flex-col">
                  <span className="text-body text-ink font-semibold">{NOZZLE_NAMES[nozzle].title}</span>
                  <span className="text-small text-ink-faint">{NOZZLE_NAMES[nozzle].detail}</span>
                </div>
                {/* Four sizes side by side: never a lone 0.8 mm wrapped onto its own line. */}
                <SegmentedControl
                  label={`${NOZZLE_NAMES[nozzle].title} size`}
                  labelHidden
                  options={NOZZLE_DIAMETERS.map((diameter) => ({
                    value: String(diameter),
                    label: `${diameter}\u00A0mm`,
                  }))}
                  value={String(fitted.diameter)}
                  onChange={(diameter) => setNozzle(nozzle, { diameter: Number(diameter) })}
                  className="w-full"
                />
                <ToggleChip
                  tone="basil"
                  icon={HardenedIcon}
                  selected={fitted.hardened}
                  onClick={() => setNozzle(nozzle, { hardened: !fitted.hardened })}
                  className="self-start"
                >
                  {fitted.hardened ? "Hardened steel" : "Not hardened"}
                </ToggleChip>
              </section>
            );
          })}
        </div>
      </Section>

      <Section
        id="printer-plates-you-own"
        title="Plates you own"
        size="overline"
        as="h3"
        description="Tap the ones you have."
      >
        {/* biome-ignore lint/a11y/useSemanticElements: a row of chips, not a form field set. */}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Plates you own">
          {[...BED_TYPES, ...setup.plates.filter((plate) => !(BED_TYPES as readonly string[]).includes(plate))].map(
            (plate) => (
              <ToggleChip key={plate} selected={setup.plates.includes(plate)} onClick={() => togglePlate(plate)}>
                {plateName(plate)}
              </ToggleChip>
            ),
          )}
        </div>
      </Section>

      <Suspense fallback={<SlicingDefaultsSkeleton />}>
        <SlicingDefaults />
      </Suspense>

      <Section id="printer-staying-dry" title="Staying dry" size="overline" as="h3">
        <Disclosure
          appearance="plain"
          open={dryingOpen}
          onOpenChange={setDryingOpen}
          title="Days each material stays dry"
          summary="Past that, Spaghetti says to dry it before printing. Starting values are a guide, not Bambu's word."
        >
          {dryingOpen && (
            <Suspense fallback={null}>
              <DryingTable
                days={{ ...DRYING_DAYS, ...setup.dryingDays }}
                onChange={(dryingDays) => change({ dryingDays })}
              />
            </Suspense>
          )}
        </Disclosure>
      </Section>
    </fieldset>
  );
}
