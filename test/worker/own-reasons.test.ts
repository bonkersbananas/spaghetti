import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { SearchResponse, TagResponse, TagsResponse } from "../../src/shared/api.ts";
import { TAG_LABEL_MAX } from "../../src/shared/attempts.ts";
import { guestRoute } from "../../src/worker/guest/index.tsx";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

let cookie: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
});

const add = (label: string) => request("/api/tags", { method: "POST", cookie, json: { kind: "failure", label } });

/** A build with one Spaghetti attempt that has these tags. */
async function printed(failureTags: string[], successNotes: string[] = []) {
  const itemId = crypto.randomUUID();
  await request("/api/items", { method: "POST", cookie, json: { id: itemId, title: "Tugboat", stage: "building" } });
  const response = await request(`/api/items/${itemId}/attempts`, {
    method: "POST",
    cookie,
    json: { id: crypto.randomUUID(), outcome: successNotes.length ? "partial" : "failed", failureTags, successNotes },
  });
  expect(response.status).toBe(201);
}

const search = async (query: string) =>
  (await (await request(`/api/search?${query}`, { cookie })).json<SearchResponse>()).attempts;

describe("reasons in someone's own words", () => {
  it(`takes a sentence of ${TAG_LABEL_MAX} characters as typed, and no more`, async () => {
    const label = "Små hål i loggan på ovansidan, mest vid Å, när plattan var kall och draget kom in".slice(
      0,
      TAG_LABEL_MAX,
    );
    const { tag } = await (await add(label)).json<TagResponse>();
    expect(tag.label).toBe(label.trim());
    expect((await add("x".repeat(TAG_LABEL_MAX + 1))).status).toBe(400);
  });

  it("keeps two that begin alike two, and finds each by a word at its end", async () => {
    const begins = "The corner nearest the door lifted a little after the first hour of";
    const slugs: string[] = [];
    for (const end of ["printing", "cooling"]) {
      const { tag } = await (await add(`${begins} ${end}`)).json<TagResponse>();
      slugs.push(tag.slug);
    }
    expect(new Set(slugs).size).toBe(2);
    await printed([slugs[1] as string]);
    expect(await search("q=cooling")).toHaveLength(1);
    expect(await search("q=printing")).toHaveLength(0);
    expect(await search(`tag=${slugs[1]}`)).toHaveLength(1);
  });

  it("unites a reason written before with the built-in tag of its slug", async () => {
    await printed(["surface-holes"]);
    const { tag } = await (await add("surface holes")).json<TagResponse>();
    expect(tag).toEqual({ kind: "failure", slug: "surface-holes", label: "Surface holes" });
    const typedOut = await (await add("Scruffy top layer")).json<TagResponse>();
    expect(typedOut.tag.slug).toBe("top-layer-scruffy");
    expect((await (await request("/api/tags", { cookie })).json<TagsResponse>()).tags).toEqual([]);
    expect(await search("tag=surface-holes")).toHaveLength(1);
    // The problem's words in other words.
    expect(await search("q=hole")).toHaveLength(1);
  });

  it("marks a sentence on the shared page, in the colour of its kind", async () => {
    const label = "Corner lifted after the first hour of printing";
    const { tag } = await (await add(label)).json<TagResponse>();
    const good = "The lid closes with a soft click and stays";
    await request("/api/tags", { method: "POST", cookie, json: { kind: "success", label: good } });
    await printed([tag.slug, "warping"], [good.toLowerCase().replaceAll(" ", "-")]);
    const [itemId] = (await (await request("/api/items", { cookie })).json<{ items: { id: string }[] }>()).items.map(
      (item) => item.id,
    );
    const made = await request(`/api/shares/items/${itemId}`, { method: "PUT", cookie });
    const { share } = await made.json<{ share: { token: string } }>();
    const page = await (await guestRoute(new Request(`https://spaghetti.test/s/${share.token}`), env)).text();
    expect(page).toContain('class="gp-chip gp-chip--tomato gp-chip--long"');
    expect(page).toContain('class="gp-chip gp-chip--tomato">Warping');
    expect(page).toContain('class="gp-chip gp-chip--basil gp-chip--long"');
  });
});
