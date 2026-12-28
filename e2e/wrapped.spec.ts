import { expect, type Page, test } from "@playwright/test";
import { inventedDocument } from "../src/shared/wrapped/invented.ts";
import { signIn } from "./helpers";

/**
 * 2026 Wrapped, the phone's story (src/client/wrapped). The browser is handed the invented document: the story of a
 * year is one row in the database, which no test server has. Nothing here waits for a drawing: a tap is answered
 * whatever is still moving, so the tests go by which slide is on show.
 */

test.use({ timezoneId: "Europe/Stockholm" });

const story = inventedDocument(() => null);

/** A day it is on, whenever the tests run. */
const DAY = "2026-12-30T12:00:00Z";
/** Its last half minute, and the first moment without it (midnight after January 6, Stockholm). */
const LAST = "2027-01-06T22:59:30Z";
const OVER = "2027-01-06T23:00:00Z";

async function tell(page: Page, now = DAY) {
  await page.clock.setFixedTime(new Date(now));
  await page.route("**/api/wrapped/2026", (route) => route.fulfill({ json: story }));
}

/** The story with a film of a thousand bytes, which comes as the test lets it: `come(430)` is 43% of it. */
async function tellWithVideo(page: Page, { shares = true } = {}) {
  await tell(page);
  await page.route("**/api/wrapped/2026", (route) => route.fulfill({ json: { ...story, video: 1000 } }));
  await page.addInitScript((canShare) => {
    const film = { asked: 0, shared: [] as string[], answer: "" as "" | "AbortError" | "NotAllowedError" };
    let coming: ReadableStreamDefaultController<Uint8Array>;
    const real = window.fetch;
    window.fetch = (input, init) => {
      if (!String(input).endsWith("/api/wrapped/2026/video")) return real(input, init);
      film.asked++;
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start: (controller) => {
              coming = controller;
            },
          }),
        ),
      );
    };
    const share = ({ files = [] }: ShareData) => {
      const refused = film.answer;
      if (refused) return Promise.reject(new DOMException("", refused));
      film.shared.push(...files.map(({ name, type, size }) => `${name} ${type} ${size}`));
      return Promise.resolve();
    };
    Object.defineProperties(navigator, {
      canShare: { configurable: true, value: canShare ? () => true : undefined },
      share: { configurable: true, value: canShare ? share : undefined },
    });
    Object.assign(window, {
      film: Object.assign(film, {
        come: (bytes: number) => coming.enqueue(new Uint8Array(bytes)),
        end: () => coming.close(),
        lose: () => coming.error(new TypeError("Load failed")),
        answers: (answer: typeof film.answer) => {
          film.answer = answer;
        },
      }),
    });
  }, shares);
  type Film = {
    asked: number;
    shared: string[];
    answers: (answer: "" | "AbortError" | "NotAllowedError") => void;
    come: (bytes: number) => void;
    end: () => void;
    lose: () => void;
  };
  const film = <Result>(what: (film: Film) => Result) =>
    page.evaluate(`(${what.toString()})(window.film)`) as Promise<Result>;
  return film;
}

const theStory = (page: Page) => page.getByRole("dialog", { name: "2026 Wrapped" });
const card = (page: Page) => page.getByRole("button", { name: "2026 Wrapped" });
/** The slide on show says its place: "3 of 14: 418 hours of printing". */
const slide = (page: Page, number: number) =>
  theStory(page).getByRole("region", { name: new RegExp(`^${number} of 14: `) });

const tap = async (page: Page, side: "left" | "right") => {
  const size = page.viewportSize() ?? { width: 390, height: 844 };
  await page.touchscreen.tap(size.width * (side === "left" ? 0.12 : 0.7), size.height * 0.5);
};

