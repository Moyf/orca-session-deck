export type Status = "working" | "waiting" | "done" | "idle" | "error" | "offline" | "unknown";
export type Session = {
  id: string;
  source: "orca" | "cli";
  workspaceId: string;
  workspace: string;
  branch?: string | null;
  hostId: string | null;
  title: string;
  taskTitle?: string;
  provider: string;
  sessionId: string | null;
  terminalId: string | null;
  status: Status;
  stateChangedAt: number;
  timeUnknown?: boolean;
  createdAt?: number | null;
  lastMessageAt?: number | null;
  sleepingBot?: boolean;
  pausedBot?: boolean;
  sleepingWorker?: boolean;
  titleExact?: boolean;
  paneKey?: string;
  tabId?: string | null;
  runtimeId?: string;
  botHome?: boolean;
  botName?: string | null;
  /** Verified Bot roster and chat identity. */
  botId?: string;
  /** True only after canonical Bot home-root and current-pane verification. */
  botHomeChat?: boolean;
  unread?: boolean | null;
  /** Local reminder for an observed completed turn, never an Orca read receipt. */
  needsReview?: boolean;
  reviewTurn?: number;
  /** Optional stronger per-row route only when the adapter verified a Bot target. */
  navigation?: "bot" | "workspace";
  parentPaneKey?: string | null;
  tabOnly?: boolean;
};
export type Relation = { from: string; to: string; kind: "parent" | "owner"; label: string };
export type Snapshot = {
  /** Inventory/navigation use the Host API; timestamps may use the documented local read-only exception. */
  hostApiOnly?: true;
  sessions: Session[];
  /** False only when the inventory cannot establish a complete result. */
  complete?: boolean;
  checkedAt: number;
  focusedWorkspaceId: string | null;
  warnings: string[];
  error: string | null;
  relations?: Relation[];
  /** Read-only CLI directory entries, not live session or navigation claims. */
  botRoster?: { id: string; name: string; chats: { id: string; title: string; home: boolean }[] }[];
  coverage?: { workspaces: number; agentRows: number; missing: number; remote: number; ambiguous: number; noTab: number; unreadUnknown: number; botHomes: number; botRows: number; openChatTabs: number; tabOnly?: number };
};
export type Navigation = { ok: boolean; exact: boolean; message: string };
declare module "orca" {
  interface PluginRequests {
    "deck.peek": { input: Record<string, never>; output: Snapshot | null };
    "deck.get": { input: { refresh?: boolean }; output: Snapshot };
    "deck.ack": { input: { id: string; reviewTurn: number }; output: { acknowledged: boolean } };
    "deck.active": { input: Record<string, never>; output: { id: string | null } };
    "deck.openBotChat": { input: { botId: string; chatId?: string; home?: boolean }; output: Navigation };
    "deck.open": { input: { id: string; reviewTurn?: number }; output: Navigation };
  }
  interface PluginPanelEvents {
    "deck.changed": Snapshot;
  }
}
