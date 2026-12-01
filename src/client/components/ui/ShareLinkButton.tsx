import type { ShareKind } from "@shared/shares";
import { forwardRef, useRef, useState } from "react";
import { IconButton } from "@/components/ui/Button";
import { type Icon, type IconProps, PublicIcon, ShareIcon } from "@/components/ui/icons";
import { preloaded } from "@/lib/preloaded";
import { useShareOf } from "@/lib/share-query";
import { useWarmSoon } from "@/lib/warm-soon";

// Rendered from the loaded module, not through React.lazy, which held the panel back ~300 ms after the tap even with
// its code in (lib/preloaded.ts). The code is fetched just after the page, a hover or the first tap.
const panel = preloaded(() => import("@/components/share/SharePanel"));
const warm = () => panel.start();

/** The globe the button shows while a public link is live: basil, filled, so "shared" reads at a glance. */
const SharedIcon = forwardRef<SVGSVGElement, IconProps>(function SharedIcon(props, ref) {
  return <PublicIcon ref={ref} {...props} weight="fill" className="text-basil-ink" />;
}) as Icon;

interface ShareLinkButtonProps {
  kind: ShareKind;
  id: string;
  title?: string;
  /** "idea", "build", "twist". */
  what: string;
}

/**
 * The share button in a detail page's bar (idea, build, twist), always the same place: before the delete button. It
 * opens the ways to share (decision 0075): the private link, for the two people, and a public one anyone with the
 * link can look at. While a public link is live the button is a basil globe, so the page says it is shared.
 */
export function ShareLinkButton({ kind, id, title, what }: ShareLinkButtonProps) {
  const share = useShareOf(kind, id);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // The panel mounts with the first tap (or a hover that hints at one), and stays.
  const [asked, setAsked] = useState(false);
  useWarmSoon(warm);
  const loaded = panel.use();
  if (asked && !loaded) void warm();
  const label = share ? `Share ${what} (anyone with the link can look)` : `Share ${what}`;
  return (
    <>
      <IconButton
        ref={button}
        icon={share ? SharedIcon : ShareIcon}
        label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerEnter={() => setAsked(true)}
        onClick={() => {
          setAsked(true);
          setOpen((was) => !was);
        }}
      />
      {asked && loaded && (
        <loaded.default
          open={open}
          onOpenChange={setOpen}
          kind={kind}
          targetId={id}
          title={title ?? ""}
          what={what}
          anchor={button}
        />
      )}
    </>
  );
}
