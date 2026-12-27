import { wrappedIsOn } from "@shared/wrapped/gate";
import type { QueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { keepPlace, keptPlace } from "./place.ts";
import { wrappedQuery } from "./query.ts";
import { Story } from "./Story.tsx";

/** Whether there is a story to open on this device: a phone's, until January 7, once it is there. */
export const mayOpen = async (queryClient: QueryClient) =>
  wrappedIsOn(Date.now()) &&
  !window.matchMedia("(min-width: 48rem)").matches &&
  !!(await queryClient.ensureQueryData(wrappedQuery).catch(() => null));

/** The story at its own address; it ends where the day begins. */
export function StoryPage() {
  const { data } = useQuery(wrappedQuery);
  const navigate = useNavigate();
  return data ? (
    <Story
      story={data}
      start={keptPlace()}
      onClose={() => {
        keepPlace(null);
        void navigate({ to: "/today", replace: true });
      }}
    />
  ) : null;
}
