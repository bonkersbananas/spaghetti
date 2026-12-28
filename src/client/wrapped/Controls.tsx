import type { ReactNode, RefObject } from "react";

/** The story's own controls: a line that fills for every slide, pause and leave, and for a keyboard the way to and fro. */
export function Controls({
  count,
  index,
  fill,
  ink,
  paused,
  name,
  onBack,
  onNext,
  onPause,
  onClose,
  onAgain,
  children,
}: {
  count: number;
  index: number;
  fill: RefObject<HTMLElement | null>;
  ink: string;
  paused: boolean;
  name: string;
  onBack: () => void;
  onNext?: () => void;
  onPause: () => void;
  onClose: () => void;
  onAgain?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="wr-controls" style={{ color: ink }}>
      <div className="wr-lines-row" aria-hidden="true">
        {Array.from({ length: count }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a line has nothing but its place.
          <span key={i} data-full={i < index || undefined}>
            {i === index && <i ref={fill} />}
          </span>
        ))}
      </div>
      <p className="wr-aloud" aria-live="polite">
        {name}
      </p>
      <button type="button" className="wr-aloud wr-step" onClick={onBack}>
        Back
      </button>
      {onNext && (
        <button type="button" className="wr-aloud wr-step" onClick={onNext}>
          Next
        </button>
      )}
      <div className="wr-buttons">
        {onAgain && (
          <button type="button" className="wr-again" onClick={onAgain}>
            Again
          </button>
        )}
        <button type="button" onClick={onPause} aria-label={paused ? "Play" : "Pause"}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {paused ? <path d="M8 5.5v13l10.5-6.5z" /> : <path d="M9 6v12M15 6v12" />}
          </svg>
        </button>
        <button type="button" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
          </svg>
        </button>
      </div>
      {children}
    </div>
  );
}
