import type { OrcaWorkerApi } from "orca/worker";
import type { DeckAdapter } from "./deck-adapter";
import { deckErrorCode } from "./deck-adapter";
import type { Session } from "./protocol";
import { cleanTitle, sessionKey, statusOf } from "./model";
import { readSessionTimestamps } from "./session-timestamps.cjs";
import { createBotRoster } from "./bot-roster.cjs";

// Static entry: no alternative or configurable transport in the directory edition.
export type WorkspaceLocator = { id: string; kind: "worktree" | "folder"; hostId: string | null; path: string };
export function createDirectoryAdapter(
  orca: OrcaWorkerApi,
  onWorkspaces?: (rows: readonly WorkspaceLocator[]) => void,
  roster = createBotRoster(),
): DeckAdapter {
  return {
    hostApiOnly: true,
    async inventory(snapshot, outcomes) {
      const result = await orca.host.call("workspace.list", { includeStatus: true });
      onWorkspaces?.(result.workspaces.map(({ id, kind, hostId, path }) => ({ id, kind, hostId, path })));
      const context = await orca.host.call("workspace.readContext");
      const warnings: string[] = [];
      let complete = !result.truncated && !result.statusTruncated;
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
              complete = false;
              warnings.push(
                `One workspace could not be read (${deckErrorCode(error)}); counts are partial.`,
              );
              return snapshot.sessions
                .filter((row) => row.workspaceId === workspace.id)
                .map((row) => ({ ...row, createdAt: undefined, lastMessageAt: undefined, status: "offline" as const }));
            }
          }),
        );
        rows.push(...batch.flat());
      }
      const unique = new Map<string, Session>();
      const ambiguous = new Set<string>();
      for (const row of rows) {
        if (unique.has(row.id)) ambiguous.add(row.id);
        unique.set(row.id, row);
      }
      for (const id of ambiguous) unique.delete(id);
      if (ambiguous.size) complete = false;
      if (ambiguous.size)
        warnings.push("Ambiguous session identities were omitted; counts are partial.");
      const [directory, chats] = await Promise.all([roster.fetchRoster(), roster.fetchChats()]);
      if (directory.warning) warnings.push(directory.warning);
      let sessions = readSessionTimestamps([...unique.values()]);
      const mode = orca.grantedCapabilities?.includes("settings:own")
        ? await orca.settings.get("sessionSource").catch(() => "host") : "host";
      if (mode === "cli" && chats) {
        // Task labels are optional; a slow task listing must not block basic lights.
        const [tasks, workspaces] = await Promise.all([
          Promise.race([roster.fetchTasks(), new Promise<null>(resolve => setTimeout(() => resolve(null), 500))]),
          roster.fetchWorkspaces(),
        ]);
        const workspaceMappings = new Map<string, string[]>();
        const listedCounts = new Map<string, number>();
        for (const item of workspaces || []) workspaceMappings.set(item.rawId, [...(workspaceMappings.get(item.rawId) || []), item.listedId]);
        for (const item of workspaces || []) listedCounts.set(item.listedId, (listedCounts.get(item.listedId) || 0) + 1);
        const workspaceCounts = new Map<string, number>();
        for (const workspace of result.workspaces) workspaceCounts.set(workspace.id, (workspaceCounts.get(workspace.id) || 0) + 1);
        const taskMap = new Map<string, typeof tasks>();
        for (const task of tasks || []) {
          const key = JSON.stringify([task.workspaceId, task.sessionId]);
          taskMap.set(key, [...(taskMap.get(key) || []), task]);
        }
        const terminals = sessions.filter(row => row.terminalId !== null);
        const cliSessions: Session[] = chats.flatMap(chat => {
          const mapped = workspaceMappings.get(chat.workspaceId);
          const listedId = mapped?.length === 1 ? mapped[0] : chat.workspaceId;
          const workspace = result.workspaces.find(w => w.id === listedId && w.hostId === "local");
          if (chat.state !== "working" || (mapped && (mapped.length !== 1 || listedCounts.get(listedId) !== 1)) || !workspace || workspaceCounts.get(listedId) !== 1) return [];
          const task = taskMap.get(JSON.stringify([chat.workspaceId, chat.sessionId]));
          const taskTitle = task?.length === 1 ? task[0].title : undefined;
          return [{ id: JSON.stringify(["cli", workspace.id, chat.sessionId]), source: "cli" as const,
            workspaceId: workspace.id, workspace: cleanTitle(workspace.name, "Workspace"), branch: workspace.branch,
            hostId: "local", title: chat.title, taskTitle: taskTitle || undefined, provider: chat.agent,
            sessionId: chat.sessionId, terminalId: null, status: "working" as const, stateChangedAt: 0,
            timeUnknown: true, navigation: "workspace" as const }];
        });
        const skipped = chats.filter(chat => chat.state === "working").length - cliSessions.length;
        if (!cliSessions.length && sessions.some(row => row.terminalId === null)) {
          warnings.push("CLI mode found no matching working chats; showing Host lights instead. CLI covers local working chats only, and tab visibility is not confirmed.");
          return { sessions, complete, focusedWorkspaceId: context?.workspaceId || null,
            warnings: [...new Set(warnings)], botRoster: directory.bots };
        }
        sessions = [...terminals, ...cliSessions];
        if (skipped) warnings.push(`${skipped} CLI working chats omitted: workspace identity unavailable or ambiguous.`);
        if (!tasks) warnings.push("CLI task titles unavailable; showing chat titles.");
        warnings.push("CLI mode: locally reported working chats and Host terminals; other Host chat lights are available in settings. State is last reported; chat focus is not confirmed.");
        return { sessions, complete, focusedWorkspaceId: context?.workspaceId || null,
          warnings: [...new Set(warnings)], botRoster: directory.bots };
      }
      if (mode === "cli" && !chats) warnings.push("CLI working chats unavailable or incomplete; showing Host lights instead.");
      // CLI identities and Host provider session IDs occupy different namespaces on
      // some versions. Enrich only an exact, unique identity; never replace Host rows.
      if (chats) {
        const matches = new Map<string, typeof chats>();
        for (const chat of chats) {
          const key = `${chat.workspaceId}\0${chat.sessionId}`;
          matches.set(key, [...(matches.get(key) || []), chat]);
        }
        sessions = sessions.map(row => {
          if (row.hostId !== "local" || row.terminalId || !row.sessionId) return row;
          const found = matches.get(`${row.workspaceId}\0${row.sessionId}`);
          return found?.length === 1 ? { ...row, title: found[0].title, titleExact: true } : row;
        });
        warnings.push("CLI titles are used only for exact Host identities; other titles may be unavailable.");
      } else warnings.push("Orca CLI unavailable or incomplete; local chats use Host API titles.");
      return {
        sessions,
        complete,
        focusedWorkspaceId: context?.workspaceId || null,
        warnings: [...new Set(warnings)],
        botRoster: directory.bots,
      };
    },
    async openBotChat(botId, chatId, signal, home) {
      const result = await roster.openChat(botId, chatId, signal, home);
      return { ok: result, exact: false, message: result
        ? "Orca accepted the Bot chat open request; tab selection is not confirmed."
        : "Bot chat unavailable or open request failed; nothing was retried." };
    },
    async open(row, signal, stillValid = () => true) {
      const unavailable = { ok: false, exact: false, message: "Session or workspace is no longer available. Refresh before retrying." };
      if (row.hostId !== "local" || signal.aborted || !stillValid()) return unavailable;
      const inventory = await orca.host.call("workspace.list", {}, { signal });
      const matching = inventory.workspaces.filter(w => w.id === row.workspaceId && w.hostId === "local");
      if (inventory.truncated || matching.length !== 1 || signal.aborted || !stillValid()) return unavailable;
      if (row.source === "orca") {
        const listed = await orca.host.call("agents.list", { workspaceId: row.workspaceId }, { signal });
        const matches = listed.agents.filter(a => a.terminalId === row.terminalId && (a.sessionId || null) === row.sessionId);
        if (matches.length !== 1 || signal.aborted || !stillValid()) return unavailable;
      } else if (row.source !== "cli" || row.terminalId || !row.sessionId) return unavailable;
      if (signal.aborted || !stillValid()) return unavailable;
      if (row.terminalId) {
        const result = await orca.host.call("terminal.focus", { terminalId: row.terminalId }, { signal });
        return {
          ok: result.focused,
          exact: result.focused,
          message: result.focused
            ? "Orca confirmed focus on the exact terminal."
            : "Orca did not confirm terminal focus; no request was repeated.",
        };
      }
      const result = await orca.host.call("workspace.open", { workspaceId: row.workspaceId }, { signal });
      if (!result.opened)
        return { ok: false, exact: false, message: "Orca did not confirm opening the workspace." };
      return {
        ok: true,
        exact: false,
        message:
          "Workspace open requested. Select the chat in Orca; the Host API cannot focus an exact chat.",
      };
    },
  };
}
