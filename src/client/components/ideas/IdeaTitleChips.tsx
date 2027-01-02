import { tagKey, tagUses } from "@shared/idea-tags";
import { displayName } from "@shared/people";
import { suggestTags } from "@shared/tag-suggest";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ToggleChip } from "@/components/ui/Chip";
import { ChipRow } from "@/components/ui/FilterChips";
import { ForField } from "@/components/ui/ForField";
import { ForOffer } from "@/components/ui/ForOffer";
import { UpNextIcon, WishIcon } from "@/components/ui/icons";
import { TagOffer } from "@/components/ui/TagOffer";
import { TagButton, TagChip } from "@/components/ui/Tags";
import { loadTagField, tagField } from "@/components/ui/tag-field-load";
import { cn } from "@/lib/cn";
import { useForLine, useOtherPerson } from "@/lib/for-whom";
import { addTag, dismissTag, removeTag, useWithPutAway } from "@/lib/item-tags";
import { type ItemView, useBuilds, useIdeas } from "@/lib/items";
import { sessionQuery } from "@/lib/queries";
import { useKeepEditing } from "@/lib/read-only";
import { setUpNext } from "@/lib/up-next";
import { useIsWide } from "@/lib/use-media-query";
import { useWarmSoon } from "@/lib/warm-soon";
import { toggleWishlist, useWishlistIds } from "@/lib/wishlist";

interface IdeaTitleChipsProps {
  item: ItemView;
  /** The "for" line as typed, and its autosaving setter (`useItemFields`). */
  forWhom: string;
  setForWhom: (forWhom: string) => void;
  readOnly: boolean;
}

/**
 * What sits under an idea's title: the "for Sam" line once someone is named, then one row of chips: the two toggles
 * (Up next, My wishlist), while nobody is named the dashed "For Sam" offer, then, on a laptop, the quiet "+ Tag"
 * (decision 0100). The idea's tags are a line of their own above the row, ending with "+ Tag", so they never push its
 * actions out of view; with none, a phone has "+ Tag" on a quiet line under the row (the row has no room left). "Tag" opens the `TagField` line under the row. On a phone the row stays one line and
 * scrolls sideways (`ChipRow`), the toggles first, and the offer says only the first name there ("For Sam"), so
 * a long name never pushes it onto a second line or past the screen's edge.
 */
