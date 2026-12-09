import type { OrcaWorkerApi } from "orca/worker";
import type { Navigation, Session, Snapshot } from "./protocol";

export type Inventory = Pick<Snapshot, "sessions" | "focusedWorkspaceId" | "warnings" | "coverage" | "relations" | "botRoster">;
export type Outcomes = ReadonlyMap<string, { at: number; outcome?: string }>;
/** A release chooses its adapter statically. The UI never grants extra capabilities. */
export interface DeckAdapter {
  readonly hostApiOnly?: true;
  inventory(previous: Snapshot, outcomes: Outcomes): Promise<Inventory>;
  active?(snapshot: Snapshot): Promise<string | null>;
  /** Confirm only the original stable target. Abort stops any follow-up side effects. */
  open(row: Session, signal: AbortSignal): Promise<Navigation>;
}
export type CreateDeckAdapter = (orca: OrcaWorkerApi) => DeckAdapter;

export const deckErrorCode = (error: unknown) => {
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" && /^[a-z_]+$/.test(code) ? code : "action_failed";
};
