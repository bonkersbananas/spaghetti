import type { ErrorComponentProps } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// Its own chunk: the designed screen costs no first-load bytes. If that chunk is gone (an old build), Vite's
// preload error reloads the app (lib/stale-build.ts).
const ErrorScreen = lazy(() => import("@/components/ui/ErrorScreen"));
const NotFoundScreen = lazy(() => import("@/components/ui/NotFoundScreen"));

/** The router's default error screen, and the root's. */
export const RouterError = ({ error, reset, info }: ErrorComponentProps) => (
  <Suspense fallback={null}>
    <ErrorScreen error={error} reset={reset} componentStack={info?.componentStack} />
  </Suspense>
);

/** The router's screen for an address that matches no page: its own chunk too. */
export const RouterNotFound = () => (
  <Suspense fallback={null}>
    <NotFoundScreen />
  </Suspense>
);
