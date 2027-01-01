import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { DreamLedgerRow } from "../protocol";
import { day } from "./time";

type LedgerActions = {
  /** Whether the socket is open: the list reads when it opens, and again on each reconnect. */
  readonly open: boolean;
  /** The latest dream's changes, oldest first. */
  readonly onView: () => Promise<readonly DreamLedgerRow[]>;
  /** Put one back; rejects with the server's reason when it can't, as when the skill changed since. */
  readonly onUndo: (entry: number) => Promise<string>;
};

/** What Last night, under Activity › Earlier, reads and does; provided around the panel. */
export const LedgerContext = createContext<LedgerActions>({
  open: false,
  onView: () => Promise.reject(new Error("Not connected.")),
  onUndo: () => Promise.reject(new Error("Not connected."))
});

/** A change in words, and the line under it: the dream's reason, or what a forget dropped. */
type Described = { readonly title: string; readonly sub: string | null };

const verbs = {
  create: "Made",
  edit: "Rewrote",
  patch: "Edited",
  archive: "Archived",
  restore: "Restored",
  revert: "Reverted"
} as const satisfies Record<string, string>;

const isVerb = (action: string): action is keyof typeof verbs => Object.hasOwn(verbs, action);

function describe({ kind, action, target, absorbed_into, before, reason }: DreamLedgerRow): Described {
  // A note keeps its words, and a forget the summary it dropped, as its before.
  if (kind === "memory") return { title: action === "note" ? "Noted a memory" : "Forgot a memory summary", sub: before === null ? reason : `“${before}”` };

  if (absorbed_into !== null) return { title: `Merged ${target} into ${absorbed_into}`, sub: reason };

  return { title: `${isVerb(action) ? verbs[action] : action} ${target}`, sub: reason };
}

const recent = new Set(["Today", "Yesterday"]);

/** "Last night" while the dream was this morning or yesterday; an older one says its day. */
export function nightLabel(rows: readonly DreamLedgerRow[], now: number): string {
  const when = day(rows.at(-1)?.at ?? now, now);

  return recent.has(when) ? "Last night" : `Last dream · ${when}`;
}

/** The latest dream's changes, read when the socket opens, and the undo of each. */
export function useLastNight() {
  const actions = useContext(LedgerContext);
  const [rows, setRows] = useState<readonly DreamLedgerRow[]>([]);
  const [busy, setBusy] = useState<number | null>(null);
  const [refusals, setRefusals] = useState<Readonly<Record<number, string | undefined>>>({});
  const load = useCallback(() => actions.onView().then(setRows, () => undefined), [actions]);

  useEffect(() => {
    if (actions.open) void load();
  }, [actions.open, load]);

  const undo = (entry: number) => {
    setBusy(entry);
    setRefusals((current) => ({ ...current, [entry]: undefined }));
    void actions
      .onUndo(entry)
      .catch((error: Error) => setRefusals((current) => ({ ...current, [entry]: error.message })))
      .then(load)
      .finally(() => setBusy(null));
  };

  return { rows, busy, refusals, undo };
}

export type Night = ReturnType<typeof useLastNight>;

/** Each change of the latest dream, with its reason and an undo. */
export function NightChanges({ night: { rows, busy, refusals, undo } }: { night: Night }) {
  return rows.map((row) => <UndoRow key={row.id} {...describe(row)} undone={row.undone_at !== null} busy={busy === row.id} refusal={refusals[row.id]} onUndo={() => undo(row.id)} />);
}

/** One thing ky did overnight: what and why, why an undo was refused, and Undo, or Undone once it is. */
export function UndoRow({ title, sub, undone, busy, refusal, onUndo }: Described & { undone: boolean; busy: boolean; refusal?: string; onUndo: () => void }) {
  return (
    <li className="activity-undo" aria-label={title} data-settled={undone || undefined}>
      <div>
        <p className="activity-undo-title">{title}</p>
        {sub === null ? null : <p className="activity-undo-reason">{sub}</p>}
        {refusal === undefined ? null : (
          <p className="ledger-refusal" role="status">
            {refusal}
          </p>
        )}
      </div>
      {undone ? (
        <span>Undone</span>
      ) : (
        <button type="button" aria-label={`Undo: ${title}`} disabled={busy} onClick={onUndo}>
          Undo
        </button>
      )}
    </li>
  );
}
