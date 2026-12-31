import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Bridge } from "../../bridge/bridge.ts";
import type { Camera } from "../../bridge/camera.ts";
import type { Awake } from "../../bridge/keep-awake.ts";
import type { PrinterFiles } from "../../bridge/printer-files.ts";
import { connectToPrinter, type PrinterLink, PUSHALL } from "../../bridge/printer-link.ts";
import { Queue } from "../../bridge/queue.ts";
import { Store } from "../../bridge/store.ts";
import { slicerFile } from "../../e2e/fixtures/slicer-file.ts";
import { FakeApp } from "./fake-app.ts";
import { FakePrinter } from "./fake-printer.ts";
import {
  amsChanges,
  cancelledPrint,
  delta,
  failedPrint,
  fullPrint,
  fullReport,
  NAME,
  restartMidPrint,
} from "./fixtures.ts";

const JPEG = Uint8Array.from([
  0xff,
  0xd8,
  0xff,
  0xc0,
  0,
  17,
  8,
  0x03,
  0x84,
  0x05,
  0x00,
  3,
  1,
  0x22,
  0,
  2,
  0x11,
  1,
  3,
  0x11,
  1,
  ...new Array(2000).fill(7),
  0xff,
  0xd9,
]);

let dir: string;
let printer: FakePrinter;
let app: FakeApp;
let links: PrinterLink[] = [];
let bridges: Bridge[] = [];
let ftpCalls: string[];
let fileOnCard: boolean;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "bridge-"));
  printer = await new FakePrinter().start();
  app = new FakeApp();
  ftpCalls = [];
  fileOnCard = true;
});

afterEach(async () => {
  for (const link of links) await link.close();
  for (const bridge of bridges) await bridge.stop();
  links = [];
  bridges = [];
  await printer.stop();
  rmSync(dir, { recursive: true, force: true });
});

const files: PrinterFiles = {
  async find(names) {
    ftpCalls.push(`find ${names.join("|")}`);
    return fileOnCard ? { path: `/${names[0]}`, size: 1 } : null;
  },
  async download(path) {
    ftpCalls.push(`download ${path}`);
    return slicerFile();
  },
};
const camera: Camera = { grab: async () => JPEG };

/** A bridge listening to the fake printer, as `pnpm bridge` wires it. */
const logged: string[] = [];
function runBridge(options: { camera?: Camera | null; awake?: Awake; now?: () => number } = {}) {
  const bridge = new Bridge({
    api: app.api,
    store: new Store(join(dir, "state.json")),
    queue: new Queue(join(dir, "queue")),
    files,
    camera: options.camera === undefined ? camera : options.camera,
    printerId: printer.serial,
    backoffMs: 5,
    maxBackoffMs: 20,
    amsDelayMs: 10,
    statusEveryMs: 60_000,
    frameRetriesMs: [5, 5],
    awake: options.awake,
    ...(options.now ? { now: options.now } : {}),
    log: (line) => logged.push(line),
  });
  bridges.push(bridge);
  const link = connectToPrinter({
    url: printer.url,
    serial: printer.serial,
    accessCode: printer.accessCode,
    onReport: (payload) => bridge.onReport(payload),
    onConnection: (connected) => bridge.onConnection(connected),
    onPushallRefused: () => bridge.listenOnly(),
  });
  links.push(link);
  bridge.start();
  return Object.assign(bridge, { link });
}

