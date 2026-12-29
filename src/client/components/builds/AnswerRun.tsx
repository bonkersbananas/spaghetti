import { OUTCOME_LABELS, type Outcome } from "@shared/attempts";
import { isOffTheBed } from "@shared/print-progress";
import { isPhotographed } from "@shared/same-print";
import { seenWrong, waitingAlikeKey } from "@shared/waiting-alike";
import { useCallback, useEffect, useRef, useState } from "react";
import { EmptyPot } from "@/components/illustrations/EmptyPot";
import { Moment } from "@/components/ui/Moment";
import type { SaveState } from "@/components/ui/SaveStatus";
import { toast } from "@/components/ui/Toast";
import { waitingRun } from "@/lib/answer-here";
import { type AnswerRunState, useAnswerRun } from "@/lib/answer-run";
import { queueFinish } from "@/lib/attempt-saves";
import { printingAttempts } from "@/lib/builds";
import { type AttemptView, type ItemView, useBuilds, useItem } from "@/lib/items";
import { useReadOnly } from "@/lib/read-only";
import { keepUnsent, unsent } from "@/lib/unsent";
import { AnswerSaver, type Said } from "./AnswerSaver";
import { AnswerTogether } from "./AnswerTogether";
import { AttemptSheet } from "./AttemptSheet";

/** The prints that are one step of a run (the same print, waiting), and what has been done with them on it. */
interface Group {
  /** The step it was made for: its prints are fixed as it arrives, so none joins unseen. */
  step: string;
  ids: string[];
  picked: Outcome | null;
  /** Taken out (true) or put back (false) by a tap. */
  put: Record<string, boolean>;
  /** Said here and not yet so on the print (its save waits its turn): not "answered already" meanwhile. */
  behind: string[];
}

const alikeKey = (item: ItemView, attempt: AttemptView) =>
  waitingAlikeKey(
    attempt,
    // A photo of a person's own, or words typed for it and not yet sent: that one has its own sheet.
    isPhotographed(item.photos, attempt.id) || !!unsent(`attempt:${attempt.id}`),
  );

