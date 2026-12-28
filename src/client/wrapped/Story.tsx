import type { WrappedStory } from "@shared/wrapped/document";
import { VIDEO_NAME } from "@shared/wrapped/video";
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
import { pressVideo, sharesVideos, useVideo, VIDEO_URL, videoNews, videoWords } from "./video.ts";

/** How far a finger may move and still have tapped, and how long it may stay (ms) before it was holding. */
const STILL = 9;
const HOLD = 230;
/** A pull this far down (px), or this fast (px/ms), leaves the story. */
const LEAVES = 110;
const FLICK = 0.75;
/** The curtain's own pixels for each of the page's: it is only ever seen moving. */
const SHARP = 1.5;
/** How long the card takes to grow into the story (ms). */
const GROWS = 440;
/** No page is lower than this. */
const LEAST = 600;
/** The left third goes back. */
const BACK = 0.32;
/** The last slide is there to be kept as a picture: the controls come once it is drawn (ms), and go again. */
const DRAWN = 6000;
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
export interface Scaled extends Page {
  scale: number;
  left: number;
}

interface Scene {
  play: Play;
  /** Whether it has painted since it was made: a paused slide is still drawn, up to where it was. */
  painted: boolean;
  /** Its two canvases on their ground, as they are now. */
  picture: (ctx: CanvasRenderingContext2D) => void;
}

type Move =
  | { type: "ready"; index: number }
  | { type: "go"; index: number; back: boolean; wait: number }
  | { type: "settled" }
  /** The page is another size: what is on show is made again, `wait` before its beginning (or after it, below zero). */
  | { type: "resized"; wait: number };

/** The card becomes the story: its edges run out to the phone's, and what is printed on it comes up past the eye. */
function grow(box: HTMLDialogElement, card: HTMLElement, at: DOMRect) {
  const copy = card.cloneNode(true) as HTMLElement;
  copy.setAttribute("aria-hidden", "true");
  copy.style.cssText = `position:absolute;z-index:2;pointer-events:none;left:${at.left}px;top:${at.top}px;width:${at.width}px`;
  const [printed, blank] = [card.querySelector("canvas"), copy.querySelector("canvas")];
  if (printed && blank) blank.getContext("2d")?.drawImage(printed, 0, 0);
  box.append(copy);
  const timing = { duration: GROWS, easing: "cubic-bezier(0.32, 0.06, 0.1, 1)" };
  const [right, bottom] = [box.clientWidth - at.right, box.clientHeight - at.bottom];
  box.animate(
    [
      { clipPath: `inset(${at.top}px ${right}px ${bottom}px ${at.left}px round 22px)` },
      { clipPath: "inset(0px 0px 0px 0px round 0px)" },
    ],
    timing,
  );
  copy.style.transformOrigin = "47% 45px";
  const [x, y] = [box.clientWidth / 2 - (at.left + at.width * 0.47), box.clientHeight * 0.42 - (at.top + 45)];
  const gone = () => copy.remove();
  copy
    .animate(
      [
        { transform: "none", opacity: 1 },
        { opacity: 1, offset: 0.3 },
        { opacity: 0, offset: 0.8 },
        { transform: `translate(${x}px, ${y}px) scale(5)`, opacity: 0 },
      ],
      { ...timing, fill: "forwards" },
    )
    .finished.then(gone, gone);
}

let made = 0;
const fresh = (index: number, state: Layer["state"]): Layer => ({ key: made++, index, state });

