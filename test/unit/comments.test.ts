import { describe, expect, it } from "vitest";
import {
  type Comment,
  commentPushText,
  conflictKind,
  editBase,
  GROUP_GAP_MS,
  groupThread,
  isUnread,
  PUSH_BATCH_MS,
  rebasedOn,
  splitTrailingLink,
  threadUrl,
  unreadLine,
} from "../../src/shared/comments.ts";

const MIN = 60_000;
let n = 0;
const c = (authorId: string, at: number, extra: Partial<Comment> = {}): Comment => ({
  id: `c${++n}`,
  itemId: "item",
  authorId,
  via: null,
  body: "hi",
  createdAt: at,
  editedAt: null,
  ...extra,
});

describe("groupThread", () => {
  it("keeps one person's consecutive messages together and splits on the other person", () => {
    const entries = groupThread([c("a", 0), c("a", MIN), c("b", 2 * MIN), c("a", 3 * MIN)], {
      me: "a",
      dividerAt: 10 * MIN,
    });
    expect(entries.map((e) => (e.kind === "group" ? `${e.authorId}${e.comments.length}` : "new"))).toEqual([
      "a2",
      "b1",
      "a1",
    ]);
  });

  it("splits a group after a long pause, and by agent", () => {
    const entries = groupThread(
      [c("a", 0), c("a", GROUP_GAP_MS), c("a", GROUP_GAP_MS * 2 + 1), c("a", GROUP_GAP_MS * 2 + 2, { via: "agent" })],
      { me: "a", dividerAt: null },
    );
    expect(entries.map((e) => (e.kind === "group" ? e.comments.length : 0))).toEqual([2, 1, 1]);
  });

  it("puts a 'new' divider before the first unread comment of the other person, starting a group", () => {
    const entries = groupThread([c("b", 0), c("b", MIN), c("b", 2 * MIN), c("a", 3 * MIN)], {
      me: "a",
      dividerAt: MIN,
    });
    expect(entries.map((e) => e.kind)).toEqual(["group", "new", "group", "group"]);
    const [first, , after] = entries;
    expect(first?.kind === "group" && first.comments).toHaveLength(2);
    expect(after?.kind === "group" && after.comments).toHaveLength(1);
  });

  it("has no divider when everything is read, or when only you wrote", () => {
    expect(groupThread([c("b", 0)], { me: "a", dividerAt: 5 }).some((e) => e.kind === "new")).toBe(false);
    expect(groupThread([c("a", 9)], { me: "a", dividerAt: null }).some((e) => e.kind === "new")).toBe(false);
    expect(groupThread([c("b", 9)], { me: "a", dividerAt: null }).some((e) => e.kind === "new")).toBe(true);
    expect(groupThread([], { me: "a", dividerAt: null })).toEqual([]);
  });
});

describe("isUnread", () => {
  it("is the other person's comments after the read time", () => {
    expect(isUnread({ authorId: "b", createdAt: 10 }, "a", 10)).toBe(false);
    expect(isUnread({ authorId: "b", createdAt: 11 }, "a", 10)).toBe(true);
    expect(isUnread({ authorId: "a", createdAt: 11 }, "a", 10)).toBe(false);
    expect(isUnread({ authorId: "b", createdAt: 1 }, "a", null)).toBe(true);
  });
});

describe("commentPushText", () => {
  it("names who and where, with the comment", () => {
    expect(commentPushText("Marie", "Tugboat", ["Started it tonight,\n the first layer looked great."])).toEqual({
      title: "Marie on Tugboat",
      body: "Started it tonight, the first layer looked great.",
    });
  });

  it("batches a burst into the count and the latest", () => {
    expect(commentPushText("Marie", "Tugboat", ["One", "Two", "Latest one"])).toEqual({
      title: "Marie on Tugboat",
      body: "3 new comments. Latest one",
    });
  });

  it("clips long comments and copes with no title", () => {
    const { title, body } = commentPushText("Marie", "  ", ["x".repeat(300)]);
    expect(title).toBe("Marie on an idea");
    expect(body.length).toBeLessThanOrEqual(110);
    expect(body.endsWith("…")).toBe(true);
  });

  it("waits a short while to batch, and opens the right page", () => {
    expect(PUSH_BATCH_MS).toBeLessThanOrEqual(30_000);
    expect(threadUrl("abc", "idea")).toBe("/ideas/abc?thread=1");
    expect(threadUrl("abc", "building")).toBe("/builds/abc?thread=1");
  });
});

