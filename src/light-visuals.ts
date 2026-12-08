import type { Relation, Session } from "./protocol";

export function lightTitle(row: Session): string {
  return row.botHomeChat && row.botName ? row.botName : row.title;
}

export const DEFAULT_CONTROLS = { state: "all", completed: "60", showNames: true, showConnections: true };
export function readControls(value: unknown): typeof DEFAULT_CONTROLS {
  const saved = value && typeof value === "object" ? value as Partial<typeof DEFAULT_CONTROLS> : {};
  return { state: ["all", "working", "waiting", "done", "error", "idle", "offline", "unknown"].includes(saved.state || "") ? saved.state! : "all",
    completed: ["hide", "30", "60", "180", "360", "today", "4320", "all"].includes(saved.completed || "") ? saved.completed! : "60",
    showNames: saved.showNames !== false, showConnections: saved.showConnections !== false };
}
export function incident(links: readonly Relation[], id: string | null) {
  return id ? links.filter(link => link.from === id || link.to === id) : [];
}
export function curve(a: { x: number; y: number }, b: { x: number; y: number }) {
  const mid = (a.y + b.y) / 2;
  return `M ${a.x} ${a.y} C ${a.x} ${mid} ${b.x} ${mid} ${b.x} ${b.y}`;
}
