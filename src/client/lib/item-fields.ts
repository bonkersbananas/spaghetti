import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { wasAnswered } from "./api";
import { type ItemView, saveItemChanges } from "./items";
import { pendingKey, sendPending } from "./pending-key";
import { useSpellYou } from "./spell-you";
import { unsent } from "./unsent";
import { useAutosave, useFollowServer } from "./use-autosave";

/** A field's server copy after a send with no answer: matches nothing typed, so the next save sends the field. */
const UNKNOWN_WORDS = "\u0000unknown";

/**
 * The title and note of an idea or build, as fields that autosave. They follow the
 * server's copy (the other person's edit, a note added from the capture sheet) until
 * the person types in one, and a save sends only the field that was changed here:
 * the one beside it may have been edited by the other person meanwhile, and
 * sending its old text back would undo that.
 */
export function useItemFields(item: Pick<ItemView, "id" | "title" | "note" | "forWhom">) {
  const queryClient = useQueryClient();
  const spellYou = useSpellYou();
  const name = `item:${item.id}`;
  // Words left unsent by an earlier visit (the page died before the save went through) come back into the fields.
  const [left] = useState(() => unsent<{ title: string; note: string; forWhom: string }>(name));
  const [title, setTitle] = useState(left?.title ?? item.title ?? "");
  const [note, setNote] = useState(left?.note ?? item.note);
  const [forWhom, setForWhom] = useState(left?.forWhom ?? item.forWhom ?? "");
  // What the server is known to have (as far as this screen has seen or sent).
  const known = useRef({ title: item.title ?? "", note: item.note, forWhom: item.forWhom ?? "" });
  // One key per change, for its retries and its send after a reload: a send that landed isn't done twice.
  const keys = useRef(pendingKey(name));
  const followForWhom = useFollowServer(item.forWhom ?? "", forWhom, setForWhom, (value) => {
    known.current.forWhom = value;
  });
  const followTitle = useFollowServer(item.title ?? "", title, setTitle, (value) => {
    known.current.title = value;
  });
  const followNote = useFollowServer(item.note, note, setNote, (value) => {
    known.current.note = value;
  });
  const saveState = useAutosave(
    { title, note, forWhom },
    async (value) => {
      const changes: { title?: string | null; note?: string; forWhom?: string | null } = {};
      if (value.title !== known.current.title) changes.title = value.title.trim() || null;
      if (value.note !== known.current.note) changes.note = value.note;
      if (value.forWhom !== known.current.forWhom) changes.forWhom = spellYou(value.forWhom.trim()) || null;
      // Nothing left to send (typed back to what the server has): the change is over, and so is its key.
      if (!Object.keys(changes).length) return keys.current.done();
      let replayed: boolean;
      try {
        ({ replayed } = await sendPending(keys.current, changes, (key) =>
          saveItemChanges(queryClient, item.id, changes, key),
        ));
      } catch (error) {
        // No answer: the server may have these words now, or the old ones. Whatever the field says next is sent,
        // even if it is typed back to the old words.
        if (!wasAnswered(error)) {
          for (const field of Object.keys(changes) as Array<keyof typeof changes>) known.current[field] = UNKNOWN_WORDS;
          // Nor is the next copy of the server's taken over the field (the words that landed, while it was typed back).
          if ("title" in changes) followTitle.unknown();
          if ("note" in changes) followNote.unknown();
          if ("forWhom" in changes) followForWhom.unknown();
        }
        throw error;
      }
      known.current = { title: value.title, note: value.note, forWhom: value.forWhom };
      // These words had landed before, and the server's copy may have moved on since: a field still showing them
      // takes the server's.
      if (replayed) {
        if ("title" in changes) followTitle(value.title);
        if ("note" in changes) followNote(value.note);
        if ("forWhom" in changes) followForWhom(value.forWhom);
      }
    },
    {
      keepAs: name,
      from: { title: item.title ?? "", note: item.note, forWhom: item.forWhom ?? "" },
    },
  );
  return { title, setTitle, note, setNote, forWhom, setForWhom, saveState };
}
