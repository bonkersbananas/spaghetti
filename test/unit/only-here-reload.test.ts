import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** lib/stale-build.ts and lib/service-worker.ts: no reload while something waits in the page's memory alone. */
let onlyHere = false;
vi.mock("../../src/client/lib/whats-new.ts", () => ({ fetchSentence: async () => undefined }));
const offers: (() => void)[] = [];
vi.mock("@/components/ui/Toast", () => ({
  show: (run: (toast: (words: string, options: { action: { onClick: () => void } }) => void) => void) =>
    run((_words, { action }) => void offers.push(action.onClick)),
}));

const lib = "../../src/client/lib";
const reload = vi.fn();
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let waiting: { state: string; postMessage: ReturnType<typeof vi.fn> };
let stale: { reloadIntoNewBuild(): Promise<boolean> };
let worker: { registerServiceWorker(): void };

beforeEach(async () => {
  vi.resetModules();
  stale = await import(`${lib}/stale-build.ts`);
  worker = await import(`${lib}/service-worker.ts`);
  await import(`${lib}/whats-new.ts`);
  vi.useFakeTimers();
  onlyHere = true;
  offers.length = 0;
  reload.mockClear();
  waiting = { state: "installed", postMessage: vi.fn() };
  const registration = Object.assign(new EventTarget(), { waiting });
  const serviceWorker = Object.assign(new EventTarget(), { controller: {}, register: async () => registration });
  vi.stubEnv("PROD", true);
  vi.stubGlobal("navigator", { serviceWorker });
  vi.stubGlobal("location", { reload });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => undefined });
  const entry = { getAttribute: () => "/assets/index-old.js" };
  vi.stubGlobal("document", Object.assign(new EventTarget(), { querySelector: () => entry }));
  // The outbox's answer.
  document.addEventListener("sg-reload", (event) => onlyHere && event.preventDefault());
  vi.stubGlobal("fetch", async () => new Response('<script type="module" src="/assets/index-new.js">'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("takes a new build only once everything is kept or sent", async () => {
  void stale.reloadIntoNewBuild();
  await wait(60_000);
  expect(reload).not.toHaveBeenCalled();
  onlyHere = false;
  await wait(1000);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("offers the new version only then, also when something came after the offer", async () => {
  worker.registerServiceWorker();
  await wait(60_000);
  expect(offers).toHaveLength(0);
  onlyHere = false;
  await wait(1000);
  expect(offers).toHaveLength(1);

  onlyHere = true;
  offers[0]?.();
  await wait(60_000);
  expect(waiting.postMessage).not.toHaveBeenCalled();
  onlyHere = false;
  await wait(1000);
  offers[1]?.();
  expect(waiting.postMessage).toHaveBeenCalledWith("SKIP_WAITING");
});

it("leaves the offer to a newer version that came meanwhile", async () => {
  worker.registerServiceWorker();
  await wait(1000);
  waiting.state = "redundant";
  onlyHere = false;
  await wait(1000);
  expect(offers).toHaveLength(0);
});
