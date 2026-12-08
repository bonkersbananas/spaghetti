import { describe, expect, it } from "vitest";
import { HttpError } from "../../bridge/api.ts";
import type { Job } from "../../bridge/job-machine.ts";
import { type JobContext, photoJob } from "../../bridge/jobs.ts";

const job = { key: "k", name: "auto_cali_for_user_param.gcode" } as unknown as Job;
const context = (status: number | null) => {
  const logs: string[] = [];
  const ctx = {
    api: {
      putPhoto: async () => {
        if (status) throw new HttpError(status, "no");
        return {};
      },
    },
    store: { attemptFor: () => ({ itemId: "i", attemptId: "a" }) },
    printerId: "p",
    log: (m: string) => logs.push(m),
  } as unknown as JobContext;
  return { ctx, logs };
};
const run = (ctx: JobContext) => photoJob(ctx, { type: "photo", job, takenAt: 1 }, new Uint8Array([0xff, 0xd8, 0xff]));

describe("photoJob", () => {
  it("counts a frame for a build the app no longer has as done", async () => {
    const { ctx, logs } = context(404);
    await run(ctx);
    expect(logs[0]).toContain("its build is gone");
  });
  it("still fails on other answers, so they are retried or set aside", async () => {
    await expect(run(context(500).ctx)).rejects.toBeInstanceOf(HttpError);
    await expect(run(context(400).ctx)).rejects.toBeInstanceOf(HttpError);
  });
});
