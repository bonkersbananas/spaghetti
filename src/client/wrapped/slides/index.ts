import type { SlideMaker } from "../slide.tsx";
import { colours } from "./colours.tsx";
import { cover } from "./cover.tsx";
import { days } from "./days.tsx";
import { failures } from "./failures.tsx";
import { first } from "./first.tsx";
import { hours } from "./hours.tsx";
import { longest } from "./longest.tsx";
import { night } from "./night.tsx";
import { pasta } from "./pasta.tsx";
import { photos } from "./photos.tsx";
import { poster } from "./poster.tsx";
import { streak } from "./streak.tsx";
import { top } from "./top.tsx";
import { two } from "./two.tsx";

/** So many prints, so many failures, then a run without one: the order is the plot. */
export const SLIDES: SlideMaker[] = [
  cover,
  first,
  hours,
  colours,
  top,
  night,
  longest,
  days,
  failures,
  streak,
  two,
  photos,
  pasta,
  poster,
];
