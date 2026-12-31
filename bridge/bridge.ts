/**
 * The bridge: printer reports in, Spaghetti's API out. Reports are folded into the printer's state; the job machine
 * says when a print starts and ends; those moments (and AMS changes) are queued on disk and sent in order, retried
 * with backoff while the app can't be reached. Progress and "I'm here" are sent once a minute and never queued: a
 * late one is worth nothing.
 */
import type { UpdateBridgeRequest } from "../src/shared/api.ts";
import type { BridgePrinterState, BridgeProblem } from "../src/shared/bridge.ts";
import type { LastWord } from "../src/shared/print-end.ts";
import { remainingFrom, traysOf } from "./ams.ts";
import { type Api, HttpError } from "./api.ts";
import type { Camera } from "./camera.ts";
import { type EndResult, type Job, type JobEvent, JobMachine, progressOf } from "./job-machine.ts";
import { amsJob, endJob, type JobContext, type JobPayload, photoJob, startJob, traysJob } from "./jobs.ts";
import type { Awake } from "./keep-awake.ts";
import type { PrinterFiles } from "./printer-files.ts";
import { emptyState, foldReport, type PrinterState, parseReport } from "./printer-state.ts";
import type { Queue, QueuedJob } from "./queue.ts";
import type { Store } from "./store.ts";

export interface BridgeDeps {
  api: Api;
  store: Store;
  queue: Queue;
  files: PrinterFiles;
  /** Null: no camera frames. */
  camera: Camera | null;
  /** Identifies the printer in the ids the bridge makes (its serial number). */
  printerId: string;
  /** Said to the app with every heartbeat, so the Printer page can show the version and the system. */
  version?: string;
  platform?: string;
  /** What is wrong right now, said with every heartbeat; empty when all is well. */
  problems?: () => BridgeProblem[];
  log?: (message: string) => void;
  now?: () => number;
  /** Holds the computer awake while a print is running and being sent; null: it isn't asked. */
  awake?: Awake | null;
  /** Waits before the camera is asked again when it gave no frame. */
  frameRetriesMs?: number[];
  /** How often progress and "still here" go to the app. */
  statusEveryMs?: number;
  /** Wait before the AMS is synced, so a flurry of changes is one sync. */
  amsDelayMs?: number;
  /** First wait after a failed send; it doubles up to `maxBackoffMs`. */
  backoffMs?: number;
  maxBackoffMs?: number;
}

const STATE_NAMES: Record<string, BridgePrinterState> = {
  RUNNING: "printing",
  PREPARE: "printing",
  PAUSE: "paused",
  FINISH: "finished",
  FAILED: "failed",
  IDLE: "idle",
};

/** The failure tag the printer suggests, never a verdict: spaghetti seen, or the print didn't finish. */
export function suggestTag(result: EndResult, spaghetti: boolean): string | null {
  if (spaghetti) return "spaghetti";
  return result === "finished" ? null : "other";
}

