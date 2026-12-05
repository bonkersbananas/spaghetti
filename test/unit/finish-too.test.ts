import { describe, expect, it } from "vitest";
import { offersFinishBuild } from "../../src/shared/finish-too.ts";

const build = (stage: "idea" | "building" | "done" | "shelved", ...outcomes: (string | null)[]) => ({
  stage,
  attempts: outcomes.map((outcome, index) => ({ id: `a${index}`, outcome })),
});

describe("when the answer sheet offers Finish build too", () => {
  it("offers it when this print Worked and nothing else is left", () => {
    expect(offersFinishBuild(build("building", null), { id: "a0" }, "success")).toBe(true);
    expect(offersFinishBuild(build("building", "failed", null, "partial"), { id: "a1" }, "success")).toBe(true);
  });

  it("is not offered for any other answer, or none yet", () => {
    for (const outcome of ["partial", "failed", null] as const)
      expect(offersFinishBuild(build("building", null), { id: "a0" }, outcome)).toBe(false);
  });

  it("is not offered while the printer still asks which build the print belongs to", () => {
    const asking = { id: "a0", print: { asking: true } };
    expect(offersFinishBuild(build("building", null), asking, "success")).toBe(false);
    expect(offersFinishBuild(build("building", null), { id: "a0", print: { asking: false } }, "success")).toBe(true);
  });

  it("is not offered when the build is not being built", () => {
    for (const stage of ["idea", "done", "shelved"] as const)
      expect(offersFinishBuild(build(stage, null), { id: "a0" }, "success")).toBe(false);
  });

  it("is not offered while another print is on the bed or waiting for its answer", () => {
    expect(offersFinishBuild(build("building", null, null), { id: "a0" }, "success")).toBe(false);
    expect(offersFinishBuild(build("building", "success", null, null), { id: "a1" }, "success")).toBe(false);
  });
});
