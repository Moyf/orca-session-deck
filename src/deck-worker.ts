import type { OrcaWorkerApi } from "orca/worker";
import type { Navigation, Session, Snapshot } from "./protocol";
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
    let lastGood: Snapshot | null = null;
    let queue: Promise<unknown> = Promise.resolve();
    const serial = <T>(fn: () => Promise<T>): Promise<T> => {
      const run = queue.then(fn, fn);
      queue = run.catch(() => undefined);
      return run;
    };
    const outcomes = new Map<string, { at: number; outcome?: string }>();
    // Ephemeral, per-worker markers keyed by a stable row and an observed turn. Never
    // seed from a completed inventory row or write host read/unread markers.
    const pending = new Map<string, number>();
    function withReview(row: Session): Session {
      const turn = pending.get(row.id);
      const marked = turn !== undefined && row.status === "done" && row.stateChangedAt === turn;
      if (!marked && !row.needsReview && row.reviewTurn === undefined) return row;
      return { ...row, needsReview: marked, reviewTurn: marked ? turn : undefined };
    }
    function acknowledge(id: string, turn: number | undefined): boolean {
      if (disposed || snapshot.error || turn === undefined || pending.get(id) !== turn) return false;
      const row = snapshot.sessions.find(item => item.id === id);
      if (!row?.needsReview || row.reviewTurn !== turn) return false;
      pending.delete(id);
      snapshot = { ...snapshot, sessions: snapshot.sessions.map(item => item.id === id ? withReview(item) : item) };
      return true;
    }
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
          tooltip: "Session Deck — Orca session counts; toggle the right sidebar",
          visible,
        });
      } catch {
        /* A headless host may have no status bar. */
      }
    }
    async function publish() {
      if (disposed) return snapshot;
      if (!snapshot.error && snapshot.complete !== false) lastGood = snapshot;
      await updateStatusBar();
      if (!disposed) orca.panels.post("deck.changed", snapshot);
      return snapshot;
    }
    async function refresh(): Promise<Snapshot> {
      try {
        const inventory = await adapter.inventory(snapshot, outcomes);
        const rowsById = new Map(inventory.sessions.map(row => [row.id, row]));
        for (const id of outcomes.keys()) if (!rowsById.has(id)) outcomes.delete(id);
        for (const [id, turn] of pending) {
          const row = rowsById.get(id);
          // A failed/partial read is not an acknowledgement. Reconnect can show the
          // same turn again, never create marks from an inventory or transfer to a new turn.
          if (!row ? !inventory.warnings.length : row.status !== "offline" &&
              (row.stateChangedAt > turn || (row.stateChangedAt === turn && row.status !== "done")))
            pending.delete(id);
        }
        snapshot = { ...inventory, sessions: inventory.sessions.map(withReview),
          hostApiOnly: adapter.hostApiOnly, checkedAt: Date.now(), error: null };

      } catch (error) {
        snapshot = {
          ...snapshot,
          sessions: snapshot.sessions.map((row) => ({ ...row, needsReview: false, reviewTurn: undefined, createdAt: undefined, lastMessageAt: undefined, status: "offline" })),
          error: `Session inventory unavailable (${deckErrorCode(error)}). Refresh to retry.`,
        };
      }
      return publish();
    }
    let scheduledRefresh: Promise<Snapshot> | null = null;
    function requestRefresh(): Promise<Snapshot> {
      if (scheduledRefresh) return scheduledRefresh;
      const pendingRefresh = serial(refresh);
      scheduledRefresh = pendingRefresh;
      void pendingRefresh.finally(() => { if (scheduledRefresh === pendingRefresh) scheduledRefresh = null; });
      return pendingRefresh;
    }
    let opening: { id: string; controller: AbortController } | null = null;
    orca.panels.handle("deck.peek", () => lastGood);
    orca.panels.handle("deck.get", ({ refresh: force }) => {
      if ((force || !snapshot.checkedAt) && timer) { clearTimeout(timer); timer = null; }
      return force || !snapshot.checkedAt ? requestRefresh() : serial(() => Promise.resolve(snapshot));
    });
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
    orca.panels.handle("deck.ack", ({ id, reviewTurn }) => serial(async () => {
      const acknowledged = acknowledge(id, reviewTurn);
      if (acknowledged) await publish();
      return { acknowledged };
    }));
    orca.panels.handle("deck.openBotChat", async ({ botId, chatId, home }, { signal }): Promise<Navigation> => {
      if (disposed || !adapter.openBotChat || signal.aborted) return { ok: false, exact: false, message: "Bot chat unavailable." };
      return adapter.openBotChat(botId, chatId, signal, home === true);
    });
    orca.panels.handle("deck.open", async ({ id, reviewTurn }, { signal }): Promise<Navigation> => {
      if (opening?.id === id)
        return {
          ok: false,
          exact: false,
          message: "Navigation is already pending; no duplicate request sent.",
        };
      opening?.controller.abort();
      const request = { id, controller: new AbortController() };
      opening = request;
      const timeout = setTimeout(() => request.controller.abort(), 10000);
      const cancel = () => request.controller.abort();
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
      const navigationSignal = request.controller.signal;
      try {
        const fresh = snapshot;
        const matches = fresh.sessions.filter((candidate) => candidate.id === id);
        const row = matches.length === 1 ? matches[0] : null;
        if (navigationSignal.aborted || disposed)
          return { ok: false, exact: false, message: "Navigation cancelled before switching." };
        if (!row || row.status === "offline" || fresh.error || fresh.complete === false || !fresh.checkedAt || Date.now() - fresh.checkedAt > 120000)
          return {
            ok: false,
            exact: false,
            message: "Session is missing or offline. Refresh before retrying.",
          };
        const stillValid = () => {
          if (disposed || navigationSignal.aborted || snapshot.error || snapshot.complete === false || Date.now() - snapshot.checkedAt > 120000) return false;
          const current = snapshot.sessions.filter(candidate => candidate.id === id);
          return current.length === 1 && current[0].status !== "offline" && current[0].source === row.source && current[0].workspaceId === row.workspaceId && current[0].hostId === row.hostId && current[0].sessionId === row.sessionId && current[0].terminalId === row.terminalId;
        };
        const result = await adapter.open(row, navigationSignal, stillValid);
        if (navigationSignal.aborted || disposed)
          return { ok: false, exact: false, message: "Navigation was superseded by a newer click." };
        if (result.ok && result.exact && !scheduledRefresh && reviewTurn !== undefined && row.reviewTurn === reviewTurn &&
            !navigationSignal.aborted && acknowledge(id, reviewTurn)) void publish();
        return result;
      } catch (error) {
        return {
          ok: false,
          exact: false,
          message: `Navigation was not confirmed (${deckErrorCode(error)}); no request was repeated.`,
        };
      } finally {
        clearTimeout(timeout);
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
              row.source !== "cli" &&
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
          const priorEvent = outcomes.get(row.id);
          if (at < row.stateChangedAt || (priorEvent && priorEvent.at > at)) return;
          const status = statusOf(event.state, event.mainAgent?.outcome);
          const sourceWorkspace = event.workspaceListId || event.workspaceId;
          if (status === "done" && (row.status === "working" || row.status === "waiting") &&
              !snapshot.error && sourceWorkspace === row.workspaceId && at > row.stateChangedAt &&
              (!priorEvent || priorEvent.at < at) && Number.isSafeInteger(at) && at > 0) {
            pending.set(row.id, at);
          } else if (status !== "done") {
            pending.delete(row.id);
          }
          outcomes.set(row.id, { at, outcome: event.mainAgent?.outcome });
          snapshot = {
            ...snapshot,
            sessions: snapshot.sessions.map((candidate) =>
              candidate.id === row.id
                ? withReview({ ...candidate, status, stateChangedAt: at })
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
        void requestRefresh().catch(() => orca.log("Session Deck reconciliation failed.")).finally(() => { scheduled = false; });
      }, 300);
    }
    for (const event of ["workspace.changed", "workspace.created", "workspace.removed"] as const) {
      subscriptions.push(orca.events.on(event, scheduleRefresh));
    }
    if (orca.grantedCapabilities.includes("settings:own")) {
      subscriptions.push(orca.settings.onDidChange(({ key }) => {
        if (key === "showStatusBar") void serial(updateStatusBar);
        if (key === "sessionSource") scheduleRefresh();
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
