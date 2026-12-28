import { BedPlace } from "@/components/builds/BedPlace";
import { HeldPlace } from "@/components/ui/HeldPlace";
import { CardSkeleton, RowSkeleton } from "@/components/ui/Skeleton";
import { Label, Panel, Section } from "./shared";

export function SkeletonSection() {
  return (
    <Section
      id="skeletons"
      title="Skeletons"
      note="Loading looks like the layout it will become. No full-page spinners."
    >
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-5">
        <CardSkeleton />
        <CardSkeleton />
        <Panel className="col-span-2 py-2">
          <RowSkeleton />
          <RowSkeleton />
          <RowSkeleton />
        </Panel>
        <div className="col-span-2 flex flex-col gap-3 md:col-span-4">
          <Label>HeldPlace: as tall as what is coming was last time, so what is under it stays put</Label>
          <HeldPlace name="styleguide" className="h-12" />
          <Label>BedPlace: the shape of what is coming, inside the held height</Label>
          <div className="max-w-xs">
            <BedPlace name="styleguide-bed" className="h-108" cards={1} row />
          </div>
          <p className="text-small text-ink-soft">This line never moves.</p>
        </div>
      </div>
    </Section>
  );
}