async function until(check: () => boolean, what: string, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const settle = async (bridge: Bridge) => {
  await bridge.idle();
  await new Promise((resolve) => setTimeout(resolve, 80));
  await bridge.idle();
};

describe("read-only", () => {
  it("publishes exactly one thing in a whole print: the status request pushall", async () => {
    const bridge = runBridge();
    await until(() => printer.published.length > 0, "the status request");
    printer.onFullStatusRequested = () => void printer.replay([fullReport({ state: "IDLE" })]);
    await printer.replay(fullPrint);
    await settle(bridge);
    expect(printer.published).toEqual([{ topic: `device/${printer.serial}/request`, payload: PUSHALL }]);
    expect(JSON.parse(PUSHALL)).toEqual({ pushing: { sequence_id: "0", command: "pushall" } });
    expect(printer.subscribed).toEqual([`device/${printer.serial}/report`]);
    // And the card is only ever listed and read.
    expect(ftpCalls.every((call) => /^(find|download) /.test(call))).toBe(true);
  });

  it("asks again after the printer's link drops and comes back", async () => {
    runBridge();
    await until(() => printer.published.length === 1, "the first request");
    printer.dropClients();
    await until(() => printer.published.length === 2, "a request after reconnecting", 15_000);
    expect(new Set(printer.published.map((message) => message.payload))).toEqual(new Set([PUSHALL]));
  }, 20_000);
});

describe("a printer in cloud mode that refuses pushall", () => {
  it("answered with an error: never asks again, even after a reconnect, and still logs the print", async () => {
    printer.refusePushall = "error";
    const bridge = runBridge();
    await until(() => bridge.link.pushallRefused === "answered-error", "the refusal");
    printer.dropClients();
    await until(() => printer.subscribed.length === 2, "listening again", 15_000);
    await printer.replay(fullPrint);
    await until(() => [...app.items.values()][0]?.attempts[0]?.endedAt != null, "the print logged");
    expect(printer.published).toEqual([{ topic: `device/${printer.serial}/request`, payload: PUSHALL }]);
  }, 20_000);

  it("dropped the connection twice: connects once more and only listens, with no loop of asking and being dropped", async () => {
    printer.refusePushall = "drop";
    const bridge = runBridge();
    await until(() => bridge.link.pushallRefused === "dropped", "the refusal by dropped connections", 10_000);
    expect(printer.published).toHaveLength(2);
    await until(() => printer.subscribed.length === 3, "listening again", 10_000);
    await printer.replay(fullPrint);
    await until(() => [...app.items.values()][0]?.attempts[0]?.endedAt != null, "the print logged");
    // Well past another reconnect's 5 s: still the same connection, and pushall wasn't sent again.
    await new Promise((resolve) => setTimeout(resolve, 6_000));
    expect(printer.connections).toBe(3);
    expect(bridge.connected).toBe(true);
    expect(printer.published).toHaveLength(2);
  }, 40_000);

  it("pieces the whole state together from reports that each carry only part of it", async () => {
    printer.refusePushall = "error";
    const bridge = runBridge();
    await until(() => bridge.link.pushallRefused !== null, "the refusal");
    const { ams: _ams, ...withoutAms } = (fullReport({ state: "IDLE" }) as { print: Record<string, unknown> }).print;
    await printer.replay([delta(withoutAms)]);
    await settle(bridge);
    expect(bridge.state.complete).toBe(false);
    await printer.replay([delta({ ams: (fullReport({ state: "IDLE" }) as { print: { ams: unknown } }).print.ams })]);
    await until(() => bridge.state.complete, "the state pieced together");
  });

  it("counts what already came once it stops waiting for a whole report", async () => {
    const bridge = runBridge();
    await until(() => printer.published.length === 1, "the request");
    const { ams, ...withoutAms } = (fullReport({ state: "IDLE" }) as { print: Record<string, unknown> }).print;
    await printer.replay([delta(withoutAms), delta({ ams })]);
    await settle(bridge);
    expect(bridge.state.complete).toBe(false);
    bridge.listenOnly();
    expect(bridge.state.complete).toBe(true);
  });

  it("isn't taken for a refusal when the link restarts itself", async () => {
    const bridge = runBridge();
    await until(() => printer.published.length === 1, "the first request");
    bridge.link.restart();
    await until(() => printer.published.length === 2, "a request after the restart", 15_000);
    expect(bridge.link.pushallRefused).toBeNull();
  }, 20_000);
});

describe("a print, start to end", () => {
  it("starts a build with the file, follows it, and ends it with a photo and no outcome", async () => {
    const bridge = runBridge();
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint.slice(0, 5));
    await until(
      () => app.items.size === 1 && [...app.items.values()][0]?.attempts[0]?.file != null,
      "the file attached",
    );
    const item = [...app.items.values()][0] as NonNullable<ReturnType<typeof app.items.get>>;
    expect(item.title).toBe("Bracket v2");
    const attempt = item.attempts[0]!;
    expect(String(app.files.get(attempt.id)?.get("name"))).toBe(`${NAME}.gcode.3mf`);
    expect(JSON.parse(String(app.files.get(attempt.id)?.get("prefill")))).toMatchObject({
      estimatedMinutes: expect.any(Number),
    });

    // Progress goes to the app at most once a minute, with the layer and the minutes left.
    await until(() => bridge.state.print.mc_percent === 53, "the report at 53%");
    await bridge.sendStatus();
    expect(app.statuses.at(-1)).toMatchObject({
      printerState: "printing",
      progress: { attemptId: attempt.id, percent: 53, remainingMinutes: 42, layer: 128, totalLayers: 240 },
    });

    await printer.replay(fullPrint.slice(5));
    await until(() => attempt.endedAt !== null && app.photos.length === 1, "the end and the photo");
    expect(attempt.outcome).toBeNull();
    expect(attempt.suggestedFailureTag).toBeNull();
    expect(attempt.settings.actualMinutes).toBeGreaterThanOrEqual(1);
    const photo = app.photos[0]!;
    expect(photo.form.get("needsResize")).toBe("1");
    expect(photo.form.get("attemptId")).toBe(attempt.id);
    expect(photo.form.get("width")).toBe("1280");
    expect(app.statuses.at(-1)).toMatchObject({ progress: null });
  });

  it("sends the calls in order: build, attempt, file, then end, then photo", async () => {
    const bridge = runBridge();
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint);
    await until(() => app.photos.length === 1, "the photo");
    await settle(bridge);
    const order = app.calls
      .map((call) => call.call)
      .filter((call) => ["createItem", "createAttempt", "putFile", "updateAttempt", "putPhoto"].includes(call));
    expect(order).toEqual(["createItem", "createAttempt", "putFile", "updateAttempt", "putPhoto"]);
  });

  it("suggests spaghetti for a print the AI saw failing, without setting an outcome", async () => {
    runBridge();
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(failedPrint);
    await until(() => [...app.items.values()][0]?.attempts[0]?.endedAt != null, "the end");
    expect([...app.items.values()][0]?.attempts[0]).toMatchObject({ outcome: null, suggestedFailureTag: "spaghetti" });
  });

  it("goes on without the file or the photo when the card or camera has none", async () => {
    fileOnCard = false;
    runBridge({ camera: { grab: async () => null } });
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint);
    await until(() => [...app.items.values()][0]?.attempts[0]?.endedAt != null, "the end");
    expect(app.photos).toHaveLength(0);
    expect(app.files.size).toBe(0);
  });
});

