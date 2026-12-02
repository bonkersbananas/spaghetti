/**
 * The animation features <LazyMotion> loads, in two steps so the first load carries only what the first screen
 * needs: these (animate, exit, press: entrances, toasts, presses) right after the first render, and `domMax` (layout
 * animations and drag: cards that land, the photo strip's reorder) once the app is idle. Kept apart from the
 * components so the first load carries only motion's small `m`.
 *
 * motion's `domAnimation` also holds hover, focus and in-view, which nothing here uses as a prop (whileHover,
 * whileFocus, whileInView): leaving them out takes about 1 kB gzip off every screen. They arrive with `domMax`, which
 * registers every feature for the whole app, so a component that wants one later still gets it once idle.
 */

import { PressGesture } from "@framer-motion-es/gestures/press.mjs";
import { animations } from "@framer-motion-es/motion/features/animations.mjs";
import { createDomVisualElement } from "@framer-motion-es/render/dom/create-visual-element.mjs";
import type { FeatureBundle } from "motion/react";

const features = { renderer: createDomVisualElement, ...animations, tap: { Feature: PressGesture } } as FeatureBundle;
export default features;
