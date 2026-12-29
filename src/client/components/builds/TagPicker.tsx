import { slugify, TAG_LABEL_MAX, type TagKind, tagLabel } from "@shared/attempts";
import { fold } from "@shared/search";
import { builtInTag, tagOffers } from "@shared/tag-offers";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { collapseChips, MoreChip, ToggleChip, Words } from "@/components/ui/Chip";
import { ClaudeLine } from "@/components/ui/ClaudeLine";
import { PlusIcon } from "@/components/ui/icons";
import { OwnWords } from "@/components/ui/OwnWords";
import { addTag } from "@/lib/builds";
import { cn } from "@/lib/cn";
import { facetsQuery } from "@/lib/journal";
import { useTagOptions } from "@/lib/tag-options";

interface TagPickerProps {
  kind: TagKind;
  value: string[];
  onChange: (slugs: string[]) => void;
  label: string;
  /** Tags the printer or Claude suggested: marked while they are picked, and always the person's to take off. */
  suggested?: string | readonly string[];
  /** Who suggested them: Claude's get its line and "· suggested", the printer's say "· printer" on the chip. */
  suggestedBy?: "printer" | "claude";
  /** Among Claude's suggestions, the one the printer suggested: each gets its own line. */
  printerSuggested?: string;
  /** Tags that say nothing new here (the "Spaghetti" tag under the Spaghetti outcome): left out unless picked. */
  hide?: readonly string[];
  /** How many to show before "more". Picked ones always show. */
  visible?: number;
  /**
   * The few that matter in one row (after a print that went partly or all wrong, under the note): the suggested
   * ones, then the ones this workspace uses most, with the rest behind "more" ("Add your own" too; a failure's
   * "Something else" is always there).
   */
  compact?: boolean;
  className?: string;
}

/**
 * Failure tags or success notes as chips to tap: the suggested ones first (marked "· suggested", picked or not),
 * then the ones this workspace uses most, then the rest, one tap away. People add their own on the fly, a sentence
 * if they like; it's offered next time too. For a failure the way in is "Something else" itself: picked, a field
 * opens for what it was, and left empty it stays "Something else".
 */
