import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { DurationField, NumberField } from "@/components/ui/Field";
import * as Icons from "@/components/ui/icons";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Swatch, SwatchPicker } from "@/components/ui/Swatch";
import { Label, Panel, SAMPLE_COLOR, Section } from "./shared";

export function ControlSection() {
  const [nozzle, setNozzle] = useState<"main" | "auxiliary">("main");
  const [bed, setBed] = useState<number | undefined>(60);
  const [layer, setLayer] = useState<number | undefined>(0.2);
  const [minutes, setMinutes] = useState<number | undefined>(130);
  const [color, setColor] = useState<string | undefined>(SAMPLE_COLOR);
  const [open, setOpen] = useState(false);
  const [plainOpen, setPlainOpen] = useState(false);
  const [quietOpen, setQuietOpen] = useState(false);
  return (
    <Section
      id="controls"
      title="Controls"
      note="For print settings: choices side by side, numbers with their units, a filament's color, and detail tucked behind one tap."
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Panel className="flex flex-col gap-5">
          <Label>Segmented control (arrow keys move)</Label>
          <SegmentedControl
            label="Nozzle"
            options={[
              { value: "main", label: "Main" },
              { value: "auxiliary", label: "Auxiliary" },
            ]}
            value={nozzle}
            onChange={setNozzle}
            className="w-full"
          />
          <Label>With marks: the nozzles fitted (solid: main, ring: the other)</Label>
          <SegmentedControl
            label="Nozzle size"
            options={[
              { value: "0.2", label: "0.2 mm", mark: "ring", markWords: "other nozzle" },
              { value: "0.4", label: "0.4 mm", mark: "solid", markWords: "main nozzle" },
              { value: "0.6", label: "0.6 mm" },
              { value: "0.8", label: "0.8 mm" },
            ]}
            value="0.4"
            onChange={() => undefined}
            className="w-full"
          />
          <Label>Number, decimal and duration fields</Label>
          <div className="grid grid-cols-3 gap-2.5">
            <NumberField size="sm" label="Bed" suffix="°C" min={0} max={150} value={bed} onChange={setBed} />
            <NumberField size="sm" label="Layer" suffix="mm" decimal value={layer} onChange={setLayer} />
            <DurationField size="sm" label="Time" placeholder="2h 10" value={minutes} onChange={setMinutes} />
          </div>
          <Label>Filament color: a swatch, and a picker to tap</Label>
          <div className="flex items-center gap-3">
            <SwatchPicker value={color} onChange={setColor} />
            <SwatchPicker value={undefined} onChange={setColor} label="No color yet" />
            <span className="text-small text-ink-soft inline-flex items-center gap-1.5">
              <Swatch color={color} /> Jade white PLA
            </span>
          </div>
          <Label>
            A model's own color is a flat swatch (a spool is a SpoolDisc); a color that would vanish into its surface, a
            black at night or a cream by day, gets a stronger rim
          </Label>
          <div className="flex items-center gap-3">
            <Swatch size="md" color="#1d1d1f" /> {/* design-lint-ignore: a color is data */}
            <Swatch size="md" color="#f3e9d2" /> {/* design-lint-ignore: a color is data */}
            <Swatch size="md" color="#d2281e" /> {/* design-lint-ignore: a color is data */}
            <Swatch size="md" />
          </div>
        </Panel>
        <Panel className="flex flex-col gap-5">
          <Label>Disclosure</Label>
          <Disclosure
            open={open}
            onOpenChange={setOpen}
            title="Settings"
            icon={Icons.SettingsIcon}
            summary="Same as attempt 2 · PLA · 0.20 mm · bed 60 °C"
          >
            <p className="text-body text-ink-soft">The optional detail lives here, out of the way of the quick path.</p>
          </Disclosure>
          <Label>Disclosure, plain: among other groups on a sheet or popover (a model's More)</Label>
          <div className="bg-lifted shadow-float rounded-xl p-5">
            <Disclosure
              open={plainOpen}
              onOpenChange={setPlainOpen}
              title="More"
              icon={Icons.SettingsIcon}
              summary="tree supports · brim where needed · 2 walls · 15% crosshatch"
              appearance="plain"
            >
              <p className="text-body text-ink-soft">
                Its rows sit in the sheet's own column, with no panel of their own.
              </p>
            </Disclosure>
          </div>
          <Label>Disclosure, quiet: a few steps under a line of small text (the Printer page's napping Mac)</Label>
          <div>
            <p className="text-small text-ink-soft">The Mac with the bridge naps during prints.</p>
            <Disclosure appearance="quiet" open={quietOpen} onOpenChange={setQuietOpen} title="How to keep it awake">
              <p className="text-small text-ink-soft">The steps sit under it, with no box of their own.</p>
            </Disclosure>
          </div>
          <Label>Action bar (phones)</Label>
          <p className="text-body text-ink-soft">
            <code className="text-small">ActionBar</code> puts a screen's main action within thumb reach, on top of the
            tab bar, such as "Log attempt" on a build. Hidden on desktop, where the action sits in the page; toasts move
            up above it.
          </p>
          <div className="bg-paper-deep rounded-md p-3">
            <Button variant="primary" size="lg" icon={Icons.PlusIcon} fullWidth>
              Log attempt
            </Button>
          </div>
          <p className="text-body text-ink-soft">
            <code className="text-small">surface="tray"</code>, for a screen's own actions over page text (an idea's
            "Start building", a build's "Log attempt", a twist's "Print it"): a shelf of cream, no rounder than its
            button, with as much room above the button as at its sides; the tab bar under it turns the same solid cream,
            so the two are one surface. A list's floating add-action keeps the page's paper. One tomato button per
            screen: while a tray shows, the tab bar's + draws quiet (a tomato plus in a ring), at its size and tap, so
            the page's action leads.
          </p>
          <div className="bg-paper overflow-hidden rounded-md pt-6">
            <div className="bg-cream shadow-bar flex items-center gap-3 rounded-t-lg px-5 pt-5 pb-3">
              <Button variant="quiet" className="shrink-0">
                Add to a build
              </Button>
              <Button variant="primary" size="lg" icon={Icons.BuildsIcon} className="min-w-0 flex-1 px-4">
                Start building
              </Button>
            </div>
            <div className="bg-cream flex h-16 items-center justify-center pb-2">
              <span
                data-tab-capture
                data-quiet
                className="flex size-12 items-center justify-center rounded-lg"
                role="img"
                aria-label="Quiet capture button"
              >
                <Icons.PlusIcon size={26} weight="bold" aria-hidden />
              </span>
            </div>
          </div>
        </Panel>
      </div>
    </Section>
  );
}
