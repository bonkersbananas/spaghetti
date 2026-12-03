import { useState } from "react";
import { Mark } from "@/components/illustrations";
import { ClosedPot } from "@/components/illustrations/ClosedPot";
import { EmptyBasket } from "@/components/illustrations/EmptyBasket";
import { EmptyPot } from "@/components/illustrations/EmptyPot";
import { NoodleSearch } from "@/components/illustrations/NoodleSearch";
import { OpenNotebook } from "@/components/illustrations/OpenNotebook";
import { PantryJar } from "@/components/illustrations/PantryJar";
import { SpoolStrand } from "@/components/illustrations/SpoolStrand";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Moment } from "@/components/ui/Moment";
import { Panel, Section } from "./shared";

export function EmptySection() {
  const [moment, setMoment] = useState(false);
  return (
    <Section
      id="empty"
      title="Empty states"
      note="A small pasta joke in the title, plain words in the body, one next step. Illustrations: 160×120, ink outlines, one or two accents."
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Panel className="py-10">
          <EmptyState illustration={<EmptyPot />} title="Nothing simmering yet">
            Ideas land here first.
          </EmptyState>
        </Panel>
        <Panel className="flex flex-wrap items-end justify-center gap-6 py-10">
          <SpoolStrand className="w-32" />
          <PantryJar className="w-32" />
          <OpenNotebook className="w-32" />
          <NoodleSearch className="w-32" />
          <EmptyBasket className="w-32" />
          <ClosedPot className="w-32" />
          <Mark className="size-16" />
        </Panel>
        <Panel className="flex flex-col items-start gap-3 py-6 md:col-span-2">
          <p className="text-small text-ink-faint">
            Moment: a picture and a few words over the screen for about a second (the last waiting print answered: "All
            answered"). Takes no tap and blocks nothing; a press or key lets it go; still and shorter with reduced
            motion.
          </p>
          <Button size="sm" onClick={() => setMoment(true)}>
            Play the moment
          </Button>
          <Moment open={moment} onDone={() => setMoment(false)} picture={<EmptyPot quick className="w-28" />}>
            All answered
          </Moment>
        </Panel>
      </div>
    </Section>
  );
}
