import { describe, expect, it } from "vitest";
import { rangeOf } from "../../../src/worker/wrapped/range.ts";

describe("the part of a file a Range asks for", () => {
  it("is from one byte to another, to the end, or the last of it", () => {
    expect(rangeOf("bytes=0-1", 1000)).toEqual({ offset: 0, length: 2 });
    expect(rangeOf("bytes=10-", 1000)).toEqual({ offset: 10, length: 990 });
    expect(rangeOf("bytes=990-5000", 1000)).toEqual({ offset: 990, length: 10 });
    expect(rangeOf("bytes=-5", 1000)).toEqual({ offset: 995, length: 5 });
    expect(rangeOf("bytes=-5000", 1000)).toEqual({ offset: 0, length: 1000 });
  });

  it("is all of it without one, and for one that makes no sense or asks for several", () => {
    for (const header of [undefined, "", "bytes=-", "items=0-1", "bytes=5-2", "bytes=0-1,4-5", "bytes=a-b"])
      expect(rangeOf(header, 1000), String(header)).toBe(null);
  });

  it("is none past the end", () => {
    expect(rangeOf("bytes=1000-", 1000)).toBe("none");
    expect(rangeOf("bytes=-0", 1000)).toBe("none");
  });
});