test.describe("on a phone @phone", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(!isMobile, "the story is for phones");
  });

  test("opens from Ideas, goes on, back, pauses and closes", async ({ page }) => {
    await tell(page);
    await signIn(page);
    await page.goto("/ideas");
    await card(page).tap();
    await expect(slide(page, 1)).toBeVisible();

    await tap(page, "right");
    await expect(slide(page, 2)).toBeVisible();
    await tap(page, "right");
    await expect(slide(page, 3)).toBeVisible();
    await tap(page, "left");
    await expect(slide(page, 2)).toBeVisible();

    // Paused, it stays: the slide would have gone on by itself long before.
    await page.getByRole("button", { name: "Pause", exact: true }).tap();
    const bar = theStory(page).locator(".wr-lines-row i");
    const filled = await bar.getAttribute("style");
    await page.waitForTimeout(500);
    expect(await bar.getAttribute("style")).toBe(filled);
    await page.getByRole("button", { name: "Play", exact: true }).tap();
    await expect.poll(() => bar.getAttribute("style")).not.toBe(filled);

    await page.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(theStory(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/ideas$/);
    await expect(card(page)).toBeFocused();
    // Closing it went back: the next step back leaves the page.
    await page.goBack();
    await expect(page).not.toHaveURL(/\/ideas$/);
  });

  test("stays open as the phone is turned on its side", async ({ page }) => {
    await tell(page);
    await signIn(page);
    await page.goto("/ideas");
    await card(page).tap();
    await expect(slide(page, 1)).toBeVisible();
    await tap(page, "right");
    await expect(slide(page, 2)).toBeVisible();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(slide(page, 2)).toBeVisible();
    await tap(page, "right");
    await expect(slide(page, 3)).toBeVisible();
  });

  test("comes back on the Journal once the phone is upright again", async ({ page }) => {
    await tell(page);
    await signIn(page);
    await page.goto("/journal");
    await card(page).tap();
    await expect(slide(page, 1)).toBeVisible();
    await tap(page, "right");
    await expect(slide(page, 2)).toBeVisible();
    // On its side the phone is as wide as a laptop: the Now block leaves, and the story with it.
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(theStory(page)).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(slide(page, 2)).toBeVisible();
  });

  test("sizes its lines again when its font comes late", async ({ page }) => {
    await tell(page);
    await signIn(page);
    let arrive = () => {};
    const late = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    await page.route(/anybody-black/, async (route) => {
      await late;
      await route.continue();
    });
    await page.goto("/wrapped");
    const word = theStory(page).locator(".wr-fit", { hasText: "Wrapped" });
    await expect(slide(page, 1)).toBeVisible();
    const width = () => word.evaluate((line: HTMLElement) => Math.round(line.offsetWidth));
    expect(await width()).toBeLessThan(380);
    const fallback = await word.evaluate((line: HTMLElement) => line.style.fontSize);
    arrive();
    await expect.poll(() => word.evaluate((line: HTMLElement) => line.style.fontSize)).not.toBe(fallback);
    expect(await width()).toBeLessThan(380);
  });

  test("tells itself in finished pictures with reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await tell(page);
    await signIn(page);
    await page.goto("/wrapped");
    const wide = (words: string) =>
      theStory(page)
        .locator(".wr-fit", { hasText: words })
        .evaluate((line: HTMLElement) => Math.round(line.offsetWidth));
    /** As wide as it is meant to be, give or take how an engine rounds; the font may only just have come. */
    const fits = (words: string, width: number) =>
      expect.poll(async () => Math.abs((await wide(words)) - width), { message: words }).toBeLessThan(4);
    await expect(slide(page, 1)).toBeVisible();
    await fits("Wrapped", 368);
    await tap(page, "right");
    await expect(slide(page, 2)).toBeVisible();
    await tap(page, "right");
    await expect(slide(page, 3)).toBeVisible();
    await fits("hours of printing", 356);
    // What counts as it is drawn has counted.
    await expect(slide(page, 3).getByText(story.hours.headline)).toBeVisible();
  });

  test("sets a long name smaller, so that it stays under its picture", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await tell(page);
    // Three lines at full size, and a word wider than the page.
    const long = ["Roller spool holder with ball bearings and guide rails", "Hörlursställningsförlängningen"];
    const top = story.top.map((print, i) => ({ ...print, title: long[i] ?? print.title }));
    await page.route("**/api/wrapped/2026", (route) => route.fulfill({ json: { ...story, top } }));
    await signIn(page);
    await page.goto("/wrapped");
    for (let number = 1; number < 5; number++) {
      await expect(slide(page, number)).toBeVisible();
      await page.keyboard.press("ArrowRight");
    }
    await expect(slide(page, 5)).toBeVisible();
    const over = () =>
      slide(page, 5)
        .locator(".wr-name")
        .evaluateAll((names: HTMLElement[]) =>
          names
            .filter((name) => {
              const words = name.firstElementChild as HTMLElement | null;
              return !words || words.offsetHeight > name.clientHeight || words.offsetWidth > name.clientWidth;
            })
            .map((name) => name.textContent),
        );
    await expect.poll(over).toEqual([]);
  });

  test("offers nothing it can't open", async ({ page }) => {
    await tell(page);
    await signIn(page);
    await page.goto("/ideas");
    await expect(card(page)).toBeVisible();
    await page.route("**/api/wrapped/2026", (route) => route.abort());
    const lost = page.waitForEvent("requestfailed", (request) => request.url().includes("/api/wrapped/2026"));
    await page.reload();
    await lost;
    await expect(card(page)).toHaveCount(0);
  });

  test("the last slide offers the story again, and a keyboard can tell it", async ({ page }) => {
    await tell(page);
    await signIn(page);
    await page.goto("/wrapped");
    for (let number = 1; number < 14; number++) {
      await expect(slide(page, number)).toBeVisible();
      await page.keyboard.press("ArrowRight");
    }
    await expect(slide(page, 14)).toBeVisible();
    // Its controls come once the poster is drawn; a keyboard finds them sooner.
    await page.getByRole("button", { name: "Again" }).press("Enter");
    await expect(slide(page, 1)).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    await expect(slide(page, 1)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/journal$/);
  });

  test("the last slide has the film to save and share, for as long as its controls are there", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const film = await tellWithVideo(page);
    await signIn(page);
    await page.goto("/wrapped");
    for (let number = 1; number < 14; number++) {
      await expect(slide(page, number)).toBeVisible();
      await expect(theStory(page).getByRole("button", { name: "Save or share the video" })).toHaveCount(0);
      await page.keyboard.press("ArrowRight");
    }
    const controls = theStory(page).locator(".wr-controls");
    // Left alone, it goes with the rest, for a screenshot of the poster; a tap brings them back.
    await expect(theStory(page).getByRole("button", { name: "Save or share the video" })).toBeVisible();
    await expect(controls).toHaveCSS("opacity", "0");
    await tap(page, "right");
    await expect(controls).toHaveCSS("opacity", "1");
    // Nothing of it is fetched until it is asked for.
    expect(await film((it) => it.asked)).toBe(0);
    await theStory(page).getByRole("button", { name: "Save or share the video" }).tap();
    await expect(theStory(page).getByRole("button", { name: "Getting the video, 0%" })).toBeVisible();
    await film((it) => it.come(430));
    await expect(theStory(page).getByRole("button", { name: "Getting the video, 43%" })).toBeVisible();
    await film((it) => it.come(570));
    await film((it) => it.end());
    const share = theStory(page).getByRole("button", { name: "Share the video" });
    await expect(share).toBeVisible();
    // It waits for its tap, longer than the controls stay by themselves.
    await page.waitForTimeout(4600);
    await expect(controls).toHaveCSS("opacity", "1");
    // Put away without choosing, it is still there; turned down by the phone, it says so.
    await film((it) => it.answers("AbortError"));
    await share.tap();
    await expect(share).toBeVisible();
    await film((it) => it.answers("NotAllowedError"));
    await share.tap();
    const again = theStory(page).getByRole("button", { name: "It wasn’t shared. Try again" });
    await expect(again).toBeVisible();
    await film((it) => it.answers(""));
    await again.tap();
    await expect.poll(() => film((it) => it.shared)).toEqual(["2026 Wrapped.mp4 video/mp4 1000"]);
    expect(await film((it) => it.asked)).toBe(1);
    await expect(controls).toHaveCSS("opacity", "0");
  });

  test("the Year page has the film too, says when it didn't come, and tries again", async ({ page }) => {
    const film = await tellWithVideo(page);
    await signIn(page);
    await page.goto("/year");
    await page.getByRole("button", { name: "Save or share the video" }).tap();
    await film((it) => it.come(100));
    await expect(page.getByRole("button", { name: "Getting the video, 10%" })).toBeVisible();
    await film((it) => it.lose());
    await page.getByRole("button", { name: "It didn’t come. Try again" }).tap();
    await expect(page.getByRole("button", { name: "Getting the video, 0%" })).toBeVisible();
    await film((it) => it.come(1000));
    await film((it) => it.end());
    // What was begun here is at the end of the story as well.
    await expect(page.getByRole("button", { name: "Share the video" })).toBeVisible();
    await card(page).tap();
    await page.getByRole("button", { name: "Back", exact: true }).waitFor({ state: "attached" });
    for (let number = 1; number < 14; number++) {
      await expect(slide(page, number)).toBeVisible();
      await page.keyboard.press("ArrowRight");
    }
    await expect(theStory(page).getByRole("button", { name: "Share the video" })).toBeVisible();
    expect(await film((it) => it.asked)).toBe(2);
  });

  test("a phone that can't share a film downloads it, and with no film there is no button", async ({ page }) => {
    await tellWithVideo(page, { shares: false });
    await signIn(page);
    await page.goto("/year");
    const link = page.getByRole("link", { name: "Download the video" });
    await expect(link).toHaveAttribute("href", "/api/wrapped/2026/video");
    await expect(link).toHaveAttribute("download", "2026 Wrapped.mp4");
    await tell(page);
    await page.goto("/year");
    await expect(card(page)).toBeVisible();
    // The card is drawn before the story is there; once it opens, the page knows whether there is a film.
    await card(page).tap();
    await expect(slide(page, 1)).toBeVisible();
    await expect(page.getByText(/the video$/)).toHaveCount(0);
  });

  test("comes back to the slide it was on after the phone threw the page away", async ({ page }) => {
    await tell(page);
    await signIn(page);
    await page.goto("/ideas");
    await card(page).tap();
    await expect(slide(page, 1)).toBeVisible();
    for (const number of [2, 3, 4]) {
      await tap(page, "right");
      await expect(slide(page, number)).toBeVisible();
    }
    await page.reload();
    await expect(slide(page, 4)).toBeVisible();
    // The phone's back button closes it, onto the page it lay over.
    await page.goBack();
    await expect(theStory(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/ideas$/);
  });

  test("put away, it is gone from the Journal and Ideas and still on the Year page", async ({ page }) => {
    await tell(page);
    await signIn(page);
    await page.goto("/journal");
    await expect(card(page)).toBeVisible();
    await page.getByRole("button", { name: "Put away" }).tap();
    await expect(card(page)).toHaveCount(0);
    await page.goto("/ideas");
    await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
    await page.goto("/year");
    await expect(card(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Put away" })).toHaveCount(0);
    // By now the Ideas page has had every chance to show it.
    await page.goto("/ideas");
    await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  });

  test("put away, it stays away as the phone is turned on its side and back", async ({ page }) => {
    await tell(page);
    await signIn(page);
    await page.goto("/ideas");
    await expect(card(page)).toBeVisible();
    await page.getByRole("button", { name: "Put away" }).tap();
    await expect(card(page)).toHaveCount(0);
    await page.setViewportSize({ width: 844, height: 390 });
    // Two frames each way: the page has followed its width by then.
    const drawn = () =>
      page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await drawn();
    await page.setViewportSize({ width: 390, height: 844 });
    await drawn();
    await expect(card(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("sg-wrapped"))).toBe("away");
  });

  test("is there until midnight after January 6, and gone after it", async ({ page }) => {
    await tell(page, LAST);
    await signIn(page);
    await page.goto("/ideas");
    await expect(card(page)).toBeVisible();
    await page.goto("/wrapped");
    await expect(slide(page, 1)).toBeVisible();

    await page.clock.setFixedTime(new Date(OVER));
    let asked = false;
    page.on("request", (request) => {
      asked ||= request.url().includes("/api/wrapped");
    });
    await page.goto("/wrapped");
    await expect(page).toHaveURL(/\/journal$/);
    await expect(page.getByRole("heading", { level: 1, name: "Journal" })).toBeVisible();
    await page.goto("/ideas");
    await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    expect(asked).toBe(false);
  });

  test("has no way in and no page while there is no story", async ({ page }) => {
    await page.clock.setFixedTime(new Date(DAY));
    await signIn(page);
    const answer = page.waitForResponse((response) => response.url().includes("/api/wrapped/2026"));
    await page.goto("/ideas");
    expect((await answer).status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    await page.goto("/wrapped");
    await expect(page).toHaveURL(/\/journal$/);
  });
});

test("a laptop doesn't know about it", async ({ page, isMobile }) => {
  test.skip(isMobile, "the laptop's half");
  await tell(page);
  await signIn(page);
  await page.goto("/wrapped");
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test("a laptop's Year page has the film to download, once there is one", async ({ page, isMobile }) => {
  test.skip(isMobile, "the laptop's half");
  await tell(page);
  await signIn(page);
  const known = page.waitForResponse("**/api/wrapped/2026");
  await page.goto("/year");
  await known;
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Download", exact: true })).toHaveCount(0);

  await page.route("**/api/wrapped/2026", (route) => route.fulfill({ json: { ...story, video: 25_400_000 } }));
  await page.route("**/api/wrapped/2026/video", (route) =>
    route.fulfill({ body: Buffer.alloc(1000), contentType: "video/mp4" }),
  );
  await page.reload();
  await expect(page.getByText("Two minutes, 25 MB")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("2026 Wrapped.mp4");
  // The story itself stays on phones.
  await expect(card(page)).toHaveCount(0);
});
