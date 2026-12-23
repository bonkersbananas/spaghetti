import { type ShortcutId, shortcutKeys } from "./shortcuts.ts";

/** What the ? overlay lists: each shortcut's name and the place it works, in the order shown. Its keys are in shortcuts.ts. */

/** Where a shortcut works. The overlay groups by it. */
export const SHORTCUT_GROUPS = [
  "anywhere",
  "palette",
  "lists",
  "idea",
  "twist",
  "build",
  "attempt",
  "journal",
  "week",
  "year",
  "search",
  "pantry",
  "spool",
  "shopping",
] as const;
export type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number];

export const GROUP_LABELS: Record<ShortcutGroup, string> = {
  anywhere: "Anywhere",
  palette: "In the command palette",
  lists: "In lists",
  idea: "On an idea",
  twist: "On a twist",
  build: "On a build",
  attempt: "In the attempt sheet",
  journal: "In the journal",
  week: "On a week",
  year: "On the year",
  search: "In search",
  pantry: "In the pantry",
  spool: "On a spool",
  shopping: "On the shopping list",
};

/** How the overlay lays the groups out in three columns of about the same height. */
export const SHORTCUT_COLUMNS: readonly (readonly ShortcutGroup[])[] = [
  ["anywhere", "search", "week", "year", "pantry"],
  ["build", "attempt", "journal"],
  ["lists", "idea", "twist", "spool", "shopping", "palette"],
];

const LIST: readonly { id: ShortcutId; group: ShortcutGroup; label: string }[] = [
  { id: "palette", group: "anywhere", label: "Open the command palette" },
  { id: "help", group: "anywhere", label: "Show the shortcuts" },
  { id: "capture", group: "anywhere", label: "New idea" },
  { id: "goToday", group: "anywhere", label: "Go to Today" },
  { id: "goIdeas", group: "anywhere", label: "Go to Ideas" },
  { id: "goWishlist", group: "anywhere", label: "Go to Wishlists" },
  { id: "goBuilds", group: "anywhere", label: "Go to Builds" },
  { id: "goTwists", group: "anywhere", label: "Go to Twists" },
  { id: "goJournal", group: "anywhere", label: "Go to Journal" },
  { id: "search", group: "anywhere", label: "Search" },
  { id: "goPantry", group: "anywhere", label: "Go to the Pantry" },
  { id: "goPrinter", group: "anywhere", label: "Go to the Printer" },
  { id: "goShopping", group: "anywhere", label: "Go to the shopping list" },
  { id: "paletteNext", group: "palette", label: "Next result" },
  { id: "palettePrevious", group: "palette", label: "Previous result" },
  { id: "paletteRun", group: "palette", label: "Open it, or run it" },
  { id: "paletteClose", group: "palette", label: "Close" },
  { id: "listNext", group: "lists", label: "Next card" },
  { id: "listPrevious", group: "lists", label: "Previous card" },
  { id: "buildStart", group: "lists", label: "New build (on Builds)" },
  { id: "listUpNext", group: "lists", label: "Up next on or off (Ideas)" },
  { id: "listArchive", group: "lists", label: "Archive the idea (Ideas)" },
  { id: "listMoveEarlier", group: "lists", label: "Earlier in Up next" },
  { id: "listMoveLater", group: "lists", label: "Later in Up next" },
  { id: "twistBack", group: "twist", label: "Back to where you opened it from" },
  { id: "twistPrint", group: "twist", label: "Print it" },
  { id: "ideaBack", group: "idea", label: "Back to where you opened it from" },
  { id: "ideaBuild", group: "idea", label: "Start building" },
  { id: "sliceSettings", group: "idea", label: "How to slice the model, if it has one" },
  { id: "sliceSettingsTwist", group: "twist", label: "How to slice the model, if it has one" },
  { id: "ideaMove", group: "idea", label: "Add to a build" },
  { id: "ideaUpNext", group: "idea", label: "Up next on or off" },
  { id: "ideaArchive", group: "idea", label: "Archive the idea, or bring it back" },
  { id: "ideaNext", group: "idea", label: "Next idea in the inbox" },
  { id: "ideaPrevious", group: "idea", label: "Previous idea in the inbox" },
  { id: "ideaPhotoPrevious", group: "idea", label: "Previous photo" },
  { id: "ideaPhotoNext", group: "idea", label: "Next photo" },
  { id: "ideaComment", group: "idea", label: "Say something to the other person" },
  { id: "ideaDelete", group: "idea", label: "Delete (asks first), with undo" },
  { id: "buildBack", group: "build", label: "Let go of the attempt, or back to where you opened it from" },
  { id: "buildLog", group: "build", label: "Log or finish an attempt" },
  { id: "buildNext", group: "build", label: "Next attempt" },
  { id: "buildPrevious", group: "build", label: "Previous attempt" },
  { id: "buildComment", group: "build", label: "Say something to the other person" },
  { id: "buildCompare", group: "build", label: "Compare with the attempt before" },
  { id: "buildRecipe", group: "build", label: "Save the attempt that worked as a recipe" },
  { id: "buildOpen", group: "build", label: "Open the picked attempt" },
  { id: "buildPhotoPrevious", group: "build", label: "Previous photo" },
  { id: "buildPhotoNext", group: "build", label: "Next photo" },
  {
    id: "buildDelete",
    group: "build",
    label: "Delete the attempt, or the build (asks first; a build that began as an idea goes back to Ideas)",
  },
  { id: "attemptWorked", group: "attempt", label: "Worked" },
  { id: "attemptPartly", group: "attempt", label: "Partly" },
  { id: "attemptSpaghetti", group: "attempt", label: "Spaghetti" },
  { id: "attemptLog", group: "attempt", label: "Log it, once the outcome is picked" },
  { id: "journalNext", group: "journal", label: "Next entry" },
  { id: "journalPrevious", group: "journal", label: "Previous entry" },
  { id: "journalOpen", group: "journal", label: "Open the picked entry" },
  { id: "journalFailures", group: "journal", label: "Only failures, on or off" },
  { id: "journalClear", group: "journal", label: "Let go of the picked entry" },
  { id: "weekPrevious", group: "week", label: "Previous week" },
  { id: "weekNext", group: "week", label: "Next week" },
  { id: "yearPrevious", group: "year", label: "Previous year" },
  { id: "yearNext", group: "year", label: "Next year" },
  { id: "searchNext", group: "search", label: "Next result" },
  { id: "searchPrevious", group: "search", label: "Previous result" },
  { id: "searchOpen", group: "search", label: "Open the picked result" },
  { id: "pantryAdd", group: "pantry", label: "Add a spool" },
  { id: "shoppingAdd", group: "shopping", label: "Add something to buy" },
  { id: "spoolBack", group: "spool", label: "Back to where you opened it from" },
  { id: "spoolDelete", group: "spool", label: "Take it out of the pantry, with undo" },
];

export const SHORTCUTS = LIST.map((shortcut) => ({ ...shortcut, keys: shortcutKeys(shortcut.id) }));

/** The shortcuts that work in one place, in the order they are listed. */
export function shortcutsIn(group: ShortcutGroup) {
  return SHORTCUTS.filter((shortcut) => shortcut.group === group);
}
