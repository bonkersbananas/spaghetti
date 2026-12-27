import { createFileRoute, lazyRouteComponent, redirect } from "@tanstack/react-router";

/** 2026 Wrapped at its own address (src/client/wrapped): a phone's only, and gone after January 6. */
export const Route = createFileRoute("/_app/wrapped")({
  beforeLoad: async ({ context }) => {
    const { mayOpen } = await import("@/wrapped/page");
    if (!(await mayOpen(context.queryClient))) throw redirect({ to: "/today", replace: true });
  },
  component: lazyRouteComponent(() => import("@/wrapped/page"), "StoryPage"),
});