describe("when the camera keeps failing", () => {
  it("logs why, and shows a problem after two prints without a photo", async () => {
    runBridge({ camera: { grab: async () => null } });
    await until(() => printer.published.length > 0, "the status request");
    for (const n of [1, 2]) {
      await printer.replay(fullPrint);
      await until(() => logged.filter((l) => /No camera photo/.test(l)).length >= n, `miss ${n}`);
    }
    await until(
      () =>
        (app.statuses as Array<{ problems?: Array<{ code: string }> }>).some((s) =>
          s.problems?.some((p) => p.code === "camera"),
        ),
      "the camera problem",
    );
  });
});

describe("choosing the attempt", () => {
  it("attaches to an attempt a person started by hand that is still printing and has no file", async () => {
    const build = app.addBuild("Bracket", [{ printedAt: Date.now() - 5 * 60_000 }]);
    const mine = build.attempts[0]!;
    runBridge();
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint.slice(0, 4));
    await until(() => mine.file != null, "the file on their attempt");
    expect(app.items.size).toBe(1);
    expect(build.attempts).toHaveLength(1);
  });

  it("tells the app what the printer said, and follows the print to the build the app put it in", async () => {
    const build = app.addBuild("Bracket", [
      {
        printedAt: Date.now() - 86_400_000,
        outcome: "failed",
        file: { id: "f", name: `${NAME}.gcode.3mf` } as never,
        settings: { layerHeight: 0.16 },
      },
    ]);
    const told: object[] = [];
    app.place = (print) => {
      if (print) told.push(print);
      return build.id;
    };
    const bridge = runBridge();
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint);
    await until(() => build.attempts[1]?.endedAt != null, "the end, on the build the app chose");
    await settle(bridge);
    expect(told[0]).toMatchObject({ name: NAME, gcodeFile: "Metadata/plate_1.gcode", plate: 1 });
    // The printer's own build went; the end and the photo went where the print is.
    expect(app.items.size).toBe(1);
    expect(build.attempts[1]?.settings.actualMinutes).toBeGreaterThanOrEqual(1);
    expect(app.photos.at(-1)?.itemId).toBe(build.id);
  });

  it("makes a new build when nothing fits", async () => {
    app.addBuild("Other", [
      {
        printedAt: Date.now() - 86_400_000,
        outcome: "success",
        file: { id: "f", name: "something-else.gcode.3mf" } as never,
      },
    ]);
    runBridge();
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint.slice(0, 4));
    await until(() => app.items.size === 2, "a second build");
  });
});

