// `orca plugin check` renders the panel once per scenario, each with the worker on a fresh
// host. Seed what the worker reads so check shows more than the first state.
import { defineCheck, hostError } from "orca/testing";

const capabilities = ["workspace:read", "agent:read", "workspace:write"];
export default defineCheck({
  empty: {
    capabilities,
    results: {
      "workspace.list": { workspaces: [], truncated: false },
      "workspace.readContext": null,
    },
  },
  populated: {
    capabilities,
    results: {
      "workspace.list": {
        workspaces: [
          {
            id: "folder:fixture",
            kind: "folder",
            name: "Sample workspace",
            path: "C:/sample",
            branch: null,
            hostId: "local",
          },
        ],
        truncated: false,
      },
      "workspace.readContext": {
        workspaceId: "folder:fixture",
        displayName: "Sample workspace",
        branch: "",
        terminals: [],
      },
      "agents.list": {
        agents: [
          {
            terminalId: null,
            title: "Sample chat",
            agent: "codex",
            state: "waiting",
            stateStartedAt: Date.now(),
            sessionId: "chat",
          },
          {
            terminalId: "term_fixture",
            title: "Sample terminal",
            agent: "claude",
            state: "working",
            stateStartedAt: Date.now(),
            sessionId: "terminal",
          },
        ],
      },
    },
  },
  offline: {
    capabilities,
    results: {
      "workspace.list": () => {
        throw hostError("unavailable");
      },
    },
  },
});
