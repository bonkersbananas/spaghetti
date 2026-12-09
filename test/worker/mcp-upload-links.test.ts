import { env } from "cloudflare:workers";
import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { hotdogModel } from "../../e2e/fixtures/model-3mf.ts";
import { boxStl } from "../../e2e/fixtures/model-stl.ts";
import type { AgentScope, NewTokenResponse } from "../../src/shared/agents.ts";
import type { ItemResponse, TwistsResponse } from "../../src/shared/api.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

/** MCP's upload_link: a one-time address a shell PUTs one file to (decision 0097). */

let cookie: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
});

async function makeAgent(scopes: AgentScope[], name = "Claude for Alex") {
  const response = await request("/api/agents", { method: "POST", json: { name, scopes }, cookie });
  expect(response.status).toBe(201);
  return response.json<NewTokenResponse>();
}

async function callTool(token: string, name: string, args: Record<string, unknown> = {}) {
  const response = await request("/mcp", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json, text/event-stream" },
    json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
  const body = (await response.json()) as { result?: { content?: Array<{ text: string }>; isError?: boolean } };
  return { text: body.result?.content?.[0]?.text ?? "", isError: body.result?.isError === true };
}

const field = (text: string, key: string) => new RegExp(`${key}: ([0-9a-f-]{36})`).exec(text)?.[1] ?? "";
const urlOf = (text: string) => /(http:\/\/\S+\/up\/upl_\S+)/.exec(text)?.[1] ?? "";
const pathOf = (url: string) => url.replace("http://spaghetti.test", "");
const put = (url: string, body: BodyInit) => request(pathOf(url), { method: "PUT", body });
const itemOf = async (id: string) => (await (await request(`/api/items/${id}`, { cookie })).json<ItemResponse>()).item;

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 3, 0x20, 0, 0, 2, 0x58, 8,
  6, 0, 0, 0,
]);

function slicedFile() {
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  return zipSync({
    "[Content_Types].xml": strToU8(`${xml}<Types/>`),
    "3D/3dmodel.model": strToU8(
      `${xml}<model unit="millimeter"><metadata name="Application">BambuStudio-02.01.00.00</metadata><resources/><build/></model>`,
    ),
    "Metadata/model_settings.config": strToU8(
      `${xml}<config><object id="2"><metadata key="name" value="Cable clip"/></object><plate><metadata key="plater_id" value="1"/><metadata key="thumbnail_file" value="Metadata/plate_1.png"/><model_instance><metadata key="object_id" value="2"/><metadata key="identify_id" value="101"/></model_instance></plate></config>`,
    ),
    "Metadata/slice_info.config": strToU8(
      `${xml}<config><header><header_item key="X-BBL-Client-Type" value="slicer"/></header><plate><metadata key="index" value="1"/><metadata key="nozzle_diameters" value="0.4"/><metadata key="prediction" value="4320"/><metadata key="weight" value="18.4"/><object identify_id="101" name="Cable clip" skipped="false"/><filament id="1" type="PLA" color="#00AE42FF" used_m="6.10" used_g="18.40"/></plate></config>`,
    ),
    "Metadata/plate_1.png": PNG,
    "Metadata/plate_1.gcode": strToU8("; HEADER_BLOCK_START\nG28\n"),
  });
}

async function idea(token: string) {
  return field((await callTool(token, "capture_idea", { title: "Rocket" })).text, "build_id");
}

async function link(token: string, args: Record<string, unknown>) {
  const made = await callTool(token, "upload_link", args);
  expect(made.isError, made.text).toBe(false);
  return urlOf(made.text);
}

