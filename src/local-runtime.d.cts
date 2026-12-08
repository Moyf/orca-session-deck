import type { Session, Relation, Snapshot, Navigation } from "./protocol";
export type LocalInventory = { sessions: Session[]; relations: Relation[]; warnings: string[]; coverage: NonNullable<Snapshot["coverage"]> };
export type LocalRuntime = {
  inventory(): Promise<LocalInventory>;
  activeSession(workspaceId: string | undefined, sessions: Session[]): Promise<string | null>;
  open(row: Session, signal?: AbortSignal): Promise<Navigation>;
};
export function createLocalRuntime(): LocalRuntime;
