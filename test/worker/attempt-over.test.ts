import { beforeEach, describe, expect, it } from "vitest";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

let cookie: string;
const uuid = () => crypto.randomUUID();

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
});

async function waiting() {
  const item = uuid();
  const id = uuid();
  await request("/api/items", { method: "POST", json: { id: item, title: "Hook", stage: "building" }, cookie });
  await request(`/api/items/${item}/attempts`, { method: "POST", json: { id, outcome: null }, cookie });
  return id;
}

const patch = async (id: string, json: object) => {
  const response = await request(`/api/attempts/${id}`, { method: "PATCH", json, cookie });
  expect(response.status).toBe(200);
  return (await response.json<{ attempt: { outcome: string | null; failureTags: string[] } }>()).attempt;
};

describe("an outcome said over several prints (decision 0110)", () => {
  it("fills an empty one, and replaces or clears only what the screen said itself", async () => {
    const id = await waiting();
    expect((await patch(id, { outcome: "success", over: [] })).outcome).toBe("success");
    expect((await patch(id, { outcome: "partial", over: ["success"] })).outcome).toBe("partial");
    expect((await patch(id, { outcome: null, over: ["success", "partial"] })).outcome).toBeNull();
    // A take-back of what never landed finds nothing there: nothing to do.
    expect((await patch(id, { outcome: null, over: ["success"] })).outcome).toBeNull();
  });

  it("writes nothing over someone else's answer, and says what theirs is", async () => {
    const id = await waiting();
    await patch(id, { outcome: "failed", failureTags: ["warping"] });
    for (const json of [
      { outcome: "success", over: [] },
      { outcome: null, over: ["success"] },
    ]) {
      const kept = await patch(id, json);
      expect(kept.outcome).toBe("failed");
      expect(kept.failureTags).toEqual(["warping"]);
    }
    // Without `over`, as a print's own sheet saves, the newest answer stands.
    expect((await patch(id, { outcome: "success" })).outcome).toBe("success");
  });
});

describe("the other person's answer that says the same (decision 0110)", () => {
  it("is left as theirs: this screen can't take it back", async () => {
    await addUser("sam", "battery staple", "Sam Lee", "basil");
    const theirs = await signIn("sam", "battery staple");
    const id = await waiting();
    await request(`/api/attempts/${id}`, { method: "PATCH", json: { outcome: "success" }, cookie: theirs });
    // This phone hasn't heard, taps Worked too, then takes it back.
    expect((await patch(id, { outcome: "success", over: [] })).outcome).toBe("success");
    expect((await patch(id, { outcome: null, over: ["success"] })).outcome).toBe("success");
    expect((await patch(id, { outcome: "failed", over: ["success"] })).outcome).toBe("success");
  });
});
