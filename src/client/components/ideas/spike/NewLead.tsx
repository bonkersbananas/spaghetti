import { Section } from "@/components/ui/Section";
import type { ItemView } from "@/lib/items";
import { IdeaTile } from "./IdeaTile";

/** Option 3 (spike): the ideas that came in since this device last looked, as a row of photos that scrolls sideways. */
export function NewLead({ items, since }: { items: ItemView[]; since: number }) {
  const day = new Date(since).toLocaleString("en-US", { weekday: "long" });
  return (
    <Section id="new-lead" title={`New since ${day}`} size="headline" count={items.length}>
      <div className="relative">
        <ul
          data-strip
          aria-label={`New since ${day}`}
          className="no-scrollbar -mx-5 -my-2 flex snap-x snap-proximity scroll-px-5 gap-3 overflow-x-auto overscroll-x-contain px-5 py-2 md:mx-0 md:scroll-px-0 md:gap-5 md:px-0"
        >
          {items.map((item) => (
            <IdeaTile key={item.id} item={item} wide />
          ))}
        </ul>
      </div>
    </Section>
  );
}
