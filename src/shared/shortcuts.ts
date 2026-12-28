/**
 * Every keyboard shortcut in the app, defined once. The screens bind handlers
 * to these ids (`useHotkeys({ capture: … })`), the hotkey listener reads the
 * keys from here, and the `?` overlay lists them (shortcut-list.ts, which loads
 * with the overlay: a shortcut missing there fails a test), so what the list says
 * and what the keys do cannot drift apart.
 *
 * A key is written the way `comboOf` reports it: lowercase `KeyboardEvent.key`
 * ("c", "/", "?", "arrowdown", "escape"), two keys pressed one after the other
 * separated by a space ("g i"), and `mod+` in front for ⌘ on a Mac and Ctrl
 * elsewhere ("mod+k").
 */

/** Each shortcut's keys: alternatives that do the same thing, the first is the one shown first. What the shortcuts are called and where they are listed (the ? overlay) is in shortcut-list.ts, which loads with the overlay only. */
const SHORTCUT_KEYS = {
  palette: ["mod+k"],
  help: ["?"],
  capture: ["c", "mod+i"],
  goToday: ["g t"],
  goIdeas: ["g i"],
  goWishlist: ["g w"],
  goBuilds: ["g b"],
  goTwists: ["g x"],
  goJournal: ["g j"],
  search: ["/"],
  goPantry: ["g p"],
  goPrinter: ["g r"],
  goShopping: ["g s"],
  paletteNext: ["arrowdown"],
  palettePrevious: ["arrowup"],
  paletteRun: ["enter"],
  paletteClose: ["escape"],
  listNext: ["j"],
  listPrevious: ["k"],
  buildStart: ["n"],
  listUpNext: ["u"],
  listMoveEarlier: ["["],
  listMoveLater: ["]"],
  listArchive: ["e"],
  twistBack: ["escape"],
  twistPrint: ["p"],
  ideaBack: ["escape"],
  ideaBuild: ["b"],
  sliceSettings: ["s"],
  sliceSettingsTwist: ["s"],
  ideaMove: ["a"],
  ideaUpNext: ["u"],
  ideaArchive: ["e"],
  ideaNext: ["j"],
  ideaPrevious: ["k"],
  ideaPhotoPrevious: ["arrowleft"],
  ideaPhotoNext: ["arrowright"],
  ideaComment: ["m"],
  ideaDelete: ["mod+backspace", "mod+delete"],
  buildBack: ["escape"],
  buildLog: ["a"],
  buildNext: ["j", "arrowdown"],
  buildPrevious: ["k", "arrowup"],
  buildComment: ["m"],
  buildCompare: ["v"],
  buildRecipe: ["r"],
  buildOpen: ["enter"],
  buildPhotoPrevious: ["arrowleft"],
  buildPhotoNext: ["arrowright"],
  buildDelete: ["mod+backspace", "mod+delete"],
  attemptWorked: ["1"],
  attemptPartly: ["2"],
  attemptSpaghetti: ["3"],
  attemptLog: ["enter"],
  journalNext: ["j"],
  journalPrevious: ["k"],
  journalOpen: ["enter"],
  journalFailures: ["f"],
  journalClear: ["escape"],
  weekPrevious: ["arrowleft"],
  weekNext: ["arrowright"],
  yearPrevious: ["arrowleft"],
  yearNext: ["arrowright"],
  searchNext: ["arrowdown"],
  searchPrevious: ["arrowup"],
  searchOpen: ["enter"],
  pantryAdd: ["n"],
  shoppingAdd: ["n"],
  spoolBack: ["escape"],
  spoolDelete: ["mod+backspace", "mod+delete"],
} as const satisfies Record<string, readonly string[]>;

export type ShortcutId = keyof typeof SHORTCUT_KEYS;

/** Every shortcut id with its keys, in the order they are bound. */
export const SHORTCUT_ENTRIES = Object.entries(SHORTCUT_KEYS) as [ShortcutId, readonly string[]][];

export function shortcutKeys(id: ShortcutId): readonly string[] {
  return SHORTCUT_KEYS[id];
}

/** Whether a pressed combo (see `comboOf`) is one of this shortcut's keys. */
export function isShortcut(id: ShortcutId, combo: string | null): boolean {
  return combo !== null && shortcutKeys(id).includes(combo);
}

const KEY_NAMES: Record<string, string> = {
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  enter: "↵",
  escape: "Esc",
  backspace: "⌫",
  delete: "Del",
};

/** A key combo as separate keycaps: "g i" → ["G", "I"], "mod+k" → ["⌘", "K"]. */
export function keycaps(combo: string, mac: boolean): string[] {
  return combo.split(" ").flatMap((step) =>
    step.split("+").map((part) => {
      if (part === "mod") return mac ? "⌘" : "Ctrl";
      return KEY_NAMES[part] ?? (part.length === 1 ? part.toUpperCase() : part);
    }),
  );
}
