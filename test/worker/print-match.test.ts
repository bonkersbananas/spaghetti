import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NewTokenResponse } from "../../src/shared/agents.ts";
import type { AttemptResponse, PrintSuggestionsResponse } from "../../src/shared/api.ts";
import { PRINT_MATCHES_PER_DAY, runPrintMatch } from "../../src/worker/print-match/run.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

/** Made-up builds: a print the matcher can't place, and the builds Claude is asked about. */
type Answer = { pick?: string | null; reason?: string; status?: number; stopReason?: string };

/**
 * Stubs the Anthropic API. The answer names a build by its title; the stand-in finds the key the prompt gave it
 * ("[c2] Desk light").
 */
function stubClaude(answer: Answer = {}) {
  const prompts: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== "api.anthropic.com") return new Response("nope", { status: 404 });
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
    const prompt = body.messages[0]?.content ?? "";
    prompts.push(prompt);
    if (answer.status) {
      return Response.json({ type: "error", error: { type: "api_error", message: "no" } }, { status: answer.status });
    }
    const title = answer.pick;
    const key = title ? (prompt.match(new RegExp(`\\[(c\\d+)\\] ${title}`))?.[1] ?? "c99") : null;
    return Response.json({
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: "claude-opus-5-5",
      content:
        answer.stopReason === "refusal"
          ? []
          : [{ type: "text", text: JSON.stringify({ pick: key, reason: answer.reason ?? "" }) }],
      stop_reason: answer.stopReason ?? "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 10 },
    });
  });
  return { prompts };
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let cookie: string;
let token: string;
const uuid = () => crypto.randomUUID();
const asBridge = (path: string, init: RequestInit & { json?: unknown } = {}) =>
  request(path, { ...init, headers: { Authorization: `Bearer ${token}`, Origin: "http://printer.test" } });

beforeEach(async () => {
  await resetDb();
  await addUser("sam", "correct horse", "Sam Lind", "sea");
  cookie = await signIn("sam", "correct horse");
  const made = await request("/api/agents", {
    method: "POST",
    json: { name: "Printer bridge", scopes: ["read", "attempts", "printer"] },
    cookie,
  });
  token = (await made.json<NewTokenResponse>()).token;
  await asBridge("/api/printer/bridge", { method: "PUT", json: { printerState: "idle", progress: null } });
  env.PRINT_MATCH_ON_FILE = "on";
});
afterEach(() => {
  env.PRINT_MATCH_ON_FILE = "off";
  vi.restoreAllMocks();
});

async function build(title: string, stage: "building" | "idea" = "building") {
  const id = uuid();
  await request("/api/items", { method: "POST", cookie, json: { id, title, stage } });
  await env.DB.prepare("UPDATE items SET started_at = ? WHERE id = ?")
    .bind(Date.now() - 26 * 60 * 60_000, id)
    .run();
  return id;
}

/** What the bridge does for a print: a build named after it, then the attempt in that build. */
async function bridgePrints(name: string) {
  const ownId = uuid();
  const attemptId = uuid();
  await asBridge("/api/items", { method: "POST", json: { id: ownId, title: name, stage: "building" } });
  const response = await asBridge(`/api/items/${ownId}/attempts`, {
    method: "POST",
    json: { id: attemptId, printedAt: Date.now(), print: { name, plate: 1, estimateMinutes: 48 } },
  });
  expect(response.status).toBe(201);
  return { ownId, attemptId, attempt: (await response.json<AttemptResponse>()).attempt };
}

const suggestions = async (attemptId: string) =>
  (await (await request(`/api/attempts/${attemptId}/suggestions`, { cookie })).json<PrintSuggestionsResponse>())
    .suggestions;
const runs = async () => (await env.DB.prepare("SELECT * FROM print_match_runs").all()).results;
const settled = () =>
  vi.waitFor(
    async () => {
      const [row] = await runs();
      expect(row?.status).toBeDefined();
      expect(row?.status).not.toBe("asking");
      return row;
    },
    { timeout: 5000 },
  );

async function addFile(itemId: string, name: string) {
  const fileId = uuid();
  const body = new FormData();
  body.set("name", name);
  body.set("size", "4");
  body.set("plate", "1");
  body.set("plateCount", "1");
  body.set("prefill", JSON.stringify({ estimatedMinutes: 30, weightGrams: 1 }));
  body.set("thumb", new File([PNG], "plate_1.png", { type: "image/png" }));
  body.set("file", new File([new Uint8Array([0x50, 0x4b, 3, 4])], name));
  expect((await request(`/api/items/${itemId}/files/${fileId}`, { method: "PUT", body, cookie })).status).toBe(201);
  return fileId;
}

