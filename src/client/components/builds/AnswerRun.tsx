import type { Outcome } from "@shared/attempts";
import { isOffTheBed } from "@shared/print-progress";
import { isPhotographed } from "@shared/same-print";
import { seenWrong, waitingAlikeKey } from "@shared/waiting-alike";
import { useEffect, useRef, useState } from "react";
import { EmptyPot } from "@/components/illustrations/EmptyPot";
import { Moment } from "@/components/ui/Moment";
import { toast } from "@/components/ui/Toast";
import { waitingRun } from "@/lib/answer-here";
import { type AnswerRunState, useAnswerRun } from "@/lib/answer-run";
import { queueFinish } from "@/lib/attempt-saves";
import { printingAttempts } from "@/lib/builds";
import { type AttemptView, type ItemView, useBuilds, useItem } from "@/lib/items";
import { useReadOnly } from "@/lib/read-only";
import { unsent } from "@/lib/unsent";
import { AnswerTogether } from "./AnswerTogether";
import { AttemptSheet } from "./AttemptSheet";

/** The prints that are one step of a run (the same print, waiting), and what the step holds until it is left. */
interface Group {
  /** The step it was made for: its prints are fixed as it arrives, so none joins unseen. */
  step: string;
  ids: string[];
  picked: Outcome | null;
  /** Taken out (true) or put back (false) by a tap. */
  put: Record<string, boolean>;
  /** Answered as the step was left: not "answered already" while the sheet closes over them. */
  sent: string[];
}

const alikeKey = (item: ItemView, attempt: AttemptView) =>
  waitingAlikeKey(
    attempt,
    // A photo of a person's own, or words typed for it and not yet sent: that one has its own sheet.
    isPhotographed(item.photos, attempt.id) || !!unsent(`attempt:${attempt.id}`),
  );

/**
 * The answer sheet over whatever screen the bed card was on, and the run it walks (lib/answer-run.tsx): Done (or
 * ⌘/Ctrl+Enter) moves straight to the next print waiting for its answer, in the order they came off the printer;
 * answering none leaves one waiting and goes on; closing stops, and nothing is lost (the sheet autosaves). Waiting
 * prints that are the same print come as one step (decision 0110, AnswerTogether.tsx). After the last of a run of two
 * or more that leaves something waiting, one small toast says how many were answered. When the answers leave no print
 * waiting at all (a single print answered from its card too), the sheet closes on the pot steaming for a second, "All
 * answered" (ui/Moment.tsx): once per run, and never after Skip for now.
 */
