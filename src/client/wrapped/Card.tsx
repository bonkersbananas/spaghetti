import { useQuery } from "@tanstack/react-query";
import { type HistoryState, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "@/components/ui/Toast";
import { preloaded } from "@/lib/preloaded";
import "./wrapped.css";
import { RIBBON, ribbonFigure, write } from "./art/figures.ts";
import { reel } from "./art/stage.ts";
import { type Told, useTold } from "./opened.ts";
import { cardIs, keepCard, keepPlace, keptPlace } from "./place.ts";
import { wrappedQuery } from "./query.ts";

const story = preloaded(() => import("./Story.tsx"));

/** The card's height, and its ribbon figures: how much of its width each takes, how tall they are, how thick a strand. */
const TALL = 124;
const DIGIT = { wide: 0.212, tall: 64, strand: 3 };

/** The year in ribbon, printed once: a tap and it grows into the story. */
export default function Card({ stays }: { stays: boolean }) {
  const { data, isError } = useQuery(wrappedQuery);
  const navigate = useNavigate();
  const router = useRouter();
  const asked = useTold();
  const [tapped, setTapped] = useState(false);
  const [away, setAway] = useState(false);
  const [seen] = useState(cardIs);
  const card = useRef<HTMLButtonElement>(null);
  const Story = story.use()?.Story;
  const open = (asked || tapped) && !!data;

  // Back in history closes it: the entry that said it was open is gone.
  useEffect(() => {
    if (!asked) setTapped(false);
  }, [asked]);

  useEffect(() => {
    if (!data) return;
    if (cardIs() !== "away") keepCard("seen");
    const timer = setTimeout(story.start, 600);
    return () => clearTimeout(timer);
  }, [data]);

  // Nothing to open: no story, none that can be reached (offline), or none known of yet.
  if (data === null || away || (!data && (isError || !seen))) return null;

  return (
    <div className="wr-card" data-new={!seen || undefined}>
      <button
        ref={card}
        type="button"
        className="wr-open"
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
        <Year />
        <span>Wrapped</span>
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

/** 2026, written once as the card comes. */
function Year() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [wide, setWide] = useState(0);
  useLayoutEffect(() => setWide(canvas.current?.clientWidth ?? 0), []);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!canvas.current || !ctx || !wide) return;
    const sharp = Math.min(3, window.devicePixelRatio);
    canvas.current.width = wide * sharp;
    canvas.current.height = TALL * sharp;
    ctx.scale(sharp, sharp);
    const each = wide * DIGIT.wide;
    const paint = reel(
      ["2", "0", "2", "6"].flatMap((digit, i) =>
        write(
          ctx,
          ribbonFigure(digit, 9 + i * (each + 1), 11, each, DIGIT.tall, DIGIT.strand),
          { width: DIGIT.strand, colors: RIBBON, shadow: 0.55 },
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
  }, [wide]);
  return <canvas ref={canvas} />;
}
