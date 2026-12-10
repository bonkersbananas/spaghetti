import { tagKey } from "@shared/idea-tags";
import { api } from "./api";

/**
 * Sends the tag changes made on this device to an idea whose create was answered late (its first send carried
 * `from`): each added tag a PUT and each removed one a DELETE, both idempotent. Answers with the idea's tags as the
 * last answer had them, or nothing when there was nothing to send.
 */
export async function sendTagEdits(itemId: string, from: readonly string[], to: readonly string[]) {
  const had = new Set(from.map(tagKey));
  const has = new Set(to.map(tagKey));
  const edits: Array<[string, boolean]> = [
    ...to.filter((tag) => !had.has(tagKey(tag))).map((tag): [string, boolean] => [tag, true]),
    ...from.filter((tag) => !has.has(tagKey(tag))).map((tag): [string, boolean] => [tag, false]),
  ];
  let tags: string[] | undefined;
  for (const [tag, on] of edits) {
    ({ tags } = await api<{ tags: string[] }>(`/items/${itemId}/tags/${encodeURIComponent(tag)}`, {
      method: on ? "PUT" : "DELETE",
    }));
  }
  return tags;
}
