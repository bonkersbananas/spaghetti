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

export const SLIDES: SlideMaker[] = [
  cover,
  first,
  hours,
  days,
  night,
  colours,
  longest,
  failures,
  streak,
  top,
  two,
  photos,
  pasta,
  poster,
];