async function putAttemptFile(attemptId: string, name: string, estimatedMinutes: number) {
  const body = new FormData();
  body.set("id", uuid());
  body.set("name", name);
  body.set("size", "4");
  body.set("plate", "1");
  body.set("plateCount", "1");
  body.set("prefill", JSON.stringify({ estimatedMinutes, weightGrams: 1 }));
  body.set("file", new File([new Uint8Array([0x50, 0x4b, 3, 4])], name));
  expect((await request(`/api/attempts/${attemptId}/file`, { method: "PUT", body, cookie })).status).toBe(201);
}

describe("a printer's build still asking, that a person has put a model in (decision 0093, Dec 5: lotus holder)", () => {
  /** The printer's build for "lotus_white_yellow", unanswered for hours, with its own file as the bridge uploads it. */
  async function setUp(addModel: boolean) {
    const first = await bridgePrints("lotus_white_yellow");
    await putAttemptFile(first.attemptId, "lotus_white_yellow.3mf", 48);
    // It began hours ago, and nobody has said what it is.
    const ago = Date.now() - 3 * 60 * 60_000;
    await env.DB.prepare("UPDATE attempts SET created_at = ?, printed_at = ? WHERE id = ?")
      .bind(ago, ago, first.attemptId)
      .run();
    let fileId: string | null = null;
    if (addModel) {
      fileId = await addFile(first.ownId, "lotus_holder_recessed.3mf");
      await request(`/api/files/${fileId}/downloads`, { method: "POST", cookie });
    }
    return { lotus: first.ownId, fileId };
  }
  it("files the print there when its file was added to the build and sent", async () => {
    const { lotus } = await setUp(true);
    const { attempt } = await bridgePrints("lotus_holder_recessed");
    expect(attempt.itemId).toBe(lotus);
  });
  it("still asks about a build nobody has put anything in", async () => {
    const { lotus } = await setUp(false);
    const { attempt } = await bridgePrints("lotus_holder_recessed");
    expect(attempt.itemId).not.toBe(lotus);
  });
  it("asks about a reprint of the print it still asks about: its title and its own file are that print", async () => {
    const { lotus } = await setUp(true);
    const { attempt } = await bridgePrints("lotus_white_yellow");
    expect(attempt.itemId).not.toBe(lotus);
    expect(attempt.print).toMatchObject({ placed: "new", asking: true });
  });
  it("files the reprint in a build that keeps the file, not in the asking build (the person's build wins)", async () => {
    const { lotus } = await setUp(true);
    const kept = await build("Lotus box");
    await addFile(kept, "lotus_white_yellow.3mf");
    const { attempt } = await bridgePrints("lotus_white_yellow");
    expect(attempt.itemId).not.toBe(lotus);
  });
  it("is not reopened by a model that was added and then deleted, or one an agent added", async () => {
    const { lotus, fileId } = await setUp(true);
    await request(`/api/items/${lotus}/files/${fileId}`, { method: "DELETE", cookie });
    const { attempt } = await bridgePrints("lotus_holder_recessed");
    expect(attempt.itemId).not.toBe(lotus);
  });
  it("is not reopened by a model an agent added", async () => {
    const { lotus, fileId } = await setUp(true);
    await env.DB.prepare("UPDATE item_files SET created_via = ? WHERE id = ?").bind(uuid(), fileId).run();
    const { attempt } = await bridgePrints("lotus_holder_recessed");
    expect(attempt.itemId).not.toBe(lotus);
  });
});