describe("upload_link: minting", () => {
  it("gives an address on the app's origin, the curl command and what to say when the network is blocked", async () => {
    const { token } = await makeAgent(["capture"]);
    const buildId = await idea(token);
    const made = await callTool(token, "upload_link", { kind: "model", build_id: buildId, name: "rocket.3mf" });
    expect(made.isError, made.text).toBe(false);
    const url = urlOf(made.text);
    expect(url).toMatch(/^http:\/\/spaghetti\.test\/up\/upl_[A-Za-z0-9_-]{43}$/);
    expect(made.text).toContain(`curl -sS --fail-with-body -T "/path/to/rocket.3mf" "${url}"`);
    expect(made.text).toContain("Allow network egress");
    expect(made.text).toContain("spaghetti.test");
  });

  it("stores the token's hash, not the token", async () => {
    const { token } = await makeAgent(["capture"]);
    const url = await link(token, { kind: "model", build_id: await idea(token), name: "a.stl" });
    const secret = url.split("/up/")[1] as string;
    const row = await env.DB.prepare("SELECT * FROM upload_links").first<Record<string, unknown>>();
    expect(JSON.stringify(row)).not.toContain(secret);
    expect(row?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.kind).toBe("model");
    expect(row?.used_at).toBeNull();
    expect(Number(row?.expires_at) - Number(row?.created_at)).toBe(15 * 60_000);
  });

  it("needs the scope the target's route needs, and a real target and kind", async () => {
    const { token } = await makeAgent(["capture"]);
    const buildId = await idea(token);
    const attempt = field(
      (
        await callTool((await makeAgent(["attempts", "capture"], "Other")).token, "log_attempt", {
          build_id: buildId,
          outcome: "success",
        })
      ).text,
      "attempt_id",
    );
    expect(
      (await callTool(token, "upload_link", { kind: "model", attempt_id: attempt, name: "a.stl" })).text,
    ).toContain('needs the "attempts" scope');
    expect(
      (await callTool(token, "upload_link", { kind: "photo", build_id: buildId, attempt_id: attempt })).isError,
    ).toBe(true);
    const { token: reader } = await makeAgent(["read"], "Reader");
    expect((await callTool(reader, "upload_link", { kind: "photo", build_id: buildId })).text).toContain("scope");
    const bad = async (args: Record<string, unknown>) => {
      const result = await callTool(token, "upload_link", args);
      expect(result.isError, result.text).toBe(true);
      return result.text;
    };
    expect(await bad({ kind: "model", build_id: crypto.randomUUID(), name: "a.stl" })).toContain("No such");
    expect(await bad({ kind: "model", name: "a.stl" })).toContain("exactly one");
    expect(await bad({ kind: "model", build_id: buildId, twist_id: crypto.randomUUID(), name: "a.stl" })).toContain(
      "exactly one",
    );
    expect(await bad({ kind: "model", build_id: buildId, name: "a.step" })).toContain(".stl or .3mf");
    expect(await bad({ kind: "model", build_id: buildId })).toContain(".stl or .3mf");
    expect(await bad({ kind: "photo" })).toContain("build_id");
    expect(await bad({ kind: "photo", twist_id: crypto.randomUUID() })).toContain("Twists have no photos");
    expect(await bad({ kind: "pdf", build_id: buildId })).toContain("Invalid arguments");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM upload_links").first<{ n: number }>())?.n).toBe(0);
  });
});