describe("splitTrailingLink", () => {
  it("takes a link that ends the message, or is all of it, and leaves one mid-sentence", () => {
    expect(splitTrailingLink("These fit https://example.com/a/b")).toEqual({
      text: "These fit",
      url: "https://example.com/a/b",
    });
    expect(splitTrailingLink("https://example.com/a  ")).toEqual({ text: "", url: "https://example.com/a" });
    expect(splitTrailingLink("See https://example.com/a for the grid").url).toBeNull();
    expect(splitTrailingLink("no link here")).toEqual({ text: "no link here", url: null });
    // The last link is the one that becomes a card, the earlier one stays in the text.
    expect(splitTrailingLink("a https://x.com/1 and https://x.com/2")).toEqual({
      text: "a https://x.com/1 and",
      url: "https://x.com/2",
    });
  });
});

describe("unreadLine", () => {
  const thread = {
    itemId: "i",
    count: 1,
    latestAt: 1,
    latestId: "c",
    latestAuthorId: "m",
    latestBody: "Started it tonight",
    title: "Tugboat",
    stage: "building",
  };
  const name = () => "Marie";
  it("quotes the latest comment and counts them all", () => {
    expect(unreadLine([thread], name)).toMatchObject({
      lead: "Marie on Tugboat",
      who: "Marie",
      what: "Tugboat",
      quote: "Started it tonight",
      total: 1,
    });
    expect(
      unreadLine(
        [
          { ...thread, count: 2 },
          { ...thread, itemId: "j" },
        ],
        name,
      ),
    ).toMatchObject({ lead: "Marie on Tugboat", total: 3 });
  });
  it("names an untitled thread by its stage, and says nothing when all is read or the copy is old", () => {
    expect(unreadLine([{ ...thread, title: null, stage: "idea" }], name)?.lead).toBe("Marie on an idea");
    expect(unreadLine([], name)).toBeNull();
    expect(unreadLine([{ itemId: "i", count: 1, latestAt: 1 }], name)).toBeNull();
  });
});

describe("editBase", () => {
  const server = { editedAt: 500, createdAt: 100 };
  it("is the copy's edit time, else its sending time", () => {
    expect(editBase({ waiting: undefined, sending: false, unsent: false, comment: server })).toBe(500);
    expect(
      editBase({ waiting: undefined, sending: false, unsent: false, comment: { editedAt: null, createdAt: 100 } }),
    ).toBe(100);
  });
  it("is unknown for a comment still on its way, whose times are this device's", () => {
    expect(editBase({ waiting: undefined, sending: false, unsent: true, comment: server })).toBe(0);
  });
  it("keeps the base of words still waiting, so a second edit is over the same server copy", () => {
    expect(
      editBase({ waiting: { base: 100 }, sending: false, unsent: false, comment: { editedAt: 900, createdAt: 100 } }),
    ).toBe(100);
  });
  it("keeps the base while the first edit is on its way (it may fail), and is rebased on the answer if it lands", () => {
    expect(editBase({ waiting: { base: 100 }, sending: true, unsent: false, comment: server })).toBe(100);
    expect(rebasedOn({ editedAt: 700, createdAt: 100 })).toBe(700);
    expect(rebasedOn({ editedAt: null, createdAt: 100 })).toBe(100);
  });
});

describe("conflictKind", () => {
  it("is saved when the comment already says the waiting words", () => {
    expect(conflictKind({ serverBody: "b2", waiting: { body: "b2", sent: ["b1", "b2"] } })).toBe("saved");
  });
  it("is own when the comment says what this device sent last (that send landed, its answer was lost)", () => {
    expect(conflictKind({ serverBody: "b1", waiting: { body: "b2", sent: ["b1"] } })).toBe("own");
    // The retry of the new words has recorded itself too: the earlier send is still known.
    expect(conflictKind({ serverBody: "b1", waiting: { body: "b2", sent: ["b1", "b2"] } })).toBe("own");
  });
  it("is other when the words are someone else's, also with nothing sent from here", () => {
    expect(conflictKind({ serverBody: "c", waiting: { body: "b2", sent: ["b1"] } })).toBe("other");
    expect(conflictKind({ serverBody: "c", waiting: { body: "b2" } })).toBe("other");
  });
});