describe("restarts and an unreachable app", () => {
  it("queues while the app is down, then sends in order once it is back", async () => {
    app.down = true;
    const bridge = runBridge();
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint);
    await settle(bridge);
    expect(app.items.size).toBe(0);
    expect(new Queue(join(dir, "queue")).size).toBeGreaterThanOrEqual(3);
    app.down = false;
    await until(() => app.photos.length === 1, "everything sent");
    const attempt = [...app.items.values()][0]!.attempts[0]!;
    expect(attempt.endedAt).not.toBeNull();
    const order = app.calls
      .map((call) => call.call)
      .filter((call) => ["createItem", "putFile", "updateAttempt", "putPhoto"].includes(call));
    expect(order.slice(-4)).toEqual(["createItem", "putFile", "updateAttempt", "putPhoto"]);
    await until(() => new Queue(join(dir, "queue")).size === 0, "an empty queue");
  });

  it("sets a job aside when the app refuses it for good, and goes on with the next", async () => {
    app.refuse = { call: "putFile", status: 400 };
    const bridge = runBridge();
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint);
    await until(() => app.photos.length === 1, "the photo behind the refused job");
    await settle(bridge);
    expect([...app.items.values()][0]?.attempts[0]?.endedAt).not.toBeNull();
  });

  it("doesn't start the print again after a restart in the middle of it", async () => {
    const first = runBridge();
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint.slice(0, 4));
    await until(() => [...app.items.values()][0]?.attempts[0]?.file != null, "the file");
    await settle(first);
    await first.stop();
    for (const link of links) await link.close();
    links = [];

    const second = runBridge();
    await until(() => printer.published.length >= 2, "the second status request");
    await printer.replay(restartMidPrint);
    await until(() => [...app.items.values()][0]?.attempts[0]?.endedAt != null, "the end");
    await settle(second);
    expect(app.items.size).toBe(1);
    expect([...app.items.values()][0]?.attempts).toHaveLength(1);
    expect(app.calls.filter((call) => call.call === "createAttempt")).toHaveLength(1);
  });

  it("falls quiet about progress when the printer can't be reached", async () => {
    const bridge = runBridge();
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint.slice(0, 4));
    await settle(bridge);
    bridge.onConnection(false);
    expect(bridge.statusBody()).toEqual({ printerState: "offline", progress: null });
  });
});

describe("the AMS", () => {
  it("syncs the trays once the printer's full report arrives, and again when they change", async () => {
    const bridge = runBridge();
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(amsChanges.slice(0, 1));
    await until(() => app.spools.length === 2, "two Bambu spools made");
    await settle(bridge);
    expect(app.slots).toMatchObject({ A1: expect.any(String), A2: expect.any(String) });
    expect(app.statuses.at(-1)).toMatchObject({
      unknownTrays: [{ slot: "A3", material: "PLA", colorHex: "#c12e1f", brand: null }],
    });
    // A level is set from `remain` where it is known: A2's 40% is half.
    expect(app.spools.find((spool) => spool.trayUuid === "AAAA0000AAAA0000AAAA0000AAAA0002")).toMatchObject({
      remaining: "half",
    });

    await printer.replay(amsChanges.slice(1));
    await until(() => app.spools.length === 3, "the new Bambu spool in A4");
    await settle(bridge);
    expect(app.statuses.at(-1)).toMatchObject({ unknownTrays: [{ slot: "A3", material: "PETG" }] });
  });
});