export function AnswerRun() {
  const { run, setRun } = useAnswerRun();
  const { items, isPending } = useBuilds();
  // The sheet keeps what it last showed while it closes, so it leaves with its own animation.
  const shown = useRef<AnswerRunState | null>(null);
  if (run) shown.current = run;
  const current = run ?? shown.current;
  // The build the card was on, kept for finding the print when the list of builds isn't there (offline, a page opened
  // straight from a link): its own page has it.
  const { item: own, isPending: ownPending } = useItem(current?.itemId ?? null);
  const find = (attemptId: string) => {
    for (const item of own ? [own, ...items] : items) {
      const attempt = item.attempts.find((candidate) => candidate.id === attemptId);
      if (attempt) return { item, attempt };
    }
    return undefined;
  };
  // The print may have moved to another build (the sheet's own question): it is found by its id wherever it is.
  const found = current ? find(current.attemptId) : undefined;

  const offline = useReadOnly(false);
  /** Taken out of a step in this run: never put with others again. */
  const alone = useRef<{ session: number; ids: Set<string> }>({ session: 0, ids: new Set() });
  if (current && alone.current.session !== current.session)
    alone.current = { session: current.session, ids: new Set() };
  const [group, setGroup] = useState<Group | null>(null);
  const step = current ? `${current.session}:${current.steps}` : "";
  if (run && found && group?.step !== step) {
    // A card's tile is a pick for that card's print alone: how many it would answer isn't in sight there.
    const key = run.steps === 0 && run.outcome ? null : alikeKey(found.item, found.attempt);
    const others =
      key === null || alone.current.ids.has(run.attemptId)
        ? []
        : waitingRun(printingAttempts(items), run.visited).filter((id) => {
            const other = find(id);
            return other && !alone.current.ids.has(id) && alikeKey(other.item, other.attempt) === key;
          });
    const ids = others.length ? [run.attemptId, ...others] : [];
    setGroup({ step, ids, picked: null, put: {}, sent: [] });
  }
  const here = group?.step === step ? group : null;
  // Its prints as they are now. One answered elsewhere keeps its place, so nothing moves under a finger; one that
  // Claude or the printer saw go wrong is out until a tap puts it back.
  const prints = (here?.ids ?? []).flatMap((id) => {
    const one = find(id);
    if (!one) return [];
    const gone = !isOffTheBed(one.attempt) && !here?.sent.includes(id);
    const out = !gone && (here?.put[id] ?? seenWrong(one.attempt));
    return [{ ...one, out, gone }];
  });
  const together = prints.length > 0;
  const included = prints.filter((print) => !print.out && !print.gone);

  // What is still to come, live: the prints waiting for their answer that the run has not been on, in the order they
  // came off the printer (one that comes off mid-run joins it; one answered elsewhere leaves it).
  const queue = run ? waitingRun(printingAttempts(items), [...run.visited, ...(here?.ids ?? [])]) : [];
  const more = queue.length + prints.filter((print) => print.out).length;
  // The pot that steams after the last answer: it outlives the run (the sheet is gone, the moment is not).
  const [moment, setMoment] = useState(false);

  // Nothing of a step is sent until it is left, so nothing ever has to be taken back. Then each ticked print that
  // still waits gets a finish through the outbox: kept on the device before it goes, sent again until it lands, and
  // filling only an empty answer, so the other person's stays (docs/save-layer.md).
  const saidStep = useRef("");
  const leaveTogether = () => {
    const outcome = here?.picked;
    if (!outcome || !included.length || saidStep.current === step) return [];
    saidStep.current = step;
    for (const { item, attempt } of included)
      queueFinish(item.id, attempt, { outcome, note: "", failureTags: [], successNotes: [] });
    const ids = included.map((print) => print.attempt.id);
    setGroup((now) => now && { ...now, sent: ids });
    return ids;
  };

  const onDone = (answeredIds: string[]) => {
    if (!run) return;
    const count = run.answered + answeredIds.length;
    // The step's prints have been seen, but those taken out: they still come, each on its own.
    const out = new Set(prints.filter((print) => print.out).map((print) => print.attempt.id));
    for (const id of out) alone.current.ids.add(id);
    const visited = [...new Set([...run.visited, ...(here?.ids ?? [])])].filter((id) => !out.has(id));
    const waiting = items.flatMap((item) =>
      item.stage === "building"
        ? item.attempts.filter((attempt) => isOffTheBed(attempt) && !answeredIds.includes(attempt.id))
        : [],
    );
    const next = waitingRun(printingAttempts(items), visited)[0];
    if (next === undefined) {
      setRun(null);
      if (count > 0) {
        // What still waits for its answer (skipped, came off meanwhile; a print still on the bed does not) decides whether the bed is clear.
        if (!waiting.length) setMoment(true);
        else if (count > 1) toast.message(`${count} answers in · the rest are still waiting`);
      }
      return;
    }
    setRun({
      ...run,
      attemptId: next,
      outcome: null,
      visited: [...visited, next],
      answered: count,
      steps: run.steps + 1,
    });
  };
  // The print being answered is gone (the other phone deleted it, or its build was scrapped): the run goes on with the
  // next one, or ends, rather than leaving the sheet vanished and the run set for when the print comes back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the print stops being found.
  useEffect(() => {
    if (!run || found || isPending || (current?.itemId && ownPending)) return;
    const other = prints[0];
    // Others of its step are still there: the step goes on with them.
    if (other)
      setRun({ ...run, attemptId: other.attempt.id, visited: [...new Set([...run.visited, other.attempt.id])] });
    else onDone([]);
  }, [run, found, isPending, ownPending]);

  // A phone locked or the app swiped away with an outcome picked: it is said then, and the run goes on from there.
  const hidden = useRef(() => {});
  hidden.current = () => {
    if (!run || !here?.picked || saidStep.current === step) return;
    const ids = leaveTogether();
    if (ids.length) onDone(ids);
  };
  useEffect(() => {
    const away = () => document.visibilityState === "hidden" && hidden.current();
    const leave = () => hidden.current();
    document.addEventListener("visibilitychange", away);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", away);
      window.removeEventListener("pagehide", leave);
    };
  }, []);

  const pot = (
    <Moment open={moment} onDone={() => setMoment(false)} picture={<EmptyPot quick className="w-28" />}>
      All answered
    </Moment>
  );
  if (!current || !found) return pot;
  return (
    <>
      <AttemptSheet
        key={current.session}
        item={found.item}
        attemptId={current.attemptId}
        open={!!run}
        onOpenChange={(open) => {
          if (open) return;
          leaveTogether();
          setRun(null);
        }}
        initialOutcome={current.outcome}
        run={{ more, stepped: current.steps > 0, onDone: (answered) => onDone(answered ? [current.attemptId] : []) }}
        together={
          together
            ? {
                count: prints.length,
                body: (footerHost) => (
                  <AnswerTogether
                    prints={prints}
                    picked={here?.picked ?? null}
                    onPick={(picked) => setGroup((now) => now && { ...now, picked })}
                    onToggle={(id) => {
                      const out = !prints.find((print) => print.attempt.id === id)?.out;
                      setGroup((now) => now && { ...now, put: { ...now.put, [id]: out } });
                    }}
                    more={more}
                    offline={offline}
                    stepped={current.steps > 0}
                    onDone={() => onDone(leaveTogether())}
                    footerHost={footerHost}
                  />
                ),
              }
            : undefined
        }
      />
      {pot}
    </>
  );
}