/** The fullest thing to say of several saves at once. */
const STATES: SaveState[] = ["error", "waiting", "saving", "saved"];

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
  const runNow = useRef(run);
  runNow.current = run;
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

  // What was said about prints answered together, each saved by an AnswerSaver of its own.
  const [said, setSaid] = useState<Record<string, Said>>({});
  const [states, setStates] = useState<Record<string, SaveState>>({});
  const onState = useCallback(
    (id: string, state: SaveState) => setStates((all) => (all[id] === state ? all : { ...all, [id]: state })),
    [],
  );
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
    setGroup({ step, ids, picked: null, put: {}, behind: [] });
  }
  const here = group?.step === step ? group : null;
  // Its prints as they are now. One answered elsewhere keeps its place, so nothing moves under a finger; one not
  // answered yet that Claude or the printer saw go wrong is out until a tap puts it back.
  const prints = (here?.ids ?? []).flatMap((id) => {
    const one = find(id);
    if (!one) return [];
    const gone = !isOffTheBed(one.attempt) && one.attempt.outcome !== said[id]?.outcome && !here?.behind.includes(id);
    const out = !gone && (here?.put[id] ?? (seenWrong(one.attempt) && !said[id]?.outcome));
    return [{ ...one, out, gone }];
  });
  const caughtUp = (here?.behind ?? []).filter((id) => said[id] && find(id)?.attempt.outcome === said[id].outcome);
  if (run && here && caughtUp.length) setGroup({ ...here, behind: here.behind.filter((id) => !caughtUp.includes(id)) });
  const together = prints.length > 0;
  const included = prints.filter((print) => !print.out && !print.gone).map((print) => print.attempt.id);
  // As in one print's sheet: with no connection, an answer already saved is only for reading.
  const locked = offline && prints.some((print) => !print.gone && print.attempt.outcome !== null);

  // What is still to come, live: the prints waiting for their answer that the run has not been on, in the order they
  // came off the printer (one that comes off mid-run joins it; one answered elsewhere leaves it).
  const queue = run ? waitingRun(printingAttempts(items), [...run.visited, ...(here?.ids ?? [])]) : [];
  const more = queue.length + prints.filter((print) => print.out).length;
  // The pot that steams after the last answer: it outlives the run (the sheet is gone, the moment is not).
  const [moment, setMoment] = useState(false);

  /** What this screen has said of each print: a later answer of its own replaces these, and nothing else. */
  const mine = useRef(new Map<string, Outcome[]>());
  const say = (ids: string[], outcome: Outcome | null) => {
    const next = ids.map((id) => {
      const over = mine.current.get(id) ?? [];
      if (outcome && !over.includes(outcome)) mine.current.set(id, [...over, outcome]);
      return [id, { outcome, over }] as const;
    });
    setSaid((all) => ({ ...all, ...Object.fromEntries(next) }));
  };
  const onRefused = useCallback((id: string) => {
    mine.current.delete(id);
    setSaid(({ [id]: _, ...rest }) => rest);
    setGroup((now) => now && { ...now, behind: now.behind.filter((one) => one !== id) });
  }, []);

  /** One Undo takes the whole answer back, also after the step or the sheet is gone: the prints wait again. */
  const takeBack = (ids: string[]) => {
    say(ids, null);
    setGroup(
      (now) =>
        now && {
          ...now,
          picked: ids.some((id) => now.ids.includes(id)) ? null : now.picked,
          behind: [...now.behind, ...ids.filter((id) => now.ids.includes(id))],
        },
    );
    const now = runNow.current;
    if (!now) return;
    const again = ids.filter((id) => id !== now.attemptId && now.visited.includes(id));
    if (again.length)
      setRun({
        ...now,
        visited: now.visited.filter((id) => !again.includes(id)),
        answered: Math.max(0, now.answered - again.length),
      });
  };

  /** Leaving a step of several: what was answered gets its Undo, and with no connection goes to the outbox now. */
  const leaveTogether = () => {
    const outcome = here?.picked;
    if (!outcome || !included.length) return [];
    if (offline) {
      // Only what still waits: a finish fills an empty answer and never replaces one.
      const waiting = prints.filter((one) => !one.out && !one.gone && one.attempt.outcome === null);
      for (const print of waiting) {
        queueFinish(print.item.id, print.attempt, { outcome, note: "", failureTags: [], successNotes: [] });
        keepUnsent(`attempt:${print.attempt.id}`, undefined);
      }
      setSaid((all) => ({
        ...all,
        ...Object.fromEntries(waiting.map((print) => [print.attempt.id, { outcome, over: [], queued: true }])),
      }));
    } else {
      const ids = included;
      toast.undo(`${ids.length} ${ids.length === 1 ? "print" : "prints"} marked ${OUTCOME_LABELS[outcome]}`, {
        id: "answered-together",
        onUndo: () => takeBack(ids),
      });
    }
    return included;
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
    // A print taken out after its answer may still read as answered for a moment: it waits.
    const next = waitingRun(printingAttempts(items), visited)[0] ?? [...out].find((id) => !visited.includes(id));
    if (next === undefined) {
      setRun(null);
      if (count > 0) {
        // What still waits for its answer (skipped, came off meanwhile; a print still on the bed does not) decides whether the bed is clear.
        if (!waiting.length && !out.size) setMoment(true);
        else if (count > 1 && !together) toast.message(`${count} answers in · the rest are still waiting`);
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

  const outside = (
    <>
      {Object.entries(said).map(([id, what]) => {
        const one = find(id);
        return one ? (
          <AnswerSaver
            key={id}
            item={one.item}
            attempt={one.attempt}
            said={what}
            onState={onState}
            onRefused={onRefused}
          />
        ) : null;
      })}
      <Moment open={moment} onDone={() => setMoment(false)} picture={<EmptyPot quick className="w-28" />}>
        All answered
      </Moment>
    </>
  );
  if (!current || !found) return outside;
  return (
    <>
      <AttemptSheet
        key={current.session}
        item={found.item}
        attemptId={current.attemptId}
        open={!!run}
        onOpenChange={(open) => {
          if (open) return;
          // Closed with the answer given: it stays, and can still be taken back. With no connection and no finish
          // button pressed nothing is sent later from here: as in one print's sheet, the pick is kept on the device
          // and is there when the print is opened again.
          if (together && !offline) leaveTogether();
          else if (together) {
            // A print answered before the connection went keeps its saver: what was changed since is still to send.
            const unsaid = (here?.ids ?? []).filter((id) => find(id)?.attempt.outcome === null);
            // Taken back just now: its saver goes before it has said so to the device, so that is said here.
            for (const id of unsaid) if (said[id] && !said[id].outcome) keepUnsent(`attempt:${id}`, undefined);
            setSaid((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !unsaid.includes(id))));
          }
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
                    onPick={(outcome) => {
                      setGroup((now) => now && { ...now, picked: outcome, behind: [...now.behind, ...included] });
                      say(included, outcome);
                    }}
                    onToggle={(id) => {
                      const out = !prints.find((print) => print.attempt.id === id)?.out;
                      setGroup(
                        (now) =>
                          now && {
                            ...now,
                            put: { ...now.put, [id]: out },
                            behind: here?.picked ? [...now.behind, id] : now.behind,
                          },
                      );
                      // Out after the answer takes it back from this one; back in gives it the others'.
                      if (here?.picked) say([id], out ? null : here.picked);
                    }}
                    onUndo={() => takeBack(included)}
                    more={more}
                    offline={offline}
                    locked={locked}
                    status={STATES.find((state) => included.some((id) => states[id] === state)) ?? "idle"}
                    stepped={current.steps > 0}
                    onDone={() => onDone(leaveTogether())}
                    footerHost={footerHost}
                  />
                ),
              }
            : undefined
        }
      />
      {outside}
    </>
  );
}