describe("a cancelled print", () => {
  it("suggests 'other' as a failure tag, not a verdict", async () => {
    runBridge();
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(cancelledPrint);
    await until(() => [...app.items.values()][0]?.attempts[0]?.endedAt != null, "the end");
    expect([...app.items.values()][0]?.attempts[0]).toMatchObject({ outcome: null, suggestedFailureTag: "other" });
  });
});

describe("keeping the computer awake", () => {
  function awake() {
    const said: boolean[] = [];
    return { said, set: (on: boolean) => void ((said.at(-1) ?? false) !== on && said.push(on)) };
  }

  it("holds it while a print runs and until its end and frame have gone out, then lets go", async () => {
    const held = awake();
    const bridge = runBridge({ awake: held });
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint.slice(0, 5));
    await until(() => held.said.at(-1) === true, "the hold");
    await settle(bridge);
    expect(held.said).toEqual([true]);
    app.down = true;
    await printer.replay(fullPrint.slice(5));
    await until(() => logged.some((line) => /Took a camera frame/.test(line)), "the frame");
    await settle(bridge);
    // The app can't be reached: the end and the frame still wait.
    expect(held.said).toEqual([true]);
    app.down = false;
    await until(() => app.photos.length === 1 && held.said.at(-1) === false, "letting go");
  });

  it("lets go when the bridge stops", async () => {
    const held = awake();
    const bridge = runBridge({ awake: held });
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint.slice(0, 5));
    await until(() => held.said.at(-1) === true, "the hold");
    await bridge.stop();
    expect(held.said.at(-1)).toBe(false);
  });
});

describe("the printer's last word", () => {
  it("is on disk as it changes, so a restart tells the end by it", async () => {
    let time = Date.now();
    const bridge = new Bridge({
      api: app.api,
      store: new Store(join(dir, "state.json")),
      queue: new Queue(join(dir, "queue")),
      files,
      camera: null,
      printerId: printer.serial,
      now: () => time,
    });
    bridges.push(bridge);
    const onDisk = () => new Store(join(dir, "state.json")).data.current?.word;
    const say = (state: string, remaining: number) =>
      bridge.onReport(JSON.stringify(fullReport({ state, job: "1", name: "clip", remaining })));
    say("RUNNING", 600);
    time += 2 * 60_000;
    say("RUNNING", 598);
    expect(onDisk()).toMatchObject({ remainingMinutes: 598, paused: false });
    time += 1_000;
    say("PAUSE", 598);
    expect(onDisk()).toMatchObject({ paused: true });
  });
});

describe("a camera that isn't reached at once", () => {
  it("is asked again, and the frame still goes to the print", async () => {
    let asked = 0;
    runBridge({ camera: { grab: async () => (++asked < 3 ? null : JPEG) } });
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint);
    await until(() => app.photos.length === 1, "the photo");
    expect(asked).toBe(3);
  });

  it("gives no frame to the print when the printer hasn't been heard since before a sleep", async () => {
    let time = Date.now();
    let asked = 0;
    const grab = async () => {
      if (++asked === 1) {
        time += 20 * 60_000;
        return null;
      }
      return JPEG;
    };
    const from = logged.length;
    const bridge = runBridge({ camera: { grab }, now: () => time });
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint);
    await until(() => logged.slice(from).some((line) => /No camera photo/.test(line)), "giving up");
    await settle(bridge);
    expect(app.photos).toHaveLength(0);
  });

  it("isn't asked again once a newer print has begun", async () => {
    let asked = 0;
    let release = () => {};
    const bridge = runBridge({
      camera: {
        grab: () => {
          asked++;
          return new Promise((resolve) => {
            release = () => resolve(null);
          });
        },
      },
    });
    await until(() => printer.published.length > 0, "the status request");
    await printer.replay(fullPrint);
    await until(() => asked === 1, "the camera asked");
    await printer.replay([fullReport({ state: "PREPARE", job: "9002", name: "Lid", percent: 0 })]);
    await until(() => bridge.machine.current?.name === "Lid", "the next print");
    release();
    await settle(bridge);
    expect(asked).toBe(1);
    expect(app.photos).toHaveLength(0);
  });
});
