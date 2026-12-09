import type { OrcaWorkerApi } from "orca/worker";
import type { Navigation, Snapshot } from "./protocol";
import { counts, statusOf } from "./model";
import { deckErrorCode, type CreateDeckAdapter } from "./deck-adapter";

export function createDeckWorker(createAdapter: CreateDeckAdapter) {
  let stop: (() => void) | null = null;
  function activate(orca: OrcaWorkerApi): void {
    deactivate();
    const adapter = createAdapter(orca);
    let disposed = false;
    let snapshot: Snapshot = {
      hostApiOnly: adapter.hostApiOnly,
      sessions: [],
      checkedAt: 0,
      focusedWorkspaceId: null,
      warnings: [],
      error: null,
    };
    let queue: Promise<unknown> = Promise.resolve();
    const serial = <T>(fn: () => Promise<T>): Promise<T> => {
      const run = queue.then(fn, fn);
      queue = run.catch(() => undefined);
      return run;
    };
    const outcomes = new Map<string, { at: number; outcome?: string }>();
    const subscriptions: { dispose(): void }[] = [];
    async function updateStatusBar() {
      const visible = orca.grantedCapabilities.includes("settings:own")
        ? (await orca.settings.get("showStatusBar").catch(() => undefined)) !== false
        : true;
      if (disposed) return;
      const c = counts(snapshot.sessions);
      try {
        await orca.host.call("statusBar.update", {
          id: "sessions",
          text: snapshot.error
            ? "Sessions offline"
            : `Sessions ${c.working} working${c.waiting ? ` · ${c.waiting} waiting` : ""}${c.error ? ` · ${c.error} error` : ""}`,
          tone: snapshot.error
            ? "danger"
            : c.waiting
              ? "warning"
              : c.error
                ? "danger"
                : c.working
                  ? "accent"
                  : "neutral",
          tooltip: "Session Deck — Orca state, not a review queue; toggle the right sidebar",
          visible,
        });
      } catch {
        /* A headless host may have no status bar. */
      }
    }
    async function publish() {
      if (disposed) return snapshot;
      await updateStatusBar();
      if (!disposed) orca.panels.post("deck.changed", snapshot);
      return snapshot;
    }
    async function refresh(): Promise<Snapshot> {
      try {
        const inventory = await adapter.inventory(snapshot, outcomes);
        const ids = new Set(inventory.sessions.map(row => row.id));
        for (const id of outcomes.keys()) if (!ids.has(id)) outcomes.delete(id);
        snapshot = { ...inventory, hostApiOnly: adapter.hostApiOnly, checkedAt: Date.now(), error: null };
      } catch (error) {
        snapshot = {
          ...snapshot,
          sessions: snapshot.sessions.map((row) => ({ ...row, createdAt: undefined, lastMessageAt: undefined, status: "offline" })),
          error: `Session inventory unavailable (${deckErrorCode(error)}). Refresh to retry.`,
        };
      }
      return publish();
    }
    let opening: { id: string; controller: AbortController } | null = null;
    orca.panels.handle("deck.get", ({ refresh: force }) =>
      serial(() => (force || !snapshot.checkedAt ? refresh() : Promise.resolve(snapshot))),
    );
    orca.panels.handle("deck.active", async () => {
      if (disposed || snapshot.error || !adapter.active) return { id: null };
      const before = snapshot;
      try {
        const id = await adapter.active(before);
        return { id: !disposed && before === snapshot && id && before.sessions.some(row => row.id === id) ? id : null };
      } catch {
        return { id: null };
      }
    });
    orca.panels.handle("deck.open", async ({ id }, { signal }): Promise<Navigation> => {
      if (opening?.id === id)
        return {
          ok: false,
          exact: false,
          message: "Navigation is already pending; no duplicate request sent.",
        };
      opening?.controller.abort();
      const request = { id, controller: new AbortController() };
      opening = request;
      const cancel = () => request.controller.abort();
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
      const navigationSignal = request.controller.signal;
      try {
        const fresh = await serial(refresh);
        const row = fresh.sessions.find((candidate) => candidate.id === id);
        if (navigationSignal.aborted || disposed)
          return { ok: false, exact: false, message: "Navigation cancelled before switching." };
        if (!row || row.status === "offline" || fresh.error)
          return {
            ok: false,
            exact: false,
            message: "Session is missing or offline. Refresh before retrying.",
          };
        const result = await adapter.open(row, navigationSignal);
        if (navigationSignal.aborted || disposed)
          return { ok: false, exact: false, message: "Navigation was superseded by a newer click." };
        return result;
      } catch (error) {
        return {
          ok: false,
          exact: false,
          message: `Navigation was not confirmed (${deckErrorCode(error)}); no request was repeated.`,
        };
      } finally {
        signal.removeEventListener("abort", cancel);
        if (opening === request) opening = null;
      }
    });
    orca.commands.register("refresh", () =>
      serial(refresh).then((value) => value.error || "Session Deck refreshed."),
    );
    subscriptions.push(
      orca.events.on("agent.status.changed", (event) =>
        serial(async () => {
          const matches = snapshot.sessions.filter(
            (row) =>
              (event.workspaceListId ? row.workspaceId === event.workspaceListId : true) &&
              (event.terminalId
                ? row.terminalId === event.terminalId
                : Boolean(event.sessionId && row.sessionId === event.sessionId)),
          );
          if (matches.length !== 1) {
            await refresh();
            return;
          }
          const row = matches[0];
          const at = event.mainAgent?.stateStartedAt || event.receivedAt;
          if (at < row.stateChangedAt) return;
          outcomes.set(row.id, { at, outcome: event.mainAgent?.outcome });
          snapshot = {
            ...snapshot,
            sessions: snapshot.sessions.map((candidate) =>
              candidate.id === row.id
                ? {
                    ...candidate,
                    status: statusOf(event.state, event.mainAgent?.outcome),
                    stateChangedAt: at,
                  }
                : candidate,
            ),
          };
          await publish();
        }),
      ),
    );
    let timer: ReturnType<typeof setTimeout> | null = null;
    let scheduled = false;
    function scheduleRefresh() {
      if (disposed || timer || scheduled) return;
      timer = setTimeout(() => {
        timer = null;
        scheduled = true;
        void serial(async () => {
          scheduled = false;
          if (!disposed) await refresh();
        }).catch(() => orca.log("Session Deck reconciliation failed."));
      }, 300);
    }
    for (const event of ["workspace.changed", "workspace.created", "workspace.removed"] as const) {
      subscriptions.push(orca.events.on(event, scheduleRefresh));
    }
    if (orca.grantedCapabilities.includes("settings:own")) {
      subscriptions.push(orca.settings.onDidChange(({ key }) => {
        if (key === "showStatusBar") void serial(updateStatusBar);
      }));
    }
    // Repair missed events/closed tabs. This is not a UI clock timer.
    const interval = setInterval(scheduleRefresh, 30_000);
    scheduleRefresh();
    stop = () => {
      disposed = true;
      opening?.controller.abort();
      clearInterval(interval);
      if (timer) clearTimeout(timer);
      subscriptions.forEach((sub) => sub.dispose());
    };
  }
  function deactivate(): void {
    stop?.();
    stop = null;
  }
  return { activate, deactivate };
}
