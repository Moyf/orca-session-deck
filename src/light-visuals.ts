import type { Relation, Session } from "./protocol";

export function lightTitle(row: Session): string {
  return row.botHomeChat && row.botName ? row.botName : row.title;
}

export { DEFAULT_CONTROLS, readControls } from "./filter-settings";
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
