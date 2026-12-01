import type { Person } from "@shared/api";
import { Suspense, useState } from "react";
import { AgentIcon, BellIcon, PaletteIcon, SignOutIcon, TrashIcon } from "@/components/ui/icons";
import { MenuGroup, MenuItem } from "@/components/ui/Menu";
import { Popover, PopoverClose } from "@/components/ui/Popover";
import { useSignOut } from "@/lib/use-sign-out";
import { useWhenIdle } from "@/lib/when-idle";
import { AccountButton } from "./AccountButton";
import { LazyNotificationsSheet, warmNotificationsSheet } from "./LazyNotificationsSheet";
import {
  ChangePasswordSheet,
  ProfilePhotoCrop,
  ProfilePhotoRow,
  SigningInRows,
  SigningInSheets,
  warmSigningInSheets,
} from "./lazy-account";
import type { SigningInSheet } from "./SigningInSheets";
import { ThemeSwitch } from "./ThemeSwitch";

/** The sidebar's account menu (desktop), loaded on demand by the Sidebar. */
export default function AccountMenu({
  user,
  open,
  onOpenChange,
  takeFocus,
}: {
  user: Person;
  /** Asked when the button mounts: whether the look-alike it replaces had focus (then the button takes it). */
  takeFocus?: () => boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const signOut = useSignOut();
  useWhenIdle(() => {
    void warmNotificationsSheet();
    void warmSigningInSheets();
  });
  const [changingPassword, setChangingPassword] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [cropping, setCropping] = useState<File | null>(null);
  const [signingIn, setSigningIn] = useState<SigningInSheet | null>(null);
  const [asked, setAsked] = useState({ notifying: false, password: false, photo: false, signingIn: false });
  if (signingIn && !asked.signingIn) setAsked({ ...asked, signingIn: true });
  if (notifying && !asked.notifying) setAsked({ ...asked, notifying: true });
  if (cropping && !asked.photo) setAsked({ ...asked, photo: true });
  if (changingPassword && !asked.password) setAsked({ ...asked, password: true });
  return (
    <>
      <Popover
        label="Account"
        side="top"
        align="start"
        open={open}
        onOpenChange={onOpenChange}
        trigger={
          <AccountButton
            user={user}
            ref={(button) => {
              if (button && takeFocus?.()) button.focus({ preventScroll: true });
            }}
          />
        }
      >
        <div className="flex flex-col gap-3">
          <Suspense fallback={<div className="h-14" />}>
            <ProfilePhotoRow onPick={setCropping} />
          </Suspense>
          <div className="bg-hairline h-px" />
          <ThemeSwitch />
          <MenuGroup size="sm">
            <PopoverClose asChild>
              <MenuItem to="/agents" icon={AgentIcon}>
                Agents
              </MenuItem>
            </PopoverClose>
            <PopoverClose asChild>
              <MenuItem icon={BellIcon} onClick={() => setNotifying(true)}>
                Notifications
              </MenuItem>
            </PopoverClose>
          </MenuGroup>
          <div className="bg-hairline h-px" />
          <Suspense fallback={<div className="h-28" />}>
            <SigningInRows size="sm" wrap={(row) => <PopoverClose asChild>{row}</PopoverClose>} onPick={setSigningIn} />
          </Suspense>
          <div className="bg-hairline h-px" />
          <MenuGroup size="sm">
            <PopoverClose asChild>
              <MenuItem to="/deleted" icon={TrashIcon}>
                Recently deleted
              </MenuItem>
            </PopoverClose>
            <PopoverClose asChild>
              <MenuItem to="/styleguide" icon={PaletteIcon}>
                Styleguide
              </MenuItem>
            </PopoverClose>
            <MenuItem icon={SignOutIcon} onClick={signOut}>
              Sign out
            </MenuItem>
          </MenuGroup>
        </div>
      </Popover>
      {/* Mounted once asked for. In the production build, a closed sheet that mounts while another sheet is open (the share sheet) looped (React error 185). */}
      {asked.notifying && <LazyNotificationsSheet open={notifying} onOpenChange={setNotifying} />}
      {asked.photo && (
        <Suspense fallback={null}>
          <ProfilePhotoCrop file={cropping} onFile={setCropping} onClose={() => setCropping(null)} />
        </Suspense>
      )}
      {asked.signingIn && (
        <Suspense fallback={null}>
          <SigningInSheets
            which={signingIn}
            onClose={() => setSigningIn(null)}
            onChangePassword={() => {
              setSigningIn(null);
              setChangingPassword(true);
            }}
          />
        </Suspense>
      )}
      {asked.password && (
        <Suspense fallback={null}>
          <ChangePasswordSheet open={changingPassword} onOpenChange={setChangingPassword} />
        </Suspense>
      )}
    </>
  );
}
