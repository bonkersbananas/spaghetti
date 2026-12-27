import type { WrappedDocument } from "@shared/wrapped/document";
import {
  type RefObject,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import "./wrapped.css";
import { CURTAIN, curtain } from "./art/curtain.ts";
import { PAGE, type Play } from "./art/stage.ts";
import { Controls } from "./Controls.tsx";
import { keepPlace } from "./place.ts";
import { type Page, PhotoUrl, SHORT, type Slide } from "./slide.tsx";
import { SLIDES } from "./slides/index.ts";

/** How far a finger may move and still have tapped, and how long it may stay (ms) before it was holding. */
const STILL = 9;
const HOLD = 230;
/** A pull this far down (px), or this fast (px/ms), leaves the story. */
const LEAVES = 110;
const FLICK = 0.75;
/** No page is lower than this. */
const LEAST = 600;
/** The left third goes back. */
const BACK = 0.32;
/** The last slide is there to be kept as a picture: the controls come once it is drawn (ms), and go again. */
const DRAWN = 2900;
const LINGER = 4200;

interface Layer {
  key: number;
  index: number;
  state: "waiting" | "showing" | "leaving";
  /** Fades out over the slide it went back to, rather than being printed over. */
  back?: boolean;
  /** How long the slide before is still being printed over (ms), as this one starts. */
  wait?: number;
}

/** The page a slide is laid out on, how much larger the phone shows it, and where its left edge then is. */
interface Scaled extends Page {
  scale: number;
  left: number;
}

interface Scene {
  play: Play;
  /** Its two canvases on their ground, as they are now. */
  picture: (ctx: CanvasRenderingContext2D) => void;
}

type Move =
  { type: "ready"; index: number } | { type: "go"; index: number; back: boolean; wait: number } | { type: "settled" };

let made = 0;
const fresh = (index: number, state: Layer["state"]): Layer => ({ key: made++, index, state });

function moved(layers: Layer[], move: Move): Layer[] {
  if (move.type === "settled") {
    const left = layers.filter(({ state }) => state !== "leaving");
    return left.length < layers.length ? left : layers;
  }
  const waiting = layers.find(({ index, state }) => index === move.index && state === "waiting");
  if (move.type === "ready") return waiting ? layers : [...layers, fresh(move.index, "waiting")];
  const leaving = layers
    .filter(({ state }) => state === "showing")
    .map((layer) => ({ ...layer, state: "leaving" as const, back: move.back }));
  const showing = { ...(waiting ?? fresh(move.index, "showing")), state: "showing" as const, wait: move.wait };
  // Under the slide that fades away, or over the one that is printed over.
  return move.back ? [showing, ...leaving] : [...leaving, showing];
}

/**
 * The year's story, full screen: slides that play by themselves, a tap for the next, a tap on the left for the one
 * before, a finger held to stop, a pull down to leave. One clock runs the drawings and the words, so a pause stops both.
 */
export function Story({ story, start = 0, onClose }: { story: WrappedDocument; start?: number; onClose: () => void }) {
  const slides = useMemo(() => SLIDES.map((make) => make(story)), [story]);
  const last = slides.length - 1;
  const dialog = useRef<HTMLDialogElement>(null);
  const curtainRef = useRef<HTMLCanvasElement>(null);
  const fill = useRef<HTMLElement>(null);
  const [page, setPage] = useState<Scaled | null>(null);
  const url = use(PhotoUrl);
  const [layers, move] = useReducer(moved, start, (index) => [fresh(Math.min(index, last), "showing")]);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [still] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const index = layers.find(({ state }) => state === "showing")?.index ?? 0;
  const slide = slides[index] as Slide;

  const tint = useRef((_ground: string) => {});
  /** The slide on show, for the clock. */
  const scene = useRef<Scene | null>(null);
  /** What the frames read and write: never React state, so that no frame waits for a render. */
  const run = useRef({
    ms: 0,
    held: false,
    paused: false,
    index: start,
    before: null as Scene | null,
    cut: null as null | ((ms: number) => void),
    cutMs: 0,
  });

  useLayoutEffect(() => {
    const box = dialog.current;
    if (!box) return;
    box.showModal();
    box.focus();
    const measure = () => {
      // As wide as the phone, or on its side, as large as a page still fits.
      const scale = Math.min(box.clientWidth / PAGE, box.clientHeight / LEAST);
      const style = getComputedStyle(box);
      setPage((was) => {
        const now = {
          scale,
          left: (box.clientWidth - PAGE * scale) / 2,
          height: box.clientHeight / scale,
          top: Number.parseFloat(style.getPropertyValue("padding-top")) / scale + 62,
          bottom: Math.max(16, Number.parseFloat(style.getPropertyValue("padding-bottom")) / scale),
        };
        const same = was && (Object.keys(now) as (keyof Scaled)[]).every((key) => was[key] === now[key]);
        return same ? was : now;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => {
      observer.disconnect();
      box.close();
    };
  }, []);

  const go = useCallback(
    (to: number) => {
      const at = run.current;
      if (to < 0 || to > last) return;
      const back = to <= at.index;
      const next = slides[to] as Slide;
      const cuts = !back && !still && !next.over;
      at.before = next.over && to === at.index + 1 && !still ? scene.current : null;
      at.index = to;
      // A slide starts as the last of its ground is laid.
      const wait = cuts ? CURTAIN * 0.8 : 0;
      at.ms = -wait;
      at.paused = false;
      setPaused(false);
      const canvas = curtainRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (canvas && ctx && cuts) {
        at.cut = curtain(ctx, canvas.width, canvas.height, next.ground);
        at.cutMs = 0;
      } else at.cut = null;
      setHidden(false);
      move({ type: "go", index: to, back, wait });
      keepPlace(to);
    },
    [slides, last, still],
  );

  // The clock.
  useEffect(() => {
    let frame = 0;
    let was = performance.now();
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const passed = Math.min(80, now - was);
      was = now;
      const at = run.current;
      if (at.cut) {
        at.cutMs += passed;
        at.cut(at.cutMs);
        if (at.cutMs >= CURTAIN) {
          at.cut = null;
          move({ type: "settled" });
        }
      }
      const play = scene.current?.play;
      if (!play) return;
      const going = !at.held && !at.paused;
      if (going) at.ms += passed;
      const { seconds, turns } = slides[at.index] as Slide;
      const long = seconds * 1000;
      for (const turn of turns ?? []) if (at.ms >= turn.at && at.ms - passed < turn.at) tint.current(turn.ground);
      if (at.ms >= 0 && !still) {
        if (going) play.paint(at.ms);
        if (!at.paused) play.live?.(passed);
      }
      if (fill.current) fill.current.style.transform = `scaleX(${Math.min(1, Math.max(0, at.ms / long))})`;
      if (going && at.ms >= long && at.index < last) go(at.index + 1);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [slides, last, go, still]);

  // The next slide is got ready while this one draws itself, and the photos of the one after it are fetched.
  useEffect(() => {
    if (!page) return;
    for (const { photo, size } of [index + 1, index + 2].flatMap((i) => slides[i]?.photos ?? [])) {
      if (!photo) continue;
      const picture = new Image();
      picture.src = url(photo.id, size);
      picture.decode().catch(() => {});
    }
    const ready = setTimeout(() => index < last && move({ type: "ready", index: index + 1 }), still ? 300 : 750);
    // What left goes once it is covered: by the curtain (above), or by the slide that grew over it.
    const gone = setTimeout(() => move({ type: "settled" }), 1500);
    return () => {
      clearTimeout(ready);
      clearTimeout(gone);
    };
  }, [index, last, slides, page, still, url]);

  // The phone's own bars stand on the slide's colour, until the story is left.
  useEffect(() => {
    const bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const root = document.documentElement;
    const [color, ground] = [bar?.content, root.style.backgroundColor];
    tint.current = (now) => {
      if (bar) bar.content = now;
      root.style.backgroundColor = now;
    };
    return () => {
      tint.current = () => {};
      if (bar && color) bar.content = color;
      root.style.backgroundColor = ground;
    };
  }, []);
  useEffect(() => tint.current(slide.ground), [slide.ground]);

  // On the last slide a tap brings the controls back.
  useEffect(() => {
    if (index !== last) return;
    setHidden(true);
    const timer = setTimeout(() => setHidden(false), still ? 0 : DRAWN);
    return () => clearTimeout(timer);
  }, [index, last, still]);
  useEffect(() => {
    if (index !== last || hidden || paused) return;
    const timer = setTimeout(() => setHidden(true), LINGER);
    return () => clearTimeout(timer);
  }, [index, last, hidden, paused]);

  const pause = (on: boolean) => {
    run.current.paused = on;
    setPaused(on);
  };

  const finger = useRef<{
    x: number;
    y: number;
    at: number;
    doing: "press" | "own" | "leave";
    hold: number;
    vy: number;
    lastY: number;
    lastAt: number;
  } | null>(null);
  const hold = (on: boolean) => {
    run.current.held = on;
    if (on) dialog.current?.setAttribute("data-held", "");
    else dialog.current?.removeAttribute("data-held");
  };
  const lift = (shift: number, settle = false) => {
    const box = dialog.current;
    if (!box) return;
    box.style.transition = settle ? "transform 260ms cubic-bezier(0.2, 0.8, 0.2, 1), border-radius 260ms" : "none";
    box.style.transform = shift ? `translateY(${shift}px) scale(${1 - Math.min(0.12, shift / 1800)})` : "";
    box.style.borderRadius = shift ? "36px" : "";
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (!event.isPrimary || (event.target as Element).closest("button")) return;
    dialog.current?.setPointerCapture(event.pointerId);
    const now = performance.now();
    finger.current = {
      x: event.clientX,
      y: event.clientY,
      at: now,
      doing: "press",
      vy: 0,
      lastY: event.clientY,
      lastAt: now,
      hold: window.setTimeout(() => hold(true), HOLD),
    };
    run.current.held = true;
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const touch = finger.current;
    if (!touch || !page) return;
    const [dx, dy] = [event.clientX - touch.x, event.clientY - touch.y];
    const own = scene.current?.play.drag;
    const across = (x: number) => (x - page.left) / page.scale;
    if (touch.doing === "press" && Math.hypot(dx, dy) > STILL) {
      clearTimeout(touch.hold);
      if (own && slide.holds !== undefined && touch.y / page.scale > page.top + slide.holds - 62 && !still) {
        touch.doing = "own";
        own(across(touch.x), touch.y / page.scale, true);
      } else if (dy > Math.abs(dx)) touch.doing = "leave";
    }
    const now = performance.now();
    if (now > touch.lastAt) touch.vy = (event.clientY - touch.lastY) / (now - touch.lastAt);
    touch.lastY = event.clientY;
    touch.lastAt = now;
    if (touch.doing === "own") own?.(across(event.clientX), event.clientY / page.scale, false);
    if (touch.doing === "leave") lift(Math.max(0, dy));
  };
  const onPointerUp = (event: React.PointerEvent) => {
    const touch = finger.current;
    if (!touch) return;
    finger.current = null;
    clearTimeout(touch.hold);
    const quick = performance.now() - touch.at < HOLD;
    hold(false);
    const canceled = event.type === "pointercancel";
    if (touch.doing === "leave") {
      const pulled = event.clientY - touch.y;
      if (!canceled && (pulled > LEAVES || (pulled > 24 && touch.vy > FLICK))) onClose();
      else lift(0, true);
      return;
    }
    if (
      touch.doing !== "press" ||
      !quick ||
      canceled ||
      Math.hypot(event.clientX - touch.x, event.clientY - touch.y) > STILL
    )
      return;
    const box = dialog.current;
    if (box && event.clientX < box.clientWidth * BACK) go(Math.max(0, index - 1));
    else if (index < last) go(index + 1);
    else setHidden((was) => !was);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowRight" && index < last) go(index + 1);
    else if (event.key === "ArrowLeft") go(Math.max(0, index - 1));
    else if (event.key === " " && !(event.target as Element).closest("button")) pause(!paused);
    else return;
    event.preventDefault();
  };

  return (
    <dialog
      ref={dialog}
      // biome-ignore lint/a11y/noRedundantRoles: the app's hotkeys and gestures look for the attribute.
      role="dialog"
      aria-label="2026 Wrapped"
      className="wr-story"
      tabIndex={-1}
      data-paused={paused || undefined}
      data-hidden={hidden || undefined}
      data-last={index === last || undefined}
      data-still={still || undefined}
      style={{ background: slide.ground }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onContextMenu={(event) => event.preventDefault()}
    >
      {page &&
        layers.map((layer) => (
          <Sheet
            key={`${layer.key} ${page.height} ${page.scale}`}
            layer={layer}
            slide={slides[layer.index] as Slide}
            count={slides.length}
            page={page}
            still={still}
            showing={scene}
            before={() => run.current.before?.picture ?? null}
          />
        ))}
      <canvas ref={curtainRef} className="wr-curtain" width={390} height={Math.round(page?.height ?? 844)} />
      <Controls
        count={slides.length}
        index={index}
        fill={fill}
        ink={slide.ink}
        paused={paused}
        name={slide.name}
        onBack={() => go(Math.max(0, index - 1))}
        onNext={index < last ? () => go(index + 1) : undefined}
        onPause={() => pause(!paused)}
        onClose={onClose}
        onAgain={index === last ? () => go(0) : undefined}
      />
    </dialog>
  );
}

/** One slide: its drawing under its words and over them, on a page 390 wide scaled to the phone. */
function Sheet({
  layer,
  slide,
  count,
  page,
  still,
  showing,
  before,
}: {
  layer: Layer;
  slide: Slide;
  count: number;
  page: Scaled;
  still: boolean;
  showing: RefObject<Scene | null>;
  before: () => Scene["picture"] | null;
}) {
  const { height, top, bottom, scale, left } = page;
  const back = useRef<HTMLCanvasElement>(null);
  const front = useRef<HTMLCanvasElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | null>(null);
  const beforeRef = useRef(before);
  beforeRef.current = before;

  useLayoutEffect(() => {
    const sharp = Math.min(3, window.devicePixelRatio) * scale;
    const open = (canvas: HTMLCanvasElement | null) => {
      if (!canvas) throw new Error("A slide without its canvas");
      canvas.width = Math.round(PAGE * sharp);
      canvas.height = Math.round(height * sharp);
      const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
      ctx.scale(sharp, sharp);
      return ctx;
    };
    const canvases = [back.current, front.current];
    const [under, over] = canvases.map(open) as [CanvasRenderingContext2D, CanvasRenderingContext2D];
    const play = slide.art({
      back: under,
      front: over,
      height,
      top,
      bottom,
      before: () => beforeRef.current(),
      say: (place, text) => {
        const spot = words.current?.querySelector(`[data-says="${place}"]`);
        if (spot && spot.textContent !== text) spot.textContent = text;
      },
    });
    scene.current = {
      play,
      picture: (ctx) => {
        ctx.fillStyle = slide.ground;
        ctx.fillRect(0, 0, PAGE, height);
        for (const canvas of canvases) if (canvas?.width) ctx.drawImage(canvas, 0, 0, PAGE, height);
      },
    };
    if (still) play.paint(1e9);
    return () => {
      // Safari keeps a canvas's memory until it is told not to.
      for (const canvas of canvases) if (canvas) canvas.width = 0;
    };
  }, [slide, scale, height, top, bottom, still]);

  useLayoutEffect(() => {
    const mine = scene.current;
    if (layer.state !== "showing" || !mine) return;
    showing.current = mine;
    return () => {
      if (showing.current === mine) showing.current = null;
    };
  }, [layer.state, showing]);

  const shown = layer.state === "showing";
  return (
    <section
      className="wr-page"
      data-state={layer.state}
      data-back={layer.back || undefined}
      data-slide={slide.id}
      aria-roledescription="slide"
      aria-label={`${layer.index + 1} of ${count}: ${slide.name}`}
      aria-hidden={shown ? undefined : true}
      style={{
        height,
        left,
        transform: `scale(${scale})`,
        color: slide.ink,
        // On show it stands on the curtain, and then on the story's own ground.
        background: layer.state === "leaving" ? slide.ground : "none",
        ...({ "--wait": `${layer.wait ?? 0}ms` } as React.CSSProperties),
      }}
    >
      <canvas ref={back} />
      <div ref={words} className={`wr-words ${height < SHORT ? "wr-short" : ""}`}>
        {slide.words({ height, top, bottom })}
      </div>
      <canvas ref={front} />
    </section>
  );
}
