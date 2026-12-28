import "@fontsource-variable/figtree";
import "../styles/app.css";
import type { WrappedDocument } from "@shared/wrapped/document";
import { createRoot } from "react-dom/client";
import { Story } from "./Story.tsx";
import { PhotoUrl } from "./slide.tsx";
import { SLIDES } from "./slides/index.ts";

/*
 * The story as a film: the page scripts/wrapped/film.ts builds, opens and photographs frame by frame. The app never
 * loads it. The player is the phone's own, left to play by itself, with nothing on it but the slides.
 */

const start = Number(new URLSearchParams(location.search).get("start"));
const story = (await (await fetch("/document.json")).json()) as WrappedDocument;
const bare = document.createElement("style");
bare.textContent = ".wr-controls { display: none }";
document.head.append(bare);
await Promise.all([document.fonts.load('900 40px "Wrapped"'), document.fonts.load('700 16px "Figtree Variable"')]);

createRoot(document.getElementById("film") as HTMLElement).render(
  <PhotoUrl value={(id, size) => `/photos/${size}/${id}`}>
    <Story story={story} start={start} onClose={() => {}} />
  </PhotoUrl>,
);
document.documentElement.dataset.slides = JSON.stringify(
  SLIDES.map((make) => make(story)).map(({ id, seconds }) => ({ id, seconds })),
);
