import { describe, expect, it } from "vitest";
import { clippedTouchTargets, unpositionedTouchTargets } from "../../scripts/lib/touch-target.ts";

describe("design lint: touch-target needs a position", () => {
  it("passes a class string that positions the control", () => {
    expect(unpositionedTouchTargets(`<a className="focus-ring touch-target relative flex">`)).toEqual([]);
    expect(unpositionedTouchTargets(`<a className="touch-target absolute top-1 right-1">`)).toEqual([]);
  });

  it("flags one that doesn't, and a responsive position that leaves phones out", () => {
    expect(unpositionedTouchTargets(`<a className="focus-ring touch-target flex">`)).toEqual([1]);
    expect(unpositionedTouchTargets(`<a className="touch-target md:relative">`)).toEqual([1]);
    expect(unpositionedTouchTargets(`<a className="touch-target relative-ish">`)).toEqual([1]);
  });

  it("reads the whole cn() call", () => {
    const ok = `className={cn(\n  "touch-target flex",\n  big && "relative size-8",\n)}`;
    expect(unpositionedTouchTargets(ok)).toEqual([]);
    const bad = `className={cn(\n  "touch-target flex",\n  big && "size-8",\n)}\n<b className="relative">`;
    expect(unpositionedTouchTargets(bad)).toEqual([2]);
  });

  it("skips comments and ignored lines", () => {
    expect(unpositionedTouchTargets(`// a touch-target overlay\n* touch-target`)).toEqual([]);
    expect(
      unpositionedTouchTargets(`<a className="touch-target"> // design-lint-ignore: placed by its parent`),
    ).toEqual([]);
  });

  it("would have caught the build page's recipe link in PR 609's parent", () => {
    expect(unpositionedTouchTargets(`className="focus-ring touch-target rounded-xs font-semibold underline"`)).toEqual([
      1,
    ]);
  });
});

describe("design lint: a hit area its own element cuts off", () => {
  it("flags touch-target with overflow-hidden on one element", () => {
    expect(clippedTouchTargets(`"touch-target relative h-7 overflow-hidden rounded-full"`)).toEqual([1]);
  });

  it("flags one that is 44 px on a phone but smaller on a tablet", () => {
    expect(clippedTouchTargets(`"touch-target relative size-11 overflow-hidden md:size-9"`)).toEqual([1]);
  });

  it("passes one that clips nothing, or is 44 px already", () => {
    expect(clippedTouchTargets(`"touch-target relative h-7 rounded-full"`)).toEqual([]);
    expect(clippedTouchTargets(`"touch-target relative size-11 overflow-hidden"`)).toEqual([]);
    expect(
      clippedTouchTargets(`"touch-target relative overflow-hidden" // design-lint-ignore: its label is the target`),
    ).toEqual([]);
  });
});
