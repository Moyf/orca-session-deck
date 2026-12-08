import type { OrcaWorkerApi } from "orca/worker";
import type { Navigation, Session, Snapshot } from "./protocol";
import { cleanTitle, counts, sessionKey, statusOf } from "./model";
import { createLocalRuntime, type LocalRuntime } from "./local-runtime.cjs";

let stop: (() => void) | null = null;
const errorCode = (error: unknown) => {
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" && /^[a-z_]+$/.test(code) ? code : "action_failed";
};
export default function activate(orca: OrcaWorkerApi): void {
  activateWithRuntime(orca, createLocalRuntime());
}
export function activateWithRuntime(orca: OrcaWorkerApi, runtime: LocalRuntime | null): void {
  stop?.();
  let disposed = false;
  let snapshot: Snapshot = {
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
      if (runtime) {
        const result = await runtime.inventory();
        const context = await orca.host.call("workspace.readContext");
        snapshot = { ...result, checkedAt: Date.now(), focusedWorkspaceId: context?.workspaceId || null, error: null };
        return publish();
      }
      const result = await orca.host.call("workspace.list", { includeStatus: true });
      const context = await orca.host.call("workspace.readContext");
      const warnings: string[] = [];
      if (result.truncated || result.statusTruncated)
        warnings.push("Workspace inventory is incomplete; counts are partial.");
      // Prefer the focused workspace, folders (which can contain chats), then live worktrees.
      const score = (workspace: (typeof result.workspaces)[number]) =>
        workspace.id === context?.workspaceId
          ? 4
          : workspace.kind === "folder"
            ? 3
            : ["working", "permission", "active", "done"].includes(workspace.status?.state ?? "")
              ? 2
              : 1;
      const workspaces = [...result.workspaces].sort((a, b) => score(b) - score(a));
      const rows: Session[] = [];
      for (let start = 0; start < workspaces.length; start += 4) {
        const batch = await Promise.all(
          workspaces.slice(start, start + 4).map(async (workspace) => {
            try {
              const { agents } = await orca.host.call("agents.list", { workspaceId: workspace.id });
              return agents.flatMap((agent): Session[] => {
                const sid = agent.sessionId || null;
                const id = sessionKey(workspace.id, agent.terminalId, sid);
                if (!id) {
                  warnings.push(
                    "An agent without a stable session or terminal identity was omitted.",
                  );
                  return [];
                }
                const at = Number(agent.stateStartedAt) || 0;
                const remembered = outcomes.get(id);
                return [
                  {
                    id,
                    source: "orca",
                    workspaceId: workspace.id,
                    workspace: cleanTitle(workspace.name, "Workspace"),
                    branch: workspace.branch,
                    hostId: workspace.hostId,
                    title: cleanTitle(agent.title || agent.task?.title, "Untitled session"),
                    provider: agent.agent || "agent",
                    sessionId: sid,
                    terminalId: agent.terminalId,
                    status: statusOf(
                      agent.state,
                      remembered?.at === at ? remembered.outcome : undefined,
                    ),
                    stateChangedAt: at,
                  },
                ];
              });
            } catch (error) {
              warnings.push(
                `One workspace could not be read (${errorCode(error)}); counts are partial.`,
              );
              return snapshot.sessions
                .filter((row) => row.workspaceId === workspace.id)
                .map((row) => ({ ...row, status: "offline" as const }));
            }
          }),
        );
        rows.push(...batch.flat());
      }
      const ids = new Set(rows.map((row) => row.id));
      for (const id of outcomes.keys()) if (!ids.has(id)) outcomes.delete(id);
      const unique = new Map<string, Session>();
      const ambiguous = new Set<string>();
      for (const row of rows) {
        if (unique.has(row.id)) ambiguous.add(row.id);
        unique.set(row.id, row);
      }
      for (const id of ambiguous) unique.delete(id);
      if (ambiguous.size)
        warnings.push("Ambiguous session identities were omitted; counts are partial.");
      snapshot = {
        sessions: [...unique.values()],
        checkedAt: Date.now(),
        focusedWorkspaceId: context?.workspaceId || null,
        warnings: [...new Set(warnings)],
        error: null,
      };
    } catch (error) {
      snapshot = {
        ...snapshot,
        sessions: snapshot.sessions.map((row) => ({ ...row, status: "offline" })),
        error: `Session inventory unavailable (${errorCode(error)}). Refresh to retry.`,
      };
    }
    return publish();
  }
  let opening: { id: string; controller: AbortController } | null = null;
  orca.panels.handle("deck.get", ({ refresh: force }) =>
    serial(() => (force || !snapshot.checkedAt ? refresh() : Promise.resolve(snapshot))),
  );
  orca.panels.handle("deck.active", async () => {
    if (!runtime || snapshot.error || disposed) return { id: null };
    try {
      const before = await orca.host.call("workspace.readContext");
      if (!before?.workspaceId) return { id: null };
      const id = await runtime.activeSession(before.workspaceId, snapshot.sessions);
      const after = await orca.host.call("workspace.readContext");
      return { id: !disposed && before.workspaceId === after?.workspaceId ? id : null };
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
      if (row.terminalId) {
        const result = await orca.host.call("terminal.focus", { terminalId: row.terminalId }, { signal: navigationSignal });
        if (navigationSignal.aborted || disposed)
          return { ok: false, exact: false, message: "Navigation was superseded by a newer click." };
        return {
          ok: result.focused,
          exact: result.focused,
          message: result.focused
            ? "Orca confirmed focus on the exact terminal."
            : "Orca did not confirm terminal focus; no request was repeated.",
        };
      }
      if (runtime) {
        const answer = await runtime.open(row, navigationSignal);
        // Reconcile independently; the navigation reply must not wait behind a
        // full inventory/roster refresh and outlive the panel request deadline.
        if (!navigationSignal.aborted && !disposed) void serial(refresh).catch(() => undefined);
        return answer;
      }
      const result = await orca.host.call("workspace.open", { workspaceId: row.workspaceId }, { signal: navigationSignal });
      if (navigationSignal.aborted || disposed)
        return { ok: false, exact: false, message: "Navigation was superseded by a newer click." };
      if (!result.opened)
        return { ok: false, exact: false, message: "Orca did not confirm opening the workspace." };
      return {
        ok: true,
        exact: false,
        message:
          "Workspace opened. Select the chat in Orca; the official plugin API cannot focus an exact native or Bot chat.",
      };
    } catch (error) {
      return {
        ok: false,
        exact: false,
        message: `Navigation was not confirmed (${errorCode(error)}); no request was repeated.`,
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
        if (runtime) {
          // A new completion can change the current-turn read mark and lineage.
          // Re-read authority instead of carrying the previous turn's read flag.
          await refresh();
          return;
        }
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
export function deactivate(): void {
  stop?.();
  stop = null;
}
