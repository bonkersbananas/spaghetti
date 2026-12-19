import { beforeEach, describe, expect, it } from "vitest";
import type { PrinterResponse } from "../../src/shared/api.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

let cookie: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
});

const make = async (extra: Record<string, unknown> = {}) => {
  const id = crypto.randomUUID();
  const response = await request("/api/spools", { method: "POST", cookie, json: { id, material: "PLA", ...extra } });
  return { id, response };
};
const slots = async () =>
  (await (await request("/api/printer", { cookie })).json<PrinterResponse>()).slots as Record<string, string>;
const load = (slot: string, json: unknown) => request(`/api/printer/slots/${slot}`, { method: "PUT", cookie, json });

describe("loading a spool into a slot", () => {
  it("is done in the request that creates the spool, taking out what the slot held", async () => {
    const first = await make({ slot: "A1" });
    expect(first.response.status).toBe(201);
    expect(await slots()).toEqual({ A1: first.id });
    const second = await make({ slot: "A1" });
    expect(second.response.status).toBe(201);
    expect(await slots()).toEqual({ A1: second.id });
  });

  it("refuses a slot that doesn't exist", async () => {
    expect((await make({ slot: "Z9" })).response.status).toBe(400);
  });

  it("swaps with what the slot held, in one request, when told where the spool came from", async () => {
    const a = await make();
    const b = await make();
    await load("A1", { spoolId: a.id });
    await load("A2", { spoolId: b.id });
    // a dragged from A1 onto A2: b goes to A1.
    expect((await load("A2", { spoolId: a.id, displaceTo: "A1" })).status).toBe(200);
    expect(await slots()).toEqual({ A1: b.id, A2: a.id });
  });

  it("without displaceTo, what the slot held comes out as before; an empty slot swaps nothing", async () => {
    const a = await make();
    const b = await make();
    await load("A1", { spoolId: a.id });
    await load("A2", { spoolId: b.id });
    await load("A2", { spoolId: a.id });
    expect(await slots()).toEqual({ A2: a.id });
    await load("B1", { spoolId: a.id, displaceTo: "A2" });
    expect(await slots()).toEqual({ B1: a.id });
  });
});
