import { useQuery } from "@tanstack/react-query";
import { type HistoryState, useNavigate, useRouter } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "@/components/ui/Toast";
import { preloaded } from "@/lib/preloaded";
import { useIsDesktop } from "@/lib/use-media-query";
import "./wrapped.css";
import { RIBBON, ribbonFigure, write } from "./art/figures.ts";
import { reel } from "./art/stage.ts";
import { isPutAway, keepCard, keepPlace, keptPlace } from "./place.ts";
import { wrappedQuery } from "./query.ts";
import type { Kept, Told } from "./WayIn.tsx";

const story = preloaded(() => import("./Story.tsx"));
// Of the Year page alone, and a file of its own: what the card itself loads is named in the Journal's first load.
const SaveVideo = lazy(() => import("./Save.tsx").then(({ SaveVideo }) => ({ default: SaveVideo })));
const DownloadVideo = lazy(() => import("./Save.tsx").then(({ DownloadVideo }) => ({ default: DownloadVideo })));

/** The card's ribbon figures, as shares of its width: each one's width, their height, a strand's thickness. */
const TALL = 124 / 350;
const DIGIT = { wide: 0.212, tall: 0.18, strand: 0.0086 };
/** Where there is nothing to put away, they have the whole card. */
const WHOLE = { wide: 0.235, tall: 0.18, strand: 0.0088 };

/**
 * The year in ribbon, printed once: a tap and it grows into the story. On the Year page (`stays`) the story's film is
 * under it, to save or share; a laptop, where no story is shown, has the film alone. Whether it is `asked` to be open and
 * was `seen` before comes with it (WayIn.tsx): what the two would share is a file more for the Journal's first load to name.
 */
export default function Card({ stays, asked, seen }: { stays: boolean; asked: boolean; seen: Kept }) {
  const isDesktop = useIsDesktop();
  const { data, isError } = useQuery(wrappedQuery);
  const navigate = useNavigate();
  const router = useRouter();
  const [tapped, setTapped] = useState(false);
  const [away, setAway] = useState(() => !stays && isPutAway());
  const card = useRef<HTMLButtonElement>(null);
  const Story = story.use()?.Story;
  const open = (asked || tapped) && !!data;

  // Back in history closes it: the entry that said it was open is gone.
  useEffect(() => {
    if (!asked) setTapped(false);
  }, [asked]);

  useEffect(() => {
    if (!data || (isDesktop && !data.video)) return;
    if (seen !== "away" && !away) keepCard("seen");
    if (isDesktop) return;
    const timer = setTimeout(story.start, 600);
    return () => clearTimeout(timer);
  }, [data, isDesktop, seen, away]);

  // Nothing to open: no story, none that can be reached (offline), or none known of yet.
  if (data === null || away || (!data && (isError || !seen))) return null;
  // Turned on its side with the story open, a phone is as wide as a laptop: the story stays where it is.
  if (isDesktop && !open)
    return !data || data.video ? (
      <Suspense fallback={<Room />}>
        {data?.video ? (
          <DownloadVideo bytes={data.video}>
            <Year figure={WHOLE} />
            <span className="wr-title">Wrapped</span>
          </DownloadVideo>
        ) : (
          <Room />
        )}
      </Suspense>
    ) : null;

  return (
    <div className="wr-card" data-new={!seen || undefined} data-video={(stays && !!data?.video) || undefined}>
      <button
        ref={card}
        type="button"
        className="wr-open"
        data-whole={stays || undefined}
        aria-label="2026 Wrapped"
        aria-haspopup="dialog"
        onPointerDown={story.start}
        onClick={() => {
          void story.start();
          keepPlace(null);
          setTapped(true);
          const state: Told = { wrapped: true };
          void navigate({ to: ".", search: true, state: state as HistoryState, resetScroll: false });
        }}
      >
        <Year figure={stays ? WHOLE : DIGIT} />
        <span className="wr-title">Wrapped</span>
      </button>
      {!stays && (
        <button
          type="button"
          className="wr-put"
          aria-label="Put away"
          onClick={() => {
            keepCard("away");
            setAway(true);
            toast.undo("Put away", {
              description: "It stays on the Year page until January 7.",
              onUndo: () => {
                keepCard("seen");
                setAway(false);
              },
            });
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M7 7l10 10M17 7l-10 10" />
          </svg>
        </button>
      )}
      {/* Its room is kept while the story isn't here yet: there is a film, or was the last time. */}
      {stays && (!data || !!data.video) && (
        <Suspense fallback={<div className="mt-3 h-11" />}>
          {data?.video ? <SaveVideo bytes={data.video} /> : <div className="mt-3 h-11" />}
        </Suspense>
      )}
      {open && Story && (
        <Story
          story={data}
          start={keptPlace()}
          from={tapped ? card : undefined}
          onClose={() => {
            keepPlace(null);
            setTapped(false);
            if (!asked) return;
            // The story has gone down by itself: the page under it isn't to slide in as well.
            router.shouldViewTransition = false;
            router.history.back();
          }}
        />
      )}
    </div>
  );
}

/** The room of a laptop's row, while what is in it is on its way (as in WayIn.tsx). */
const Room = () => <div className="mb-6 h-24" />;

/** 2026, written once as the card comes. */
function Year({ figure }: { figure: typeof DIGIT }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [wide, setWide] = useState(0);
  useLayoutEffect(() => setWide(canvas.current?.clientWidth ?? 0), []);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!canvas.current || !ctx || !wide) return;
    const sharp = Math.min(3, window.devicePixelRatio);
    canvas.current.width = wide * sharp;
    canvas.current.height = wide * TALL * sharp;
    ctx.scale(sharp, sharp);
    const each = wide * figure.wide;
    const strand = wide * figure.strand;
    const paint = reel(
      ["2", "0", "2", "6"].flatMap((digit, i) =>
        write(
          ctx,
          ribbonFigure(digit, wide * 0.026 + i * (each + 1), wide * 0.031, each, wide * figure.tall, strand),
          { width: strand, colors: RIBBON, shadow: 0.55 },
          200 + i * 240,
          1000 + i * 240,
        ),
      ),
    );
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      paint(1e9);
      return;
    }
    const began = performance.now();
    let frame = requestAnimationFrame(function draw(now) {
      paint(now - began);
      if (now - began < 2000) frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [wide, figure]);
  return <canvas ref={canvas} />;
}