export function TagPicker({
  kind,
  value,
  onChange,
  label,
  suggested,
  suggestedBy = "printer",
  printerSuggested,
  hide = [],
  visible = 8,
  compact = false,
  className,
}: TagPickerProps) {
  const queryClient = useQueryClient();
  const allOptions = useTagOptions(kind);
  // The journal's own count of what is in use, most used first. Taken once: a tap saves, the counts change, and the
  // chips must not move under the thumb.
  const { data } = useQuery({ ...facetsQuery, staleTime: 5 * 60_000 });
  const [usage, setUsage] = useState<string[] | null>(null);
  if (data && !usage) setUsage(data.tags.filter((tag) => tag.kind === kind).map((tag) => tag.slug));
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const suggestions = typeof suggested === "string" ? [suggested] : (suggested ?? []);
  // Suggestions not hidden here (the Spaghetti tag under Spaghetti): offered, marked, picked or not.
  const offered = suggestions.filter((slug) => value.includes(slug) || !hide.includes(slug));
  const isPrinters = (slug: string) => (suggestedBy === "printer" ? true : slug === printerSuggested);
  const claudeOffered = offered.filter((slug) => !isPrinters(slug));
  // Both sources among the chips: the one line names both, so a "· printer" chip doesn't read as Claude's.
  const both = claudeOffered.length > 0 && offered.some(isPrinters);
  const tone = kind === "failure" ? "tomato" : "basil";

  const rank = (slug: string) => {
    const suggestedAt = suggestions.indexOf(slug);
    if (suggestedAt >= 0) return suggestedAt - 1000;
    const used = usage?.indexOf(slug) ?? -1;
    return used >= 0 ? used : 1000;
  };
  // "Something else" is the door to one's own words: drawn last, on its own.
  const isDoor = (slug: string) => kind === "failure" && slug === "other";
  const options = allOptions
    .filter((option) => !isDoor(option.slug) && (value.includes(option.slug) || !hide.includes(option.slug)))
    .map((option, index) => ({ option, index, rank: rank(option.slug) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ option }) => option);

  // Picked tags someone else added, before the list of tags has them.
  const unknown = value.filter((slug) => !isDoor(slug) && !options.some((option) => option.slug === slug));
  // In one row's worth, a sentence takes the room of two words, so the way to write one's own stays in sight.
  let room = 4;
  const fitting = options.findIndex((option) => {
    room -= option.label.length > 30 ? 2 : 1;
    return room < 0;
  });
  const { shown, hidden } = collapseChips(options, {
    visible: compact ? Math.max(fitting < 0 ? options.length : fitting, suggestions.length) : visible,
    picked: (option) => value.includes(option.slug),
    expanded,
  });

  // What an early save put on the print (the phone locked mid-sentence), and whether "Something else" made way for it.
  const early = useRef<{ slug: string; door: boolean } | null>(null);
  /** The picked tags as before that save. */
  function unsaved(picked: readonly string[]) {
    const saved = early.current;
    if (!saved) return [...picked];
    const rest = picked.filter((slug) => slug !== saved.slug);
    return saved.door && !rest.includes("other") ? [...rest, "other"] : rest;
  }
  /**
   * The picked tags with what is typed among them, as its own reason. Only words that are `final` are kept to be
   * offered again: a half-written sentence goes on the print alone.
   */
  function withDraft(picked: readonly string[], final = true) {
    const base = unsaved(picked);
    const typed = draft.replace(/\s+/g, " ").trim();
    if (!typed) return base;
    // A label typed out is that tag, whatever its slug ("Scruffy top layer").
    const same = allOptions.find((option) => fold(option.label) === fold(typed));
    const slug =
      same?.slug ??
      builtInTag(kind, slugify(typed))?.slug ??
      (final ? addTag(queryClient, kind, typed) : slugify(typed));
    if (!slug) return base;
    const rest = base.filter((other) => !isDoor(other));
    return rest.includes(slug) ? rest : [...rest, slug];
  }
  function close() {
    early.current = null;
    setDraft("");
    setAdding(false);
  }
  function commit() {
    if (!adding) return;
    if (draft.trim() || early.current) onChange(withDraft(value));
    close();
  }
  /** Esc: the words are dropped, from the print too if they were already on it. */
  function discard() {
    if (early.current) onChange(unsaved(value));
    close();
  }
  // What counts as picked while its words are in the field: as before an early save made "Something else" make way.
  const has = (slug: string) => (adding ? unsaved(value) : value).includes(slug);
  function toggle(slug: string) {
    const on = !has(slug);
    const picked = adding ? withDraft(value) : value;
    onChange(on ? [...new Set([...picked, slug])] : picked.filter((other) => other !== slug));
    if (adding) close();
  }
  /** Taking an offered reason instead of the words typed. */
  function take(slug: string) {
    const rest = unsaved(value).filter((other) => !isDoor(other));
    onChange(rest.includes(slug) ? rest : [...rest, slug]);
    close();
  }
  function openDoor() {
    // Picked already (suggested, or left empty before): a tap opens the field, and the next takes it off.
    if (has("other")) return adding ? toggle("other") : setAdding(true);
    onChange([...withDraft(value), "other"]);
    early.current = null;
    setDraft("");
    setAdding(true);
  }
  // A tap on a chip must not take the field's focus first: its blur would move the chips from under the finger.
  const keepFocus = adding ? (event: MouseEvent) => event.preventDefault() : undefined;

  // The sheet closing over the field, the phone locking, the app left: what was typed is saved.
  const root = useRef<HTMLFieldSetElement>(null);
  const latest = useRef({ commit, discard, early: () => {} });
  latest.current = {
    commit,
    discard,
    // The field stays, for the rest of the sentence.
    early: () => {
      if (!adding || (!draft.trim() && !early.current)) return;
      const base = unsaved(value);
      const next = withDraft(value, false);
      const added = next.find((slug) => !base.includes(slug));
      early.current = added ? { slug: added, door: base.includes("other") && !next.includes("other") } : null;
      flushSync(() => onChange(next));
    },
  };
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") latest.current.early();
    };
    const leaving = () => latest.current.early();
    // Captured, so it runs before an autosave's own listener sends what there is.
    document.addEventListener("visibilitychange", hidden, true);
    // Back (a button, a swipe) takes the sheet away with the field in it: by the time it unmounts, its autosave has
    // sent what there was.
    window.addEventListener("popstate", leaving, true);
    window.addEventListener("pagehide", leaving, true);
    // A sheet closing, however it was closed (a drag takes no focus from the field): the words go in while everything
    // is still there, as its autosave is gone before the field is.
    const sheet = root.current?.closest("[role=dialog]");
    const closing = new MutationObserver(() => {
      if (sheet?.getAttribute("data-state") === "closed") flushSync(() => latest.current.commit());
    });
    if (sheet) closing.observe(sheet, { attributeFilter: ["data-state"] });
    // Esc in the field is the field's: the dialog listens on the document and would close the sheet first.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !(event.target instanceof HTMLTextAreaElement)) return;
      if (!root.current?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.discard();
    };
    window.addEventListener("keydown", onEscape, true);
    return () => {
      closing.disconnect();
      window.removeEventListener("keydown", onEscape, true);
      document.removeEventListener("visibilitychange", hidden, true);
      window.removeEventListener("pagehide", leaving, true);
      window.removeEventListener("popstate", leaving, true);
      latest.current.commit();
    };
  }, []);

  // While its words are in the field, what an early save put on the print isn't a chip as well.
  const chips = [...shown.map((option) => option.slug), ...unknown].filter(
    (slug) => !(adding && slug === early.current?.slug),
  );
  // Only what isn't in sight already: not a chip above, and not the very words typed.
  const offers = adding
    ? tagOffers(
        options.filter(
          (option) =>
            !value.includes(option.slug) && !chips.includes(option.slug) && fold(option.label) !== fold(draft.trim()),
        ),
        draft,
      )
    : [];
  // Offers arrive under the field: bring them above the keyboard and a sheet's foot.
  const offersRef = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (offers.length) offersRef.current?.scrollIntoView({ block: "nearest" });
  }, [offers.length]);
  const door = kind === "failure" && (!hide.includes("other") || value.includes("other"));

  return (
    <fieldset ref={root} className={cn("flex flex-col gap-2.5", className)}>
      <legend className="text-small text-ink-soft mb-2.5 px-0.5 font-semibold">{label}</legend>
      {claudeOffered.length > 0 && (
        <ClaudeLine className="-mt-1 px-0.5">
          {claudeOffered.some((slug) => value.includes(slug))
            ? both
              ? "The printer's and Claude's guesses. Tap to take any off."
              : "Claude's guess from the photo. Tap to take any off."
            : both
              ? "The printer's and Claude's guesses: tap any that fit."
              : "Claude's guess from the photo: tap any that fit."}
        </ClaudeLine>
      )}
      <div className="flex flex-wrap gap-2">
        {chips.map((slug) => {
          const selected = value.includes(slug);
          return (
            <ToggleChip
              key={slug}
              selected={selected}
              tone={tone}
              suggested={suggestions.includes(slug)}
              onMouseDown={keepFocus}
              onClick={() => toggle(slug)}
            >
              <Words long={tagLabel(kind, slug, options).length > 30}>
                {tagLabel(kind, slug, options)}
                {/* The source, once and quietly: Claude's line above speaks for its marks; the printer's says so here. */}
                {suggestions.includes(slug) && (
                  <span className="font-normal"> · {isPrinters(slug) ? "printer" : "suggested"}</span>
                )}
              </Words>
            </ToggleChip>
          );
        })}
        {hidden > 0 && <MoreChip hidden={hidden} onClick={() => setExpanded(true)} onPointerDown={keepFocus} />}
        {door ? (
          <ToggleChip
            selected={has("other")}
            tone={tone}
            suggested={suggestions.includes("other")}
            appearance={has("other") || suggestions.includes("other") ? "chip" : "add"}
            icon={has("other") ? undefined : PlusIcon}
            onMouseDown={keepFocus}
            onClick={openDoor}
          >
            {tagLabel(kind, "other")}
            {suggestions.includes("other") && (
              <span className="font-normal"> · {isPrinters("other") ? "printer" : "suggested"}</span>
            )}
          </ToggleChip>
        ) : null}
        {kind === "success" && !adding && !(compact && hidden > 0) && (
          <ToggleChip appearance="add" icon={PlusIcon} onClick={() => setAdding(true)}>
            Add your own
          </ToggleChip>
        )}
        {adding && (
          <OwnWords
            // biome-ignore lint/a11y/noAutofocus: it appears because someone tapped for it.
            autoFocus
            aria-label={kind === "failure" ? "New failure tag" : "New success note"}
            placeholder="In your own words"
            lead={offers.length > 0 && "Noted before"}
            value={draft}
            max={TAG_LABEL_MAX}
            onChange={(event) => setDraft(event.target.value.replace(/\n/g, " "))}
            // The window losing focus (another app, another tab) blurs a field that is still the one being written in.
            onBlur={(event) => {
              if (document.activeElement !== event.currentTarget) commit();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                const { metaKey, ctrlKey, currentTarget } = event;
                const form = currentTarget.closest("fieldset")?.parentElement;
                event.stopPropagation();
                flushSync(commit);
                // ⌘/Ctrl+Enter is the sheet's: it hears it again once the words are in.
                if ((metaKey || ctrlKey) && form)
                  setTimeout(() =>
                    form.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey, ctrlKey, bubbles: true })),
                  );
              }
            }}
          />
        )}
        {offers.length > 0 && (
          <fieldset
            ref={offersRef}
            className="m-0 flex min-w-0 basis-full scroll-mb-3 flex-wrap gap-2 border-0 p-0"
            aria-label="Noted before"
          >
            {offers.map((option) => (
              <ToggleChip key={option.slug} tone={tone} onMouseDown={keepFocus} onClick={() => take(option.slug)}>
                {option.label}
              </ToggleChip>
            ))}
          </fieldset>
        )}
      </div>
    </fieldset>
  );
}