/** A printer silent this long is off or gone, and no reason to keep the computer awake. */
const PRINTER_GONE_MS = 30 * 60_000;
/** A printer heard from this lately is known to be doing what it last said. */
const HEARD_NOW_MS = 60_000;
/** How long after a print ended the computer is held for what is still to be sent. */
const SEND_WITHIN_MS = 30 * 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class Bridge {
  state: PrinterState = emptyState();
  machine: JobMachine;
  connected = false;
  /** Whether the printer refused `pushall`, so the bridge only listens. */
  listening = false;
  private deps: Required<Omit<BridgeDeps, "camera" | "log" | "version" | "platform" | "problems" | "awake">> &
    Pick<BridgeDeps, "camera" | "log" | "version" | "platform" | "problems" | "awake">;
  private heardPrinterAt = Number.NEGATIVE_INFINITY;
  private endSeenAt = Number.NEGATIVE_INFINITY;
  /** Prints that ended and whose end or camera frame isn't queued yet. */
  private wrapping = 0;
  /** The printer's last word as it is on disk. */
  private savedWord: LastWord | undefined;
  /** Ends each wait for the camera, when the bridge stops. */
  private waits = new Set<() => void>();
  private chain: Promise<void> = Promise.resolve();
  private draining = false;
  private stopped = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private amsTimer: ReturnType<typeof setTimeout> | undefined;
  private lastStatusFailed = false;

  constructor(deps: BridgeDeps) {
    this.deps = {
      now: Date.now,
      statusEveryMs: 60_000,
      amsDelayMs: 3_000,
      backoffMs: 2_000,
      frameRetriesMs: [15_000, 60_000, 5 * 60_000],
      maxBackoffMs: 5 * 60_000,
      ...deps,
    };
    this.machine = new JobMachine(deps.store.data.current);
  }

  private log(message: string) {
    this.deps.log?.(message);
  }

  private get context(): JobContext {
    return { api: this.deps.api, store: this.deps.store, printerId: this.deps.printerId, log: (m) => this.log(m) };
  }

  /** Starts the once-a-minute status and works through whatever the last run left in the queue. */
  start() {
    this.timer = setInterval(() => {
      this.holdAwake();
      void this.sendStatus();
    }, this.deps.statusEveryMs);
    void this.sendStatus();
    this.kick();
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    clearTimeout(this.amsTimer);
    for (const end of this.waits) end();
    this.deps.awake?.set(false);
    await this.chain;
  }

  /** Resolves when the work started so far (files fetched, jobs queued) is done. For tests. */
  idle(): Promise<void> {
    return this.chain;
  }

  /** The link calls this with every message from the printer. */
  onReport(payload: Uint8Array | string) {
    const report = parseReport(payload);
    if (report) this.heardPrinterAt = this.deps.now();
    const next = foldReport(this.state, report, { listening: this.listening });
    if (next === this.state) return this.holdAwake();
    this.state = next;
    const events = this.machine.feed(this.state, this.deps.now());
    this.deps.store.data.current = this.machine.current;
    // The last word tells an end by after a restart too: on disk within a minute, a pause or its end at once.
    const word = this.machine.current?.word;
    const saved = this.savedWord;
    const stale = !!word && (!saved || word.paused !== saved.paused || word.heardAt - saved.heardAt >= 60_000);
    if (events.length || stale) {
      this.deps.store.save();
      this.savedWord = word;
    }
    // From the moment an end is heard, not once it is queued: the computer isn't let go in between.
    for (const event of events) {
      if (event.type !== "ended") continue;
      this.endSeenAt = this.deps.now();
      this.wrapping++;
    }
    for (const event of events) this.later(() => this.handle(event));
    this.holdAwake();
    this.scheduleAms();
  }

  /** Awake while a print runs, and then until its end, camera frame and whatever else is queued have gone out. */
  private holdAwake() {
    const { awake, queue } = this.deps;
    if (!awake || this.stopped) return;
    const now = this.deps.now();
    const job = this.machine.current;
    const printing = !!job && !job.ended && now - this.heardPrinterAt < PRINTER_GONE_MS;
    const sending = now - this.endSeenAt < SEND_WITHIN_MS && (this.wrapping > 0 || queue.size > 0);
    awake.set(printing || sending);
  }

  /**
   * The printer refused `pushall` (the link stops asking), or never answered it with its whole state: the state is
   * pieced together from the reports it pushes by itself instead.
   */
  listenOnly() {
    if (this.listening) return;
    this.listening = true;
    // What has come so far may already be whole: an empty status report re-reads it.
    this.onReport(JSON.stringify({ print: { command: "push_status" } }));
  }

  onConnection(connected: boolean) {
    this.connected = connected;
    if (connected) this.log("Connected to the printer.");
    else {
      this.log("Lost the printer; it will be tried again.");
      // A fresh full report is needed after a reconnect; deltas alone would leave gaps.
      this.state = { ...this.state, complete: false };
    }
  }

  /** Work that must happen in order (fetching a file, queueing a job) runs one after another. */
  private later(work: () => Promise<void>) {
    this.chain = this.chain.then(work).catch((error) => this.log(`Something went wrong: ${message(error)}`));
  }

  private async handle(event: JobEvent) {
    switch (event.type) {
      case "started":
        return this.onStarted(event.job);
      case "ended":
        return this.onEnded(event.job, event.result, event.endedAt, event.spaghetti);
      case "trays":
        this.deps.queue.add({ type: "trays", job: event.job } as unknown as QueuedJob);
        this.kick();
        return;
      case "lost":
        this.log(
          `The printer moved on from "${event.job.name}" before its end was seen; it is left for a person to finish.`,
        );
    }
  }

  private async onStarted(job: Job) {
    this.log(`A print started: "${job.name}".`);
    let bytes: Uint8Array | undefined;
    let fileName: string | null = null;
    if (job.name) {
      try {
        const found = await this.deps.files.find([`${job.name}.gcode.3mf`, `${job.name}.3mf`]);
        if (found) {
          bytes = await this.deps.files.download(found.path);
          fileName = found.path.split("/").pop() ?? null;
        } else
          this.log(
            "The print's file wasn't on the printer's USB drive or SD card (is \"Store Sent Files on External Storage\" on?); going on without it.",
          );
      } catch (error) {
        this.log(`Couldn't fetch the print's file (${message(error)}); going on without it.`);
      }
    }
    const payload: JobPayload = { type: "start", job, fileName };
    this.deps.queue.add(payload as unknown as QueuedJob, bytes);
    this.kick();
  }

  private async onEnded(job: Job, result: EndResult, endedAt: number, spaghetti: boolean) {
    this.log(`The print ended (${result}): "${job.name}".`);
    const payload: JobPayload = { type: "end", job, endedAt, suggestedTag: suggestTag(result, spaghetti) };
    this.deps.queue.add(payload as unknown as QueuedJob);
    this.kick();
    void this.sendStatus();
    if (!this.deps.camera) return this.wrapped();
    // Not waited for: a next print's start never queues behind the camera.
    void this.takeFrame(job, this.deps.camera)
      .catch((error) => this.log(`Something went wrong: ${message(error)}`))
      .finally(() => this.wrapped());
  }

  private wrapped() {
    this.wrapping--;
    this.holdAwake();
  }

  /**
   * The bed as the print left it. A camera that gives nothing is asked again a few times: a computer that just woke
   * may not reach it at once. Not once a newer print began, when the bed holds that one.
   */
  private async takeFrame(job: Job, camera: Camera) {
    const stillOnTheBed = () => {
      const current = this.machine.current;
      return !this.stopped && current?.key === job.key && current.startedAt === job.startedAt && current.ended;
    };
    for (let tries = 0; ; tries++) {
      const frame = await camera.grab().catch((error) => {
        this.log(`The camera failed: ${message(error)}`);
        return null;
      });
      if (this.stopped) return;
      // The first frame is taken as the end is heard of. A later one only while the bed is still this print's, which
      // takes having heard the printer just now: after a sleep a newer print can be on it, not yet heard of.
      const heard = this.state.complete && this.deps.now() - this.heardPrinterAt < HEARD_NOW_MS;
      if (frame && (tries === 0 || (stillOnTheBed() && heard))) {
        const recovered = this.cameraMisses >= 2;
        this.cameraMisses = 0;
        if (recovered) void this.sendStatus();
        this.log(`Took a camera frame (${Math.round(frame.length / 1024)} kB) for "${job.name}".`);
        const photo: JobPayload = { type: "photo", job, takenAt: this.deps.now() };
        this.deps.queue.add(photo as unknown as QueuedJob, frame);
        this.kick();
        return;
      }
      const wait = this.deps.frameRetriesMs[tries];
      if (wait === undefined || !stillOnTheBed()) break;
      await this.wait(wait);
      if (this.stopped) return;
      // A newer print: this one's photo was missed, and counts.
      if (!stillOnTheBed()) break;
    }
    this.cameraMisses += 1;
    this.log(`No camera photo for "${job.name}" (${this.cameraMisses} in a row; the lines above say why).`);
    if (this.cameraMisses >= 2) void this.sendStatus();
  }

  /** A wait that stopping the bridge cuts short. */
  private wait(ms: number) {
    return new Promise<void>((resolve) => {
      const end = () => {
        clearTimeout(timer);
        this.waits.delete(end);
        resolve();
      };
      const timer = setTimeout(end, ms);
      this.waits.add(end);
    });
  }

  /** How many prints in a row ended without a camera frame; two make a problem the Printer page shows. */
  private cameraMisses = 0;

  private allProblems(): BridgeProblem[] {
    const problems = this.deps.problems?.() ?? [];
    if (this.cameraMisses < 2) return problems;
    return [
      ...problems,
      {
        code: "camera",
        message: `The last ${this.cameraMisses} prints ended without a camera photo. Is LAN Only Liveview on, and is ffmpeg installed (brew install ffmpeg)? The reason is in the bridge's log.`,
      },
    ];
  }

  private scheduleAms() {
    if (!this.state.complete) return;
    // The level is only four buckets in the app, so a tray's 1% steps aren't changes.
    const trays = traysOf(this.state.print).map((tray) => ({
      ...tray,
      remain: tray.remain === null ? null : remainingFrom(tray.remain),
    }));
    const hash = JSON.stringify(trays);
    if (hash === this.deps.store.data.amsHash) return;
    clearTimeout(this.amsTimer);
    this.amsTimer = setTimeout(() => {
      if (this.stopped) return;
      this.deps.store.data.amsHash = hash;
      this.deps.store.save();
      const live = traysOf(this.state.print);
      this.deps.queue.add({ type: "ams", trays: live } as unknown as QueuedJob, undefined, "ams");
      this.kick();
    }, this.deps.amsDelayMs);
  }

  /** Tells the app the bridge is alive and how the print is going. */
  async sendStatus(): Promise<void> {
    const body = this.statusBody();
    try {
      await this.deps.api.tell(body);
      if (this.lastStatusFailed) this.log("Reached the app again.");
      this.lastStatusFailed = false;
    } catch (error) {
      if (!this.lastStatusFailed) this.log(`Can't reach the app (${message(error)}); events are kept and sent later.`);
      this.lastStatusFailed = true;
    }
  }

  statusBody(): UpdateBridgeRequest {
    return {
      ...this.printerStatus(),
      ...(this.deps.version ? { version: this.deps.version } : {}),
      ...(this.deps.platform ? { platform: this.deps.platform } : {}),
      ...(this.deps.problems || this.cameraMisses >= 2 ? { problems: this.allProblems() } : {}),
    };
  }

  private printerStatus(): UpdateBridgeRequest {
    const print = this.state.print;
    if (!this.connected || !this.state.complete) return { printerState: "offline", progress: null };
    const printerState = STATE_NAMES[print.gcode_state ?? ""] ?? "idle";
    const current = this.machine.current;
    const ref = current ? this.deps.store.attemptFor(current.key) : undefined;
    const progress = progressOf(print);
    if (this.machine.isPrinting(this.state) && ref && !ref.todo && progress) {
      return { printerState, progress: { attemptId: ref.attemptId, ...progress } };
    }
    return { printerState, progress: null };
  }

  private kick() {
    if (this.draining || this.stopped) return;
    this.draining = true;
    void this.drain().finally(() => {
      this.draining = false;
    });
  }

  /** Sends queued jobs in order. A job the app can't take now is retried with backoff; one it refuses for good is set aside. */
  private async drain() {
    let wait = this.deps.backoffMs;
    for (;;) {
      if (this.stopped) return;
      const entry = this.deps.queue.next();
      if (!entry) return;
      try {
        await this.run(entry.job, this.deps.queue.bytes(entry));
        this.deps.queue.done(entry);
        wait = this.deps.backoffMs;
        this.holdAwake();
      } catch (error) {
        if (error instanceof HttpError && !error.retryable) {
          this.log(`The app refused ${entry.job.type} for good (${error.message}); set aside in failed/.`);
          this.deps.queue.fail(entry);
          continue;
        }
        this.log(`Couldn't send ${entry.job.type} (${message(error)}); trying again in ${Math.round(wait / 1000)} s.`);
        await sleep(wait);
        wait = Math.min(this.deps.maxBackoffMs, wait * 2);
      }
    }
  }

  private async run(job: QueuedJob, bytes: Uint8Array | undefined) {
    const payload = job as unknown as JobPayload;
    switch (payload.type) {
      case "start":
        return startJob(this.context, payload, bytes);
      case "trays":
        return traysJob(this.context, payload);
      case "end":
        return endJob(this.context, payload);
      case "photo":
        return photoJob(this.context, payload, bytes);
      case "ams":
        return amsJob(this.context, payload);
    }
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
