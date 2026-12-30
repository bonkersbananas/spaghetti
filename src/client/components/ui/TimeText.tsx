import { relativeTime } from "@shared/time";
import { useTimeText } from "@/lib/use-now";

interface TimeTextProps {
  time: number;
  /** How it is said: relativeTime ("3 h ago") unless given, or inlineTime, rowTime, daysAgo. */
  as?: (time: number, now: number) => string;
}

/** A time said from now, as bare text, that stays right on a page left open (useTimeText). */
export function TimeText({ time, as = relativeTime }: TimeTextProps) {
  return useTimeText((now) => as(time, now));
}
