import { describe, expect, it } from "vitest";
import { lonePhrase } from "../../src/client/components/builds/settings.ts";
import { ApiError } from "../../src/client/lib/api.ts";
import { MAYBE_TEXT, MAYBE_TITLE, noticeFor } from "../../src/client/lib/notice-words.ts";

/** lib/notice-words.ts: "Couldn't …" only where the server truly refused; a lost answer says it may have gone through. */
describe("noticeFor", () => {
  it("keeps Couldn't when the server refused", () => {
    expect(noticeFor(new ApiError(409, "conflict", "Nope"), "Couldn't move that", "It's back where it was.")).toEqual([
      "Couldn't move that",
      "It's back where it was.",
    ]);
  });

  it("says it may have gone through when no answer came", () => {
    expect(noticeFor(new TypeError("Failed to fetch"), "Couldn't move that", "It's back where it was.")).toEqual([
      MAYBE_TITLE,
      MAYBE_TEXT,
    ]);
  });

  it("does the same for a server error, which may have done part of it", () => {
    expect(noticeFor(new ApiError(503, "unavailable", "Busy"), "Couldn't save that")[0]).toBe(MAYBE_TITLE);
  });

  it("can word the lost case itself", () => {
    expect(noticeFor(new TypeError("x"), "Couldn't send that", "Back in the box.", "Back in the box too.")).toEqual([
      MAYBE_TITLE,
      "Back in the box too.",
    ]);
  });
});

describe("lonePhrase", () => {
  it("says a bare tag word as a phrase and leaves other settings alone", () => {
    expect(lonePhrase("brim")).toBe("Added a brim");
    expect(lonePhrase("supports")).toBe("Added supports");
    expect(lonePhrase("250 °C")).toBe("250 °C");
  });
});
