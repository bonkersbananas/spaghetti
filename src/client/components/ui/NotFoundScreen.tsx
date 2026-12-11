import { useNavigate } from "@tanstack/react-router";
import { NoodleSearch } from "@/components/illustrations/NoodleSearch";
import { Button } from "./Button";

/**
 * What an address that leads nowhere shows (an old link, a typo, `/week` without its week): calm, in the app's voice,
 * with one way back. The whole page, as the error screen is: the router meets an unknown address before any layout
 * matches it. The router's not-found screen (lib/router-error.tsx), loaded lazily.
 */
export default function NotFoundScreen({ className }: { className?: string }) {
  const navigate = useNavigate();
  return (
    <div
      className={
        className ?? "bg-paper text-ink flex min-h-dvh flex-col items-center justify-center px-6 py-12 text-center"
      }
    >
      <NoodleSearch className="mb-5" />
      <h1 className="text-headline text-ink max-w-sm">Not on the menu</h1>
      <p className="text-body text-ink-soft mt-2 max-w-sm">
        This address doesn't lead anywhere in Spaghetti. It may be an old link, or a letter went missing.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Button variant="primary" onClick={() => void navigate({ to: "/ideas" })}>
          Go to Ideas
        </Button>
      </div>
    </div>
  );
}
