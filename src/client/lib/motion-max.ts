import { domMax, preloadFeatures } from "motion/react";

/**
 * The rest of motion's features (layout animations, drag): loaded when the app is idle (see MotionMax in
 * routes/__root.tsx).
 *
 * The code a draggable row fetches for itself goes first. LazyMotion makes `domMax` known to every component without
 * telling the rows already on the page: one that React was drawing again just then took up the drag feature without
 * the node it measures with, and the whole page went to the error screen ("Cannot read properties of undefined
 * (reading 'addEventListener')", motion 15.0.3). `preloadFeatures` gives the rows on the page theirs as it arrives.
 */
export const loadMax = () => preloadFeatures().then(() => domMax);
