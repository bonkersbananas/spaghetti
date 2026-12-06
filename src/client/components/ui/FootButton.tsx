import type { ReactNode } from "react";

/**
 * The quiet control at the very foot of a list that opens a small side of it in place ("Archived · 12" under the
 * inbox): a small faint icon and words, never a button's surface, so it reads as a footnote and the page above stays
 * the point. Pulled left by its own padding so the words line up with the page's edge. It is a disclosure
 * (`aria-expanded`); for a way to another page use a link of the same look (`RecentlyDeletedLink`).
 */
export function FootButton({
  icon: Glyph,
  open,
  onOpen,
  onPrefetch,
  children,
}: {
  icon: (props: { size?: number; "aria-hidden"?: boolean }) => ReactNode;
  open: boolean;
  onOpen: () => void;
  /** Hover or focus: the moment to start loading what it opens. */
  onPrefetch?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onOpen}
      onPointerEnter={onPrefetch}
      onFocus={onPrefetch}
      className="text-small text-ink-faint hover:text-ink-soft focus-ring -ml-2 inline-flex items-center gap-1.5 rounded-md px-2 py-3 font-semibold"
    >
      <Glyph size={14} aria-hidden /> {children}
    </button>
  );
}

/** A small inbox tray, drawn here so the foot costs no icon of the Phosphor set (every screen pays for each one). */
export function TrayGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" fill="currentColor" aria-hidden>
      <path d="M208 32H48a16 16 0 0 0-16 16v160a16 16 0 0 0 16 16h160a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16Zm0 16v104h-37.5a8 8 0 0 0-7.1 4.4L156 170.8a8 8 0 0 1-7.1 4.2h-41.8a8 8 0 0 1-7.1-4.2l-7.4-14.4a8 8 0 0 0-7.1-4.4H48V48Zm0 160H48v-40h35.5l5.2 10.1a24 24 0 0 0 21.4 13h41.8a24 24 0 0 0 21.4-13l5.2-10.1H208v40Z" />
    </svg>
  );
}
