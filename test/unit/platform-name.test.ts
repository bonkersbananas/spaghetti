import { describe, expect, it } from "vitest";
import { platformName } from "../../src/shared/bridge.ts";

describe("the bridge's system, in people's words", () => {
  it("names a Mac, Linux and Windows", () => {
    expect(platformName("darwin-arm64")).toBe("Mac");
    expect(platformName("darwin-x64")).toBe("Mac");
    expect(platformName("linux-arm64")).toBe("Linux");
    expect(platformName("win32-x64")).toBe("Windows");
  });

  it("says one it doesn't know as it is", () => {
    expect(platformName("freebsd-x64")).toBe("freebsd-x64");
  });
});
