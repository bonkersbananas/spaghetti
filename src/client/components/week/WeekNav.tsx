import { addWeeks, mondayOf } from "@shared/week";
import { useNavigate } from "@tanstack/react-router";
import { StepNav } from "@/components/ui/StepNav";

/** Previous and next week. The weeks after this one aren't there yet, so "Next" rests on the current week. */
export function WeekNav({ monday }: { monday: string }) {
  const navigate = useNavigate();
  const go = (to: string) => void navigate({ to: "/week/$monday", params: { monday: to } });
  return (
    <StepNav
      label="Weeks"
      at={monday}
      previous={() => go(addWeeks(monday, -1))}
      next={monday < mondayOf(Date.now()) ? () => go(addWeeks(monday, 1)) : undefined}
      previousShortcut="weekPrevious"
      nextShortcut="weekNext"
    />
  );
}
