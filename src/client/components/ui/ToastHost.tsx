import { type CSSProperties, useEffect, useState } from "react";
import { Toaster as SonnerToaster } from "sonner";
import { useIsDesktop } from "@/lib/use-media-query";
import { CheckCircleIcon, WarningIcon } from "./icons";

/** True while a sheet or dialog is in the page. */
function useDialogOpen(watch: boolean) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // Only phones move the toasts over a sheet: on a laptop a dialog opening must not re-render the Toaster at all.
    if (!watch) return;
    const check = () => setOpen(!!document.querySelector("[role=dialog]"));
    // Every dialog is a portal, a child of the body (Radix and vaul): the page itself changing, a screen swapped as a
    // tap opens it, must not wake this up (each wake-up searches the whole page, ~3 ms at 4× on a phone).
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true });
    check();
    return () => {
      observer.disconnect();
      setOpen(false);
    };
  }, [watch]);
  return open;
}

/**
 * The Toaster itself (sonner is about 10 kB gzip, so it loads once the app is idle or a toast is asked for: see Toast.tsx).
 * Mount once, at the root. Phones: above the tab bar, but at the top while a sheet is open (a bottom sheet would
 * cover them, or they would cover its buttons). Desktop: bottom right. Toasts sit above sheets (app.css) and take
 * presses without closing the sheet (Sheet.tsx ignores presses on them).
 */
export default function ToastHost({ onReady }: { onReady: () => void }) {
  const isDesktop = useIsDesktop();
  // sonner keeps no toast made before its Toaster is mounted: the toast calls wait for this.
  useEffect(onReady, [onReady]);
  const overSheet = useDialogOpen(!isDesktop);
  return (
    <SonnerToaster
      position={isDesktop ? "bottom-right" : overSheet ? "top-center" : "bottom-center"}
      offset={isDesktop ? 24 : undefined}
      // --sg-actionbar-offset is set while a screen shows its ActionBar, so toasts never cover it.
      mobileOffset={{
        bottom: "calc(var(--sg-tabbar-height) + var(--sg-actionbar-offset, 0rem) + 0.75rem)",
        top: "calc(var(--sg-safe-top, 0px) + 0.75rem)",
      }}
      gap={8}
      // Sonner sets its own width on the element, over any stylesheet: ours goes in the same way.
      style={{ "--width": "22rem" } as CSSProperties}
      // The app is left to right. Sonner's own default reads the document's direction on every render, which forces
      // a style recalculation of the whole page: ~50 ms at 4x CPU in the first frames of a sheet opening on a phone
      // (the Toaster re-renders as the sheet appears, above), where it is the tap's first response.
      dir="ltr"
      icons={{
        success: <CheckCircleIcon size={18} weight="fill" />,
        error: <WarningIcon size={18} weight="fill" />,
      }}
    />
  );
}
