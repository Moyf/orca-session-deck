// Presentation preferences only. Both editions must decide which controls and signals their host supports.
const MINUTE_WINDOWS = ["30", "60", "180", "360", "4320"];
const TIME_RANGES = ["hide", ...MINUTE_WINDOWS, "today", "all"];
const DEFAULT_TIME_RANGE = "60";

/** Start of the selected window in local time. All and Hidden intentionally have no cutoff. */
export function timeRangeStart(range: string, now: number): number | null {
  if (!Number.isFinite(now)) return null;
  if (range === "today") {
    const start = new Date(now);
    const timestamp = start.setHours(0, 0, 0, 0);
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  return MINUTE_WINDOWS.includes(range) ? now - Number(range) * 60_000 : null;
}

export const DEFAULT_CONTROLS = {
  state: "all", completed: DEFAULT_TIME_RANGE, layout: "flow", sort: "default", showNames: true, showConnections: true,
  hidePausedBots: false, hideSleepingWorkers: false, hideInactiveBots: false,
};
export function readControls(value: unknown): typeof DEFAULT_CONTROLS {
  const saved = value && typeof value === "object" ? value as Partial<typeof DEFAULT_CONTROLS> : {};
  return { state: ["all", "working", "waiting", "done", "error", "idle", "offline", "unknown"].includes(saved.state || "") ? saved.state! : "all",
    completed: typeof saved.completed === "string" && TIME_RANGES.includes(saved.completed) ? saved.completed : DEFAULT_TIME_RANGE,
    layout: saved.layout === "grid" ? "grid" : "flow",
    sort: ["message", "created", "name"].includes(saved.sort || "") ? saved.sort! : "default",
    showNames: saved.showNames !== false, showConnections: saved.showConnections !== false,
    hideInactiveBots: saved.hideInactiveBots === true,
    hidePausedBots: saved.hidePausedBots === true,
    hideSleepingWorkers: saved.hideSleepingWorkers === true,
  };
}
