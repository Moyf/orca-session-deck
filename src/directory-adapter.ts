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
): DeckAdapter {
  const roster = createBotRoster();
  return {
    hostApiOnly: true,
    async inventory(snapshot, outcomes) {
      const result = await orca.host.call("workspace.list", { includeStatus: true });
      onWorkspaces?.(result.workspaces.map(({ id, kind, hostId, path }) => ({ id, kind, hostId, path })));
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
      if (ambiguous.size)
        warnings.push("Ambiguous session identities were omitted; counts are partial.");
      const directory = await roster.fetchRoster();
      if (directory.warning) warnings.push(directory.warning);
      return {
        sessions: readSessionTimestamps([...unique.values()]),
        focusedWorkspaceId: context?.workspaceId || null,
        warnings: [...new Set(warnings)],
        botRoster: directory.bots,
      };
    },
    async open(row, signal) {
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
