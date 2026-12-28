import { beforeEach, describe, expect, it } from "vitest";
import type { AttemptResponse, InsightsResponse, ItemResponse, JournalResponse } from "../../src/shared/api.ts";
import type { AttemptSettings, Outcome } from "../../src/shared/attempts.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

let cookie: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
});

async function build(title: string) {
  const response = await request("/api/items", {
    method: "POST",
    cookie,
    json: { id: crypto.randomUUID(), title, stage: "building" },
  });
  return (await response.json<ItemResponse>()).item.id;
}

async function attempt(itemId: string, outcome: Outcome, settings: AttemptSettings, failureTags: string[] = []) {
  const response = await request(`/api/items/${itemId}/attempts`, {
    method: "POST",
    cookie,
    json: { id: crypto.randomUUID(), outcome, settings, failureTags },
  });
  expect(response.status).toBe(201);
  return (await response.json<AttemptResponse>()).attempt;
}

describe("GET /api/insights", () => {
  it("needs a signed-in person", async () => {
    expect((await request("/api/insights")).status).toBe(401);
  });

  it("is an empty year with nothing printed", async () => {
    const response = await request("/api/insights?year=2026", { cookie });
    const { insights } = await response.json<InsightsResponse>();
    expect(insights).toMatchObject({ year: 2026, prints: 0, failures: [], longestBuilds: [], made: [], madeTotal: 0 });
    expect(insights.months).toHaveLength(12);
  });

  it("counts this year's attempts and says what fixed a failure", async () => {
    const item = await build("Tugboat");
    await attempt(item, "failed", { bedTemperature: 55, filaments: [{ type: "PLA" }], bedType: "Textured PEI Plate" }, [
      "warping",
    ]);
    await attempt(item, "success", { bedTemperature: 65, filaments: [{ type: "PLA" }], bedType: "Textured PEI Plate" });
    const year = new Date().getUTCFullYear();
    const { insights } = await (await request(`/api/insights?year=${year}`, { cookie })).json<InsightsResponse>();
    expect(insights.prints).toBe(2);
    expect(insights.outcomes).toEqual({ success: 1, partial: 0, failed: 1 });
    expect(insights.byMaterial).toEqual([{ label: "PLA", total: 2, worked: 1, percent: 50 }]);
    expect(insights.byPlate[0]?.label).toBe("Textured PEI");
    expect(insights.failures).toEqual([
      { slug: "warping", label: "Warping", count: 1, fixes: [{ phrase: "a warmer bed", count: 1 }] },
    ]);
  });

  it("names an untitled build as the rest of the app does, not blank", async () => {
    const response = await request("/api/items", {
      method: "POST",
      cookie,
      json: { id: crypto.randomUUID(), note: "Pegboard hook for the hose.\nMore later.", stage: "building" },
    });
    const id = (await response.json<ItemResponse>()).item.id;
    for (let i = 0; i < 3; i++) await attempt(id, "partial", { filaments: [{ type: "PLA" }] });
    const year = new Date().getUTCFullYear();
    const { insights } = await (await request(`/api/insights?year=${year}`, { cookie })).json<InsightsResponse>();
    expect(insights.longestBuilds.map((long) => long.title)).toEqual(["Pegboard hook for the hose"]);
  });

  it("never pictures a build with a photo of a deleted attempt", async () => {
    const id = await build("Vase");
    for (let i = 0; i < 3; i++) await attempt(id, "partial", { filaments: [{ type: "PLA" }] });
    const gone = await attempt(id, "partial", { filaments: [{ type: "PLA" }] });
    const form = new FormData();
    for (const [key, value] of Object.entries({ width: "800", height: "600", color: "#aabbcc", attemptId: gone.id }))
      form.set(key, value);
    for (const name of ["large", "thumb"])
      form.set(name, new File([new Uint8Array([0xff, 0xd8, 1])], "p.jpg", { type: "image/jpeg" }));
    const sent = await request(`/api/items/${id}/photos/${crypto.randomUUID()}`, { method: "PUT", cookie, body: form });
    expect(sent.status).toBe(201);
    expect((await request(`/api/attempts/${gone.id}`, { method: "DELETE", cookie })).ok).toBe(true);
    const year = new Date().getUTCFullYear();
    const { insights } = await (await request(`/api/insights?year=${year}`, { cookie })).json<InsightsResponse>();
    expect(insights.longestBuilds).toMatchObject([{ itemId: id, attempts: 3, photo: null }]);
  });

  it("counts a print by the viewer's zone, on workerd, and by the minutes for an older app or an unknown zone", async () => {
    const item = await build("Tugboat");
    const response = await request(`/api/items/${item}/attempts`, {
      method: "POST",
      cookie,
      json: {
        id: crypto.randomUUID(),
        outcome: "success",
        settings: {},
        printedAt: Date.parse("2026-07-01T00:30:00+02:00"),
      },
    });
    expect(response.status).toBe(201);
    const monthOf = async (query: string) => {
      const answer = await request(`/api/insights?year=2026&${query}`, { cookie });
      expect(answer.status).toBe(200);
      return (await answer.json<InsightsResponse>()).insights.months.findIndex((month) => month.success === 1);
    };
    expect(await monthOf("tz=-60&zone=Europe%2FStockholm")).toBe(6);
    expect(await monthOf("tz=300&zone=America%2FNew_York")).toBe(5);
    expect(await monthOf("tz=-60")).toBe(5);
    expect(await monthOf("tz=-120&zone=Mars%2FOlympus_Mons")).toBe(6);
    expect(await monthOf("zone=Mars%2FOlympus_Mons")).toBe(5);
  });

  it("counts as many of each outcome as the Journal then lists for that year, to the minute at both New Years", async () => {
    const item = await build("Tugboat");
    // Stockholm's clock (UTC+1 in winter): two prints outside 2026 by a minute, two inside it by one, some between.
    const prints: Array<[string, Outcome]> = [
      ["2025-12-31T23:59:00+01:00", "failed"],
      ["2026-01-01T00:01:00+01:00", "failed"],
      ["2026-07-01T00:30:00+02:00", "partial"],
      ["2026-08-01T12:00:00+02:00", "success"],
    ];
    for (const [at, outcome] of prints) {
      const response = await request(`/api/items/${item}/attempts`, {
        method: "POST",
        cookie,
        json: { id: crypto.randomUUID(), outcome, settings: {}, printedAt: Date.parse(at) },
      });
      expect(response.status).toBe(201);
    }
    // Every print is in the past for the server; the end of the year is walked with the year before.
    const midnight = (year: number) => Date.parse(`${year}-01-01T00:00:00+01:00`);
    const counts: Record<number, Record<Outcome, number>> = {
      2025: { success: 0, partial: 0, failed: 1 },
      2026: { success: 1, partial: 1, failed: 1 },
    };
    for (const year of [2025, 2026]) {
      const answer = await request(`/api/insights?year=${year}&zone=Europe%2FStockholm`, { cookie });
      const { insights } = await answer.json<InsightsResponse>();
      expect(insights.outcomes).toEqual(counts[year]);
      for (const outcome of ["success", "partial", "failed"] as const) {
        let listed = 0;
        let cursor: string | null = "";
        // A page at a time: the year holds on every page.
        while (cursor !== null) {
          const span = `from=${midnight(year)}&to=${midnight(year + 1) - 1}`;
          const path = `/api/journal?outcome=${outcome}&${span}&limit=1${cursor && `&cursor=${cursor}`}`;
          const page: JournalResponse = await (await request(path, { cookie })).json<JournalResponse>();
          listed += page.entries.length;
          cursor = page.next;
        }
        expect(listed, `${outcome} in ${year}`).toBe(insights.outcomes[outcome]);
      }
    }
  });

  it("refuses a year that makes no sense", async () => {
    expect((await request("/api/insights?year=abc", { cookie })).status).toBe(400);
  });
});
