import { type ComponentProps, lazy } from "react";
import { preloaded } from "@/lib/preloaded";
import type SigningInSheetsModule from "./SigningInSheets";

/**
 * Account code that loads on demand: the desktop account menu (the popover and what it opens), fetched while the
 * browser is idle or on the first press (Sidebar), and the change-password sheet, fetched when it is asked for.
 */
export const loadAccountMenu = () => import("./AccountMenu");
export const ChangePasswordSheet = lazy(() =>
  import("./ChangePasswordSheet").then((module) => ({ default: module.ChangePasswordSheet })),
);
/** "Add a photo" and the crop sheet: their code loads when the account menu opens. */
export const ProfilePhotoRow = lazy(() => import("./ProfilePhoto").then((module) => ({ default: module.PhotoRow })));
export const ProfilePhotoCrop = lazy(() => import("./ProfilePhoto").then((module) => ({ default: module.PhotoCrop })));
export const loadThemeSwitch = () => import("./ThemeSwitch");
export const ThemeSwitch = lazy(() => loadThemeSwitch().then((module) => ({ default: module.ThemeSwitch })));
/** The "Signing in" sheets (passkeys and password, another device, invites): their code loads on the first press of one of those rows. */
const signingInSheets = preloaded(() => import("./SigningInSheets"));
/** Fetched while the browser is idle once the account sheet or menu is there, so the first press opens at once. */
export const warmSigningInSheets = () => signingInSheets.start();
/** Rendered from the loaded module, not through React.lazy, which held the sheet back ~300 ms at its first open. */
export function SigningInSheets(props: ComponentProps<typeof SigningInSheetsModule>) {
  const loaded = signingInSheets.use();
  if (!loaded) {
    void warmSigningInSheets();
    return null;
  }
  return <loaded.default {...props} />;
}
export const SigningInRows = lazy(() => import("./SigningInRows"));
