import { useState } from "react";
import { useAnswerRun } from "@/lib/answer-run";
import { preloaded } from "@/lib/preloaded";
import { useWarmSoon } from "@/lib/warm-soon";

// The answer sheet (decision 0086) is not part of any screen's first load: fetched just after the first screen, or at
// the first key press or touch, and mounted the first time a bed card asks (straight from the loaded module).
const sheet = preloaded(() => import("@/components/builds/answer-run-load").then((entry) => entry.loadAnswerRun()));
const warmSheet = () => sheet.start();

export function LazyAnswerRun() {
  const { run } = useAnswerRun();
  const [wanted, setWanted] = useState(!!run);
  if (run && !wanted) setWanted(true);
  useWarmSoon(warmSheet);
  const loaded = sheet.use();
  if (wanted && !loaded) void warmSheet();
  return wanted && loaded ? <loaded.AnswerRun /> : null;
}