function moved(layers: Layer[], move: Move): Layer[] {
  if (move.type === "settled") {
    const left = layers.filter(({ state }) => state !== "leaving");
    return left.length < layers.length ? left : layers;
  }
  if (move.type === "resized")
    return layers
      .filter(({ state }) => state === "showing")
      .map(({ index }) => ({ ...fresh(index, "showing"), wait: move.wait }));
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
export function Story({
  story,
  start = 0,
  from,
  onClose,
}: {
  story: WrappedStory;
  start?: number;
  /** What was tapped: the story grows out of it. */
  from?: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const slides = useMemo(() => SLIDES.map((make) => make(story)), [story]);
  const last = slides.length - 1;
  const [still] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [grows] = useState(!!from?.current && !still);
  const dialog = useRef<HTMLDialogElement>(null);
  const curtainRef = useRef<HTMLCanvasElement>(null);
  const fill = useRef<HTMLElement>(null);
  const [page, setPage] = useState<Scaled | null>(null);
  const url = use(PhotoUrl);
  const [layers, move] = useReducer(moved, start, (at) => [
    { ...fresh(Math.min(at, last), "showing"), wait: grows ? GROWS * 0.4 : 0 },
  ]);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(start >= last);
  const [posed, setPosed] = useState(false);
  const index = layers.find(({ state }) => state === "showing")?.index ?? 0;
  const slide = slides[index] as Slide;
  const video = useVideo();

  const tint = useRef((_ground: string) => {});
  /** The slide on show, for the clock. */
  const scene = useRef<Scene | null>(null);
  /** The one got ready behind it, and for how long it has been. */
  const next = useRef<{ scene: Scene; ms: number } | null>(null);
  /** What the frames read and write: never React state, so that no frame waits for a render. */
  const run = useRef({
    ms: grows ? -GROWS * 0.4 : 0,
    held: false,
    paused: false,
    index: start,
    before: null as Scene | null,
    cut: null as null | ((ms: number) => void),
    cutMs: 0,
    leaving: false,
  });

  useLayoutEffect(() => {
    const box = dialog.current;
    if (!box) return;
    const card = grows ? from?.current : null;
    const at = card?.getBoundingClientRect();
    box.showModal();
    box.focus();
    if (card && at) grow(box, card, at);
    let was: Scaled | undefined;
    const measure = () => {
      // As wide as the phone, or on its side, as large as a page still fits.
      const scale = Math.min(box.clientWidth / PAGE, box.clientHeight / LEAST);
      const style = getComputedStyle(box);
      const now: Scaled = {
        scale,
        left: (box.clientWidth - PAGE * scale) / 2,
        // A whole number, or its canvases end a hair's breadth above the phone's edge.
        height: Math.ceil(box.clientHeight / scale),
        top: Number.parseFloat(style.getPropertyValue("padding-top")) / scale + 62,
        bottom: Math.max(16, Number.parseFloat(style.getPropertyValue("padding-bottom")) / scale),
      };
      const before = was;
      if (before && (Object.keys(now) as (keyof Scaled)[]).every((key) => before[key] === now[key])) return;
      was = now;
      setPage(now);
      if (!before) return;
      run.current.before = null;
      move({ type: "resized", wait: -run.current.ms });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => {
      observer.disconnect();
      box.close();
    };
  }, [from, grows]);

  const go = useCallback(
    (to: number) => {
      const at = run.current;
      if (to < 0 || to > last) return;
      const back = to <= at.index;
      const next = slides[to] as Slide;
      const cuts = !back && !still && !next.over;
      at.before = (next.over || next.carries) && to === at.index + 1 && !still ? scene.current : null;
      at.index = to;
      // A slide starts as the last of its ground is laid.
      const wait = cuts && !next.carries ? CURTAIN * 0.8 : 0;
      at.ms = -wait;
      at.paused = false;
      setPaused(false);
      const canvas = curtainRef.current;
      const ctx = canvas?.getContext("2d");
      const [wide, high] = [(canvas?.width ?? 0) / SHARP, (canvas?.height ?? 0) / SHARP];
      if (ctx) {
        ctx.setTransform(SHARP, 0, 0, SHARP, 0, 0);
        ctx.clearRect(0, 0, wide, high);
      }
      if (canvas && ctx && cuts) {
        at.cut = curtain(ctx, wide, high, next.ground, next.cut);
        at.cutMs = 0;
      } else at.cut = null;
      setHidden(to === last);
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
      const shown = scene.current;
      if (!shown) return;
      const { play } = shown;
      const going = !at.held && !at.paused;
      if (going && next.current) {
        next.current.ms += passed;
        next.current.scene.play.ahead?.(next.current.ms);
      }
      if (going) at.ms += passed;
      const { seconds, turns } = slides[at.index] as Slide;
      const long = seconds * 1000;
      for (const turn of turns ?? []) if (at.ms >= turn.at && at.ms - passed < turn.at) tint.current(turn.ground);
      if (at.ms >= 0 && !still) {
        if (going || !shown.painted) play.paint(at.ms);
        shown.painted = true;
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

  // The last slide is drawn without them (go); after that a tap brings them back.
  useEffect(() => {
    if (index !== last) return;
    // "Again" and the ground the controls bring there come once the ones of the slide before have faded.
    const alone = setTimeout(() => setPosed(true), 240);
    const timer = setTimeout(() => setHidden(false), still ? 0 : DRAWN);
    return () => {
      clearTimeout(alone);
      clearTimeout(timer);
      setPosed(false);
    };
  }, [index, last, still]);
  // While the film comes, and until it has been shared, they stay for its button; a tap on the slide puts them away.
  const waits = video.is === "coming" || (video.is === "here" && !video.sent);
  useEffect(() => {
    if (index !== last || hidden || paused || waits) return;
    const timer = setTimeout(() => setHidden(true), LINGER);
    return () => clearTimeout(timer);
  }, [index, last, hidden, paused, waits]);
  const was = useRef(video.is);
  useEffect(() => {
    if (was.current === "coming" && video.is !== "coming") setHidden(false);
    was.current = video.is;
  }, [video.is]);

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
  /** Down and off the phone, from wherever a finger has pulled it to; then it is over. */
  const leave = () => {
    const box = dialog.current;
    if (!box || still) return onClose();
    if (run.current.leaving) return;
    run.current.leaving = true;
    box.setAttribute("data-leaving", "");
    const down = { transform: `translateY(${box.clientHeight}px) scale(0.9)`, borderRadius: "36px" };
    box
      .animate([{}, down], { duration: 240, easing: "cubic-bezier(0.4, 0, 0.9, 0.6)", fill: "forwards" })
      .finished.then(onClose, onClose);
  };
  const lift = (shift: number, settle = false) => {
    const box = dialog.current;
    if (!box) return;
    box.style.transition = settle ? "transform 260ms cubic-bezier(0.2, 0.8, 0.2, 1), border-radius 260ms" : "none";
    box.style.transform = shift ? `translateY(${shift}px) scale(${1 - Math.min(0.12, shift / 1800)})` : "";
    box.style.borderRadius = shift ? "36px" : "";
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (!event.isPrimary || (event.target as Element).closest("button, a")) return;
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
    if (!touch || !page || !event.isPrimary) return;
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
    if (!touch || !event.isPrimary) return;
    finger.current = null;
    clearTimeout(touch.hold);
    const quick = performance.now() - touch.at < HOLD;
    hold(false);
    const canceled = event.type === "pointercancel";
    if (touch.doing === "leave") {
      const pulled = event.clientY - touch.y;
      if (!canceled && (pulled > LEAVES || (pulled > 24 && touch.vy > FLICK))) leave();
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
      data-last={posed || undefined}
      data-grows={grows || undefined}
      data-still={still || undefined}
      style={{ background: slide.ground }}
      onCancel={(event) => {
        event.preventDefault();
        leave();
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
            key={layer.key}
            layer={layer}
            slide={slides[layer.index] as Slide}
            count={slides.length}
            page={page}
            still={still}
            showing={scene}
            next={next}
            before={() => run.current.before?.picture ?? null}
          />
        ))}
      <canvas
        ref={curtainRef}
        className="wr-curtain"
        width={PAGE * SHARP}
        height={Math.round(page?.height ?? 844) * SHARP}
      />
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
        onClose={leave}
        onAgain={posed ? () => go(0) : undefined}
      >
        {posed && page && slide.room && !!story.video && (
          <Save bytes={story.video} left={page.left + (PAGE / 2) * page.scale} top={slide.room(page) * page.scale} />
        )}
      </Controls>
    </dialog>
  );
}

/** The film's button on the last slide: it comes and goes with the controls, in their own black. */
function Save({ bytes, left, top }: { bytes: number; left: number; top: number }) {
  const video = useVideo();
  const [shares] = useState(sharesVideos);
  if (!shares)
    return (
      <a className="wr-save" style={{ left, top }} href={VIDEO_URL} download={VIDEO_NAME}>
        Download the video
      </a>
    );
  const coming = video.is === "coming";
  return (
    <>
      <button
        type="button"
        className="wr-save"
        style={{ left, top }}
        data-is={video.is}
        aria-busy={coming || undefined}
        onClick={() => pressVideo(bytes)}
      >
        {coming && <i style={{ transform: `scaleX(${video.come})` }} />}
        <span>{videoWords(video)}</span>
      </button>
      <p role="status" className="wr-aloud">
        {videoNews(video)}
      </p>
    </>
  );
}

/** One slide: its drawing under its words and over them, on a page 390 wide scaled to the phone. */
export function Sheet({
  layer,
  slide,
  count,
  page,
  still,
  showing,
  next,
  before,
}: {
  layer: Layer;
  slide: Slide;
  count: number;
  page: Scaled;
  still: boolean;
  showing: RefObject<Scene | null>;
  next?: RefObject<{ scene: Scene; ms: number } | null>;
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
      painted: false,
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
    if (layer.state === "waiting" && mine && next && !still) {
      const waiting = { scene: mine, ms: 0 };
      next.current = waiting;
      return () => {
        if (next.current === waiting) next.current = null;
      };
    }
    if (layer.state !== "showing" || !mine) return;
    showing.current = mine;
    return () => {
      if (showing.current === mine) showing.current = null;
    };
  }, [layer.state, showing, next, still]);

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