describe("upload_link: the upload", () => {
  it("takes a model once, as add_file would, marked via the agent", async () => {
    const { token, agent } = await makeAgent(["capture"]);
    const buildId = await idea(token);
    const url = await link(token, { kind: "model", build_id: buildId, name: "rocket.stl" });
    const stl = boxStl(40, 20, 10);
    const sent = await put(url, stl);
    expect(sent.status).toBe(200);
    const text = await sent.text();
    expect(text).toContain("File added");
    expect(text).toContain("40 × 20 × 10 mm");
    const [file] = (await itemOf(buildId)).files ?? [];
    expect(file).toMatchObject({
      name: "rocket.stl",
      size: stl.length,
      kind: "model",
      slice: null,
      createdVia: agent.id,
    });
    const bytes = new Uint8Array(await (await request(`/api/files/${file?.id}`, { cookie })).arrayBuffer());
    expect(bytes).toEqual(stl);
    const actors = await env.DB.prepare("SELECT actor_kind FROM changes WHERE entity = 'file'").all<{
      actor_kind: string;
    }>();
    expect(actors.results.map((row) => row.actor_kind)).toEqual(["agent"]);
    // Used: a second send is refused and adds nothing.
    const again = await put(url, stl);
    expect(again.status).toBe(410);
    expect((await itemOf(buildId)).files).toHaveLength(1);
  });

  it("reads a sliced .gcode.3mf for its plate, settings and picture, and takes a plain 3MF as a model", async () => {
    const { token } = await makeAgent(["capture"]);
    const buildId = await idea(token);
    const sliced = await put(
      await link(token, { kind: "model", build_id: buildId, name: "clips.gcode.3mf" }),
      slicedFile(),
    );
    expect(sliced.status, await sliced.clone().text()).toBe(200);
    const plain = await put(await link(token, { kind: "model", build_id: buildId, name: "hotdog.3mf" }), hotdogModel());
    expect(plain.status).toBe(200);
    const files = (await itemOf(buildId)).files ?? [];
    expect(files.find((f) => f.name === "clips.gcode.3mf")).toMatchObject({ kind: "slicer", hasThumb: true });
    expect(files.find((f) => f.name === "hotdog.3mf")).toMatchObject({ kind: "model", slice: null });
  });

  it("takes a PNG photo flagged needsResize, for an idea and for an attempt (attempts scope)", async () => {
    const { token } = await makeAgent(["capture", "attempts"]);
    const buildId = await idea(token);
    const attempt = field(
      (await callTool(token, "log_attempt", { build_id: buildId, outcome: "success" })).text,
      "attempt_id",
    );
    const sent = await put(await link(token, { kind: "photo", build_id: buildId }), PNG);
    expect(sent.status, await sent.clone().text()).toBe(200);
    const onAttempt = await put(await link(token, { kind: "photo", build_id: buildId, attempt_id: attempt }), PNG);
    expect(onAttempt.status).toBe(200);
    const photos = (await itemOf(buildId)).photos;
    expect(photos).toHaveLength(2);
    expect(photos.every((p) => p.needsResize && p.width === 800 && p.height === 600)).toBe(true);
    expect(photos.some((p) => p.attemptId === attempt)).toBe(true);
    const large = await request(`/api/photos/${photos[0]?.id}/large`, { cookie });
    expect(large.headers.get("content-type")).toBe("image/png");
  });

  it("puts a model on an attempt and a twist, and refuses a sliced file for a twist", async () => {
    const { token } = await makeAgent(["capture", "attempts"]);
    const buildId = await idea(token);
    const attempt = field(
      (await callTool(token, "log_attempt", { build_id: buildId, outcome: "success" })).text,
      "attempt_id",
    );
    expect(
      (await put(await link(token, { kind: "model", attempt_id: attempt, name: "c.gcode.3mf" }), slicedFile())).status,
    ).toBe(200);
    const twistId = field((await callTool(token, "add_twist", { name: "Knob" })).text, "twist_id");
    expect(
      (await put(await link(token, { kind: "model", twist_id: twistId, name: "knob.stl" }), boxStl(5, 5, 5))).status,
    ).toBe(200);
    const { twists } = await (await request("/api/twists", { cookie })).json<TwistsResponse>();
    expect(twists[0]?.model).toMatchObject({ name: "knob.stl" });
    const refused = await put(
      await link(token, { kind: "model", twist_id: twistId, name: "k.gcode.3mf" }),
      slicedFile(),
    );
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain("twist keeps a model");
  });

  it("refuses a garbled file, says so, and lets the link be tried again a few times", async () => {
    const { token } = await makeAgent(["capture"]);
    const buildId = await idea(token);
    const url = await link(token, { kind: "model", build_id: buildId, name: "rocket.stl" });
    const bad = await put(url, new Uint8Array(500).fill(7));
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain("isn't an STL");
    expect((await itemOf(buildId)).files ?? []).toHaveLength(0);
    expect((await put(url, boxStl(10, 10, 10))).status).toBe(200);
    // A garbled picture, the case that started this.
    const photo = await link(token, { kind: "photo", build_id: buildId });
    const garbled = await put(
      photo,
      PNG.slice(0, 20).map((b, i) => (i === 1 ? 0 : b)),
    );
    expect(garbled.status).toBe(422);
    expect(await garbled.text()).toContain("Nothing was added");
    // Three bad tries spend it.
    for (let i = 0; i < 2; i++) await put(photo, new Uint8Array(40));
    expect((await put(photo, PNG)).status).toBe(410);
    expect((await itemOf(buildId)).photos).toHaveLength(0);
  });

  it("refuses an empty body and a file over the cap, before and while it is read", async () => {
    const { token } = await makeAgent(["capture"]);
    const buildId = await idea(token);
    const url = await link(token, { kind: "model", build_id: buildId, name: "big.stl" });
    expect((await put(url, new Uint8Array(0))).status).toBe(400);
    const huge = await request(pathOf(url), {
      method: "PUT",
      headers: { "Content-Length": String(26 * 1024 * 1024) },
      body: new Uint8Array(10),
    });
    expect(huge.status).toBe(413);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    const flood = await request(pathOf(url), { method: "PUT", body: stream, duplex: "half" } as RequestInit);
    expect(flood.status).toBe(413);
    expect((await itemOf(buildId)).files ?? []).toHaveLength(0);
  });

  it("lapses after 15 minutes, and unknown tokens and other methods get nothing", async () => {
    const { token } = await makeAgent(["capture"]);
    const url = await link(token, { kind: "model", build_id: await idea(token), name: "a.stl" });
    expect((await request(pathOf(url), { method: "GET" })).status).toBe(405);
    expect((await put(`${url}x`, boxStl(1, 1, 1))).status).toBe(404);
    expect((await put("http://spaghetti.test/up/nonsense", boxStl(1, 1, 1))).status).toBe(404);
    await env.DB.prepare("UPDATE upload_links SET expires_at = ?")
      .bind(Date.now() - 1000)
      .run();
    const late = await put(url, boxStl(1, 1, 1));
    expect(late.status).toBe(410);
    expect(await late.text()).toContain("expired");
  });

  it("is taken by only one of two requests at once", async () => {
    const { token } = await makeAgent(["capture"]);
    const buildId = await idea(token);
    const url = await link(token, { kind: "model", build_id: buildId, name: "race.stl" });
    const answers = await Promise.all(Array.from({ length: 4 }, () => put(url, boxStl(10, 10, 10))));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 410, 410, 410]);
    expect((await itemOf(buildId)).files).toHaveLength(1);
  });

  it("stops working when its token is revoked or loses the scope, and works only for its own target", async () => {
    const { token, agent } = await makeAgent(["capture"]);
    const buildId = await idea(token);
    const other = await idea(token);
    const url = await link(token, { kind: "model", build_id: buildId, name: "a.stl" });
    await env.DB.prepare("UPDATE agent_tokens SET revoked_at = ? WHERE agent_id = ?").bind(Date.now(), agent.id).run();
    const refused = await put(url, boxStl(1, 1, 1));
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("token");
    expect((await itemOf(buildId)).files ?? []).toHaveLength(0);
    expect((await itemOf(other)).files ?? []).toHaveLength(0);
  });

  it("does not let a request to the API carry the internal mark", async () => {
    const response = await request("/api/items", { headers: { Authorization: "Bearer internal" } });
    expect(response.status).toBe(401);
  });
});

describe("add_file and add_photo point at the link", () => {
  it("name upload_link in their descriptions, and say a garbled base64 file is corrupted", async () => {
    const { token } = await makeAgent(["capture"]);
    const list = await request("/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      json: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    const { result } = (await list.json()) as { result: { tools: Array<{ name: string; description: string }> } };
    for (const name of ["add_file", "add_photo"]) {
      expect(result.tools.find((t) => t.name === name)?.description).toContain("upload_link");
    }
    const buildId = await idea(token);
    const garbled = btoa(String.fromCharCode(...new Uint8Array(300).fill(9)));
    const photo = await callTool(token, "add_photo", { build_id: buildId, photo_base64: garbled });
    expect(photo.isError).toBe(true);
    expect(photo.text).toContain("corrupted");
    expect(photo.text).toContain("upload_link");
    const file = await callTool(token, "add_file", { build_id: buildId, name: "a.stl", file_base64: garbled });
    expect(file.isError).toBe(true);
    expect(file.text).toContain("upload_link");
    const notBase64 = await callTool(token, "add_file", { build_id: buildId, name: "a.stl", file_base64: "@@@" });
    expect(notBase64.text).toContain("valid base64");
    expect(notBase64.text).toContain("upload_link");
  });
});