describe("Claude's second opinion on a print", () => {
  it("is asked once when the matcher isn't sure, and its pick leads the question with its reason", async () => {
    const web = stubClaude({ pick: "Desk light", reason: "Its last prints were lamp shades like this one." });
    const desk = await build("Desk light");
    const shelf = await build("Shelf brackets");
    // The matcher finds the shelf's name in it but isn't sure (no file, not started just before); nothing for the desk light.
    const { attemptId, attempt } = await bridgePrints("Shelf-bracket-v2-print");
    expect(attempt.print).toMatchObject({ placed: "new", asking: true });

    const run = await settled();
    expect(run).toMatchObject({ status: "picked", item_id: desk, run_outcome: "picked" });
    expect(JSON.parse(String(run?.candidate_ids))).toEqual(expect.arrayContaining([desk, shelf]));
    expect(JSON.parse(String(run?.detail))).toMatchObject({ model: "claude-opus-5-5" });
    expect(web.prompts).toHaveLength(1);
    expect(web.prompts[0]).toContain("Name: Shelf-bracket-v2-print");
    expect(web.prompts[0]).toContain("The app's matcher: Same name");
    expect(web.prompts[0]).toContain("Printer's estimate: 48 min");

    const offered = await suggestions(attemptId);
    expect(offered.map((one) => one.itemId)).toEqual([desk, shelf]);
    expect(offered[0]?.reasons[0]).toEqual({ kind: "claude", why: "Its last prints were lamp shades like this one" });
    // It placed nothing: the print is still in the printer's own build, asking.
    const still = await env.DB.prepare("SELECT asking, item_id FROM print_jobs WHERE attempt_id = ?")
      .bind(attemptId)
      .first();
    expect(still).toMatchObject({ asking: 1, item_id: attempt.itemId });

    // Asked once: a second run does nothing.
    await runPrintMatch(env, attemptId);
    expect(web.prompts).toHaveLength(1);
  });

  it("isn't asked when the matcher places the print", async () => {
    const web = stubClaude({ pick: "Desk light" });
    const desk = await build("Desk light");
    const fileId = uuid();
    const body = new FormData();
    body.set("name", "desk-lamp-arm.3mf");
    body.set("size", "4");
    body.set("plate", "1");
    body.set("plateCount", "1");
    body.set("prefill", JSON.stringify({ estimatedMinutes: 30, weightGrams: 1 }));
    body.set("thumb", new File([PNG], "plate_1.png", { type: "image/png" }));
    body.set("file", new File([new Uint8Array([0x50, 0x4b, 3, 4])], "desk-lamp-arm.3mf"));
    expect((await request(`/api/items/${desk}/files/${fileId}`, { method: "PUT", body, cookie })).status).toBe(201);
    await request(`/api/files/${fileId}/downloads`, { method: "POST", cookie });
    const { attempt } = await bridgePrints("desk-lamp-arm(2)");
    expect(attempt.itemId).toBe(desk);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(web.prompts).toHaveLength(0);
    expect(await runs()).toHaveLength(0);
  });

  it("leaves the matcher's suggestions when Claude names none, or the call fails", async () => {
    stubClaude({ pick: null });
    await build("Desk light");
    const shelf = await build("Shelf brackets");
    const first = await bridgePrints("Shelf-bracket-v2-print");
    expect(await settled()).toMatchObject({ status: "none", item_id: null });
    expect((await suggestions(first.attemptId)).map((one) => one.itemId)).toEqual([shelf]);

    vi.restoreAllMocks();
    await resetDb();
    await addUser("sam", "correct horse", "Sam Lind", "sea");
    cookie = await signIn("sam", "correct horse");
    const made = await request("/api/agents", {
      method: "POST",
      json: { name: "Printer bridge", scopes: ["read", "attempts", "printer"] },
      cookie,
    });
    token = (await made.json<NewTokenResponse>()).token;
    await asBridge("/api/printer/bridge", { method: "PUT", json: { printerState: "idle", progress: null } });
    stubClaude({ status: 500 });
    await build("Desk light");
    const shelfAgain = await build("Shelf brackets");
    const second = await bridgePrints("Shelf-bracket-v2-print");
    expect(await settled()).toMatchObject({ status: "failed", run_outcome: "api_error" });
    const offered = await suggestions(second.attemptId);
    expect(offered.map((one) => one.itemId)).toEqual([shelfAgain]);
    expect(offered[0]?.reasons[0]?.kind).not.toBe("claude");
  });

  it("isn't asked without a key", async () => {
    const web = stubClaude({ pick: "Desk light" });
    await build("Desk light");
    const bare = { ...env, ANTHROPIC_API_KEY: undefined } as unknown as Env;
    // The filing asked once; without the key the same run asks nothing and records nothing.
    const { attemptId } = await bridgePrints("mystery-part");
    await settled();
    await env.DB.prepare("DELETE FROM print_match_runs").run();
    web.prompts.length = 0;
    await runPrintMatch(bare, attemptId);
    expect(web.prompts).toHaveLength(0);
    expect(await runs()).toHaveLength(0);
  });

  it("isn't asked about a print with no name, file or titled build: the question would offer nothing", async () => {
    const web = stubClaude({ pick: "Desk light" });
    await build("Desk light");
    const { attemptId } = await bridgePrints("named-for-now");
    await settled();
    await env.DB.prepare("DELETE FROM print_match_runs").run();
    await env.DB.prepare("UPDATE print_jobs SET name = NULL WHERE attempt_id = ?").bind(attemptId).run();
    web.prompts.length = 0;
    // Its build's title still names it, as the question would: Claude is asked about that.
    await runPrintMatch(env, attemptId);
    expect(web.prompts).toHaveLength(1);
    expect(web.prompts[0]).toContain("Name: named-for-now");
    await env.DB.prepare("DELETE FROM print_match_runs").run();
    await env.DB.prepare("UPDATE items SET title = NULL WHERE id = (SELECT item_id FROM attempts WHERE id = ?)")
      .bind(attemptId)
      .run();
    web.prompts.length = 0;
    await runPrintMatch(env, attemptId);
    expect(web.prompts).toHaveLength(0);
    expect(await runs()).toHaveLength(0);
  });

  it("isn't asked when the filing's switch is off (the Worker tests' default)", async () => {
    env.PRINT_MATCH_ON_FILE = "off";
    const web = stubClaude({ pick: "Desk light" });
    await build("Desk light");
    await bridgePrints("Shelf-bracket-v2-print");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(web.prompts).toHaveLength(0);
    expect(await runs()).toHaveLength(0);
  });

  it("is asked with more than a hundred builds and ideas open", async () => {
    const web = stubClaude({ pick: "Desk light", reason: "fits" });
    const now = Date.now();
    const user = await env.DB.prepare("SELECT id FROM users LIMIT 1").first<{ id: string }>();
    // 120 ideas, made straight in the database.
    await env.DB.batch(
      Array.from({ length: 120 }, (_, i) =>
        env.DB.prepare(
          "INSERT INTO items (id, title, stage, note, created_by, created_at, updated_at) VALUES (?, ?, 'idea', '', ?, ?, ?)",
        ).bind(uuid(), `Idea number ${i}`, user?.id, now - i * 60_000, now - i * 60_000),
      ),
    );
    const desk = await build("Desk light");
    const { attemptId } = await bridgePrints("Shelf-bracket-v2-print");
    const run = await settled();
    expect(run).toMatchObject({ status: "picked", item_id: desk });
    expect(JSON.parse(String(run?.candidate_ids))).toHaveLength(60);
    expect(web.prompts).toHaveLength(1);
    expect((await suggestions(attemptId))[0]?.itemId).toBe(desk);
  });

  it("shows the newest idea even when many builds are in progress (a name in another language has only its age)", async () => {
    const web = stubClaude({ pick: null });
    const now = Date.now();
    const user = await env.DB.prepare("SELECT id FROM users LIMIT 1").first<{ id: string }>();
    // 40 builds, started days ago, and an idea made hours ago that nothing in the print's name matches.
    await env.DB.batch([
      ...Array.from({ length: 40 }, (_, i) =>
        env.DB.prepare(
          "INSERT INTO items (id, title, stage, note, created_by, created_at, updated_at, started_at) VALUES (?, ?, 'building', '', ?, ?, ?, ?)",
        ).bind(
          uuid(),
          `Old build ${i}`,
          user?.id,
          now - 9 * 86_400_000,
          now - 5 * 86_400_000 - i * 60_000,
          now - 9 * 86_400_000,
        ),
      ),
      env.DB.prepare(
        "INSERT INTO items (id, title, stage, note, created_by, created_at, updated_at) VALUES (?, 'Gnome fireplace for tealights', 'idea', '', ?, ?, ?)",
      ).bind(uuid(), user?.id, now - 3 * 3_600_000, now - 3 * 3_600_000),
    ]);
    await bridgePrints("Wichtel_Kamin_Rohr");
    await settled();
    expect(web.prompts).toHaveLength(1);
    expect(web.prompts[0]).toContain("Gnome fireplace for tealights");
  });

  it("stops at the day's cap, and says so in the run", async () => {
    const web = stubClaude({ pick: "Desk light", reason: "fits" });
    await build("Desk light");
    const now = Date.now();
    const filler = await bridgePrints("cap-filler");
    await settled();
    // The rest of the day's runs, made up (each needs an attempt of its own).
    const statements = [];
    for (let i = 1; i < PRINT_MATCHES_PER_DAY; i++) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO attempts (id, item_id, printed_at, note, failure_tags, success_notes, settings, parts, created_by, created_at, updated_at)
           SELECT ?, item_id, ?, '', '[]', '[]', '{}', '[]', created_by, ?, ? FROM attempts WHERE id = ?`,
        ).bind(`cap-${i}`, now, now, now, filler.attemptId),
        env.DB.prepare(
          "INSERT INTO print_match_runs (attempt_id, status, created_at, ran_at) VALUES (?, 'picked', ?, ?)",
        ).bind(`cap-${i}`, now, now),
      );
    }
    await env.DB.batch(statements);
    const before = web.prompts.length;
    const { attemptId } = await bridgePrints("one-too-many");
    await vi.waitFor(
      async () => {
        const row = await env.DB.prepare("SELECT status, ran_at FROM print_match_runs WHERE attempt_id = ?")
          .bind(attemptId)
          .first();
        expect(row).toMatchObject({ status: "cap", ran_at: null });
      },
      { timeout: 5000 },
    );
    expect(web.prompts).toHaveLength(before);
  });
});
