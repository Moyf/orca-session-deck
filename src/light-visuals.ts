import type { Relation, Session } from "./protocol";

export function lightTitle(row: Session): string {
  return row.botHomeChat && row.botName ? row.botName : row.title;
}

export const DEFAULT_CONTROLS = {
  state: "all", completed: "60", layout: "flow", sort: "default", showNames: true, showConnections: true,
  hideSleepingBots: false, hidePausedBots: false, hideSleepingWorkers: false,
};
export function readControls(value: unknown): typeof DEFAULT_CONTROLS {
  const saved = value && typeof value === "object" ? value as Partial<typeof DEFAULT_CONTROLS> : {};
  return { state: ["all", "working", "waiting", "done", "error", "idle", "offline", "unknown"].includes(saved.state || "") ? saved.state! : "all",
    completed: ["hide", "30", "60", "180", "360", "today", "4320", "all"].includes(saved.completed || "") ? saved.completed! : "60",
    layout: saved.layout === "grid" ? "grid" : "flow",
    sort: ["message", "created", "name"].includes(saved.sort || "") ? saved.sort! : "default",
    showNames: saved.showNames !== false, showConnections: saved.showConnections !== false,
    hideSleepingBots: saved.hideSleepingBots === true,
    hidePausedBots: saved.hidePausedBots === true,
    hideSleepingWorkers: saved.hideSleepingWorkers === true,
  };
}
const titleOrder = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

export function sortSessions(rows: Session[], order: string, existingOrder: ReadonlyMap<string, number>) {
  const originalOrder = (a: Session, b: Session) =>
    (existingOrder.get(a.id) ?? Infinity) - (existingOrder.get(b.id) ?? Infinity) || 0;
  if (order === "name") return [...rows].sort((a, b) => titleOrder.compare(lightTitle(a), lightTitle(b)) || originalOrder(a, b));
  const field = order === "message" ? "lastMessageAt" : order === "created" ? "createdAt" : null;
  return [...rows].sort((a, b) => (field ? (b[field] ?? 0) - (a[field] ?? 0) : 0) || originalOrder(a, b));
}
export function incident(links: readonly Relation[], id: string | null) {
  return id ? links.filter(link => link.from === id || link.to === id) : [];
}
export function curve(a: { x: number; y: number }, b: { x: number; y: number }) {
  const mid = (a.y + b.y) / 2;
  return `M ${a.x} ${a.y} C ${a.x} ${mid} ${b.x} ${mid} ${b.x} ${b.y}`;
}
