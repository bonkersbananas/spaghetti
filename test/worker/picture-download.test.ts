import { afterEach, describe, expect, it, vi } from "vitest";
import { fromPublicUrl, fromUrl } from "../../src/worker/mcp/image.ts";

const CDN = "https://cdn.thingiverse.com/assets/94/17/e7/8c/70/_20210707_154032.JPG";

/** The CDN as Thingiverse runs it: 403 to a request with no User-Agent; DNS over HTTPS answers public. */
function stubCdn() {
  const seen: Headers[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "cloudflare-dns.com") {
      const type = url.searchParams.get("type");
      return Response.json({ Status: 0, Answer: type === "A" ? [{ type: 1, data: "93.184.216.34" }] : [] });
    }
    const headers = new Headers(init?.headers);
    seen.push(headers);
    return headers.get("user-agent")
      ? new Response(new Uint8Array([0xff, 0xd8, 0xff]))
      : new Response("", { status: 403 });
  });
  return seen;
}

afterEach(() => vi.restoreAllMocks());

describe("picture downloads", () => {
  it("send a User-Agent and an image Accept (Thingiverse's CDN refuses a request without one)", async () => {
    const seen = stubCdn();
    expect((await fromUrl(CDN, "manual")).length).toBe(3);
    expect((await fromPublicUrl(CDN)).length).toBe(3);
    expect(seen).toHaveLength(2);
    for (const headers of seen) {
      expect(headers.get("user-agent")).toBe("SpaghettiLinkPreview/1.0");
      expect(headers.get("accept")).toContain("image/");
    }
  });
});
