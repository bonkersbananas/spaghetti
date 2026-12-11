import { createFileRoute } from "@tanstack/react-router";
import NotFoundScreen from "@/components/ui/NotFoundScreen";

/**
 * Any address no page answers, for someone signed in: the not-found screen inside the shell (sidebar on a laptop, tab
 * bar on a phone), so capture and every tab stay a tap away. Signed out, `_app` sends them to sign in first, which then
 * goes home (lib/after-sign-in.ts: the router's `knows` leaves this route out). The root's bare screen remains for
 * anything the router can't place at all.
 */
export const Route = createFileRoute("/_app/$")({
  component: () => <NotFoundScreen inShell />,
});
