import { useRouterState } from "@tanstack/react-router";

/** The story is open over this page: kept in its history entry, so the phone's back button closes it. */
export interface Told {
  wrapped?: boolean;
}

export const useTold = () => useRouterState({ select: ({ location }) => !!(location.state as Told).wrapped });
