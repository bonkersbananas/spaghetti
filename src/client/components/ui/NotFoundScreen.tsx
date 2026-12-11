import { useNavigate } from "@tanstack/react-router";
import { NoodleSearch } from "@/components/illustrations/NoodleSearch";
import { cn } from "@/lib/cn";
import { Button } from "./Button";

/**
 * What an address that leads nowhere shows (an old link, a typo, `/week` without its week): calm, in the app's voice,
 * with one way back. Signed in it sits inside the shell (`inShell`, the catch-all route `_app/$`), centred in the content
 * column, its button secondary (the shell's capture is the screen's primary); otherwise it is the whole page, as the
 * error screen is (lib/router-error.tsx, loaded lazily).
 */
export default function NotFoundScreen({ inShell = false, className }: { inShell?: boolean; className?: string }) {
  const navigate = useNavigate();
  return (
    <div
      className={
        className ??
        cn(
          "text-ink flex flex-col items-center text-center",
          inShell ? "max-w-content w-full py-16 md:py-28" : "bg-paper min-h-dvh justify-center px-6 py-12",
        )
      }
    >
      <NoodleSearch className="mb-5" />
      <h1 className="text-headline text-ink max-w-sm">Not on the menu</h1>
      <p className="text-body text-ink-soft mt-2 max-w-sm text-balance">
        This address doesn't lead anywhere in Spaghetti. It may be an old link, or a letter went missing.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Button variant={inShell ? "secondary" : "primary"} onClick={() => void navigate({ to: "/ideas" })}>
          Go to Ideas
        </Button>
      </div>
    </div>
  );
}
