import { preloaded } from "@/lib/preloaded";

// The "Move to another build" sheet, held loaded and rendered straight from the module rather than through
// React.lazy, whose first reveal sat ~300 ms behind the tap (see lib/preloaded.ts). A module of its own so the build
// page and PrintPlace share one copy and neither's first load carries the sheet.
export const moveAttemptSheet = preloaded(() => import("./MoveAttemptSheet"));
export const warmMoveAttemptSheet = () => moveAttemptSheet.start();