export function IdeaTitleChips({ item, forWhom, setForWhom, readOnly }: IdeaTitleChipsProps) {
  const queryClient = useQueryClient();
  const { data: user } = useQuery(sessionQuery);
  const wished = useWishlistIds(user?.id).includes(item.id);
  const other = useOtherPerson();
  const forLine = useForLine();
  const [asking, setAsking] = useState(false);
  const [tagging, setTagging] = useState(false);
  // "+ Tag" opens its field at once: its code comes before the tap, not with it (a pointer-enter is no warning on a phone).
  useWarmSoon(loadTagField);
  const tags = item.tags ?? [];
  // A tablet, beside the sidebar, has a phone's room: its lines are the phone's.
  const isWide = useIsWide();
  // Suggested tags (decision 0101): dashed offers after the tags, on the tags' line only, so taking one turns it into
  // the tag where it stood and nothing else on the page moves.
  const offered = useWithPutAway(item);
  const { items: ideas } = useIdeas();
  const { items: builds } = useBuilds();
  // A quiet one's words line up with the title where it starts a line; a dashed or filled chip's edge does.
  const quiet = (selected: boolean) => (selected ? undefined : "md:-ml-2.5");
  const addButton = () =>
    !locked &&
    !tagging && (
      <TagButton
        className="-mx-2.5"
        onPointerEnter={loadTagField}
        onFocus={loadTagField}
        onClick={() => {
          loadTagField();
          setTagging(true);
        }}
      >
        Tag
      </TagButton>
    );
  // Offline, the line being typed in stays editable (it waits to be saved); the others are read-only.
  const keep = useKeepEditing(readOnly);
  const locked = readOnly || item.pending;
  const fieldLocked = keep.readOnly || item.pending;
  const offers = locked || item.archivedAt ? [] : suggestTags(offered, [...ideas, ...builds]);
  // What comes while the page is being read (offers from the notebook's tags on a first visit, Claude's look at a photo)
  // goes after what is there for this visit: "+ Tag" never slides from under a finger, and no line opens above the note.
  // Taken there, an offer is the tag where it stood. A tag typed here isn't late: it joins the tags' line at once.
  const [drawn, setDrawn] = useState(() => new Set([...tags.map(tagKey), ...offers.map(({ key }) => key)]));
  const tagChip = (tag: string) => (
    <li key={tag} className="flex">
      <TagChip onRemove={locked ? undefined : () => removeTag(queryClient, item, tag)}>{tag}</TagChip>
    </li>
  );
  const offer = (suggestion: (typeof offers)[number]) => (
    <TagOffer
      key={suggestion.key}
      suggestion={suggestion}
      onTake={() => addTag(queryClient, item, suggestion.label)}
      onDismiss={() => dismissTag(queryClient, item, suggestion)}
    />
  );
  const marks = (late: boolean) => {
    const chips = tags.filter((tag) => drawn.has(tagKey(tag)) !== late);
    const dashed = offers.filter(({ key }) => drawn.has(key) !== late);
    if (!chips.length && !dashed.length) return null;
    return (
      <>
        {chips.length > 0 && (
          <ul aria-label="Tags" className="contents">
            {chips.map(tagChip)}
          </ul>
        )}
        {dashed.map(offer)}
      </>
    );
  };
  const early = marks(false);
  const late = marks(true);

  return (
    <>
      <ForField
        aria-label="For"
        value={forWhom}
        onChange={(event) => setForWhom(event.target.value)}
        readOnly={fieldLocked}
        onFocus={keep.onFocus}
        onBlur={keep.onBlur}
        asking={asking}
        shownAs={forLine(forWhom)?.slice("for ".length)}
        names={{ itemId: item.id, onPick: setForWhom }}
        onOpen={() => setAsking(true)}
        onDone={() => setAsking(false)}
      />
      {/* The idea's tags and the offers after them, a quiet line of their own like the "for" line, so they never push the
        row's actions out of view on a phone (where "+ Tag" ends it); taking an offer makes it the tag where it stood. */}
      {early && (
        <div className="flex flex-wrap items-center gap-2 max-lg:gap-x-3.5">
          {early}
          {!isWide && addButton()}
          {late}
        </div>
      )}
      {/* On a phone pulled left as a whole while a quiet toggle leads it, so its words line up with the title (from md each
        quiet one is, as the row wraps there; a filled or dashed chip's edge lines up as it is); the row runs to the screen's edge on phones.
        There the row (a scroller, which clips) is as tall as the chips' 44 px tap areas, its padding cancelled by margins. */}
      <div className={cn(!item.archivedAt && item.upNext === null && "max-md:-ml-2.5")}>
        <ChipRow
          label="About this idea"
          className="items-center max-md:-my-2 max-md:py-2 max-md:pr-2.5 md:gap-x-3.5 md:gap-y-2 md:py-0"
        >
          {!item.archivedAt && (
            <ToggleChip
              selected={item.upNext !== null}
              appearance="quiet"
              className={quiet(item.upNext !== null)}
              tone="semolina"
              icon={UpNextIcon}
              disabled={locked}
              onClick={() => setUpNext(queryClient, item, item.upNext === null)}
            >
              Up next
            </ToggleChip>
          )}
          {!item.archivedAt && (
            <ToggleChip
              selected={wished}
              appearance="quiet"
              className={quiet(wished)}
              tone="semolina"
              icon={WishIcon}
              disabled={locked || !user}
              onClick={() => user && toggleWishlist(queryClient, user.id, item)}
            >
              My wishlist
            </ToggleChip>
          )}
          {!forWhom.trim() && !asking && !locked && (
            <ForOffer
              name={other && displayName(other)}
              onName={setForWhom}
              onAsk={() => setAsking(true)}
              firstNameOnPhones
              // As tall as the quiet toggles beside it on a phone, so the offer isn't the row's biggest shape.
              className="max-md:h-7"
            />
          )}
          {/* No tags yet: "+ Tag" ends the row on a laptop; a phone has no room left for it there (its own line below). */}
          {/* On a laptop "+ Tag" always ends the row; a phone has no room left for it there. */}
          {isWide && addButton()}
          {isWide && !early && late}
        </ChipRow>
      </div>
      {/* A phone with no tags' line: "+ Tag" on a quiet line of its own, clear of the row above (their 44 px taps never
        overlap). */}
      {!early && !isWide && (!locked || late) && (
        <div className="flex flex-wrap items-center gap-2 pt-2">
          {addButton()}
          {late}
        </div>
      )}
      {tagging && (
        <TagLine
          item={item}
          onAdd={(tag) => {
            setDrawn((keys) => new Set(keys).add(tagKey(tag)));
            addTag(queryClient, item, tag);
          }}
          onClose={() => setTagging(false)}
        />
      )}
    </>
  );
}

/** The open `TagField`, offering the tags the ideas and builds use. */
function TagLine({ item, onAdd, onClose }: { item: ItemView; onAdd: (tag: string) => void; onClose: () => void }) {
  const { items: ideas } = useIdeas();
  const { items: builds } = useBuilds();
  const field = tagField.use();
  if (!field) return null;
  const TagField = field.default;
  return (
    <TagField
      className="mt-2"
      uses={tagUses([...ideas, ...builds])}
      own={item.tags ?? []}
      onAdd={onAdd}
      onClose={onClose}
    />
  );
}
