import { useContext, useState } from "react";
import { failureWords } from "../automations/contract";
import type { AutomationInfo } from "../protocol";
import { running } from "./automation-order";
import { RoutinesContext } from "./Automations";

/** A run's error as it came, shown once asked for. */
export const RawError = ({ error }: { error: string }) => <pre className="failure-raw">{error}</pre>;

/** What to do about a failed routine: run it again, open it, read the error. A routine that is gone or over runs no more. */
export function FailureActions({ routine, shown, onShow, onOpen }: { routine: AutomationInfo | undefined; shown: boolean; onShow: (() => void) | null; onOpen: ((id: string) => void) | null }) {
  const { onAction } = useContext(RoutinesContext);
  const going = routine !== undefined && running(routine);

  return (
    <>
      {routine?.status === "active" ? (
        <button type="button" className="brief-action pressable" data-variant="primary" disabled={going} onClick={() => onAction(routine.id, "run")}>
          {going ? "Running…" : "Run again"}
        </button>
      ) : null}
      {routine !== undefined && onOpen !== null ? (
        <button type="button" className="brief-action pressable" onClick={() => onOpen(routine.id)}>
          Open routine
        </button>
      ) : null}
      {onShow === null ? null : (
        <button type="button" className="brief-action pressable" data-variant="quiet" aria-expanded={shown} onClick={onShow}>
          {shown ? "Hide error" : "Show error"}
        </button>
      )}
    </>
  );
}

/** A failed run in a chat or on its routine's page: what went wrong in a sentence, and what to do about it. */
export function RoutineFailure({ error, routine, onOpen = null }: { error: string; routine: AutomationInfo | undefined; onOpen?: ((id: string) => void) | null }) {
  const [shown, setShown] = useState(false);

  return (
    <div className="failure">
      <p>{failureWords(error)}</p>
      <div className="failure-actions" role="group" aria-label="What to do">
        <FailureActions routine={routine} shown={shown} onShow={error.trim() === "" ? null : () => setShown(!shown)} onOpen={onOpen} />
      </div>
      {shown ? <RawError error={error} /> : null}
    </div>
  );
}

/** A failed routine's report in a chat, which names the routine by its title. */
export function FailedReport({ title, error }: { title: string; error: string }) {
  const { automations, onOpen } = useContext(RoutinesContext);

  return <RoutineFailure error={error} routine={automations.find((each) => each.title === title)} onOpen={onOpen} />;
}
