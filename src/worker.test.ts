import { assert, hostError, mockHost, mountWorker, test } from "orca/testing";
import * as implementation from "./worker";
const main = { ...implementation, default: (orca: Parameters<typeof implementation.activateWithRuntime>[0]) => implementation.activateWithRuntime(orca, null) };
import { sessionKey, statusOf, visibleSessions } from "./model";

const workspace = {
  id: "folder:demo",
  kind: "folder",
  name: "Demo",
  path: "C:/demo",
  branch: null,
  hostId: "local",
};
const chat = {
  terminalId: null,
  title: "Sample chat",
  agent: "codex",
  state: "waiting",
  stateStartedAt: 123,
  sessionId: "chat-one",
};
const terminal = {
  ...chat,
  terminalId: "term_example",
  title: "Sample terminal",
  sessionId: "term-session",
  state: "working",
};
const base = {
  "workspace.list": { workspaces: [workspace], truncated: false },
  "workspace.readContext": {
    workspaceId: workspace.id,
    displayName: "Demo",
    branch: "",
    terminals: [],
  },
  "agents.list": { agents: [chat, terminal] },
  "statusBar.update": { ok: true },
  "workspace.open": { opened: true },
  "terminal.focus": { focused: true },
};
const capabilities = ["workspace:read", "agent:read", "workspace:write"];
const events = [
  "agent.status.changed",
  "workspace.changed",
  "workspace.created",
  "workspace.removed",
];

test("status bar omits completed sessions and honors the default-on visibility preference", async () => {
  for (const setting of [undefined, false, true]) {
    const host = mockHost({
      capabilities: [...capabilities, "settings:own"],
      settings: setting === undefined ? {} : { showStatusBar: setting },
      results: { ...base, "agents.list": { agents: [chat, terminal, { ...chat, sessionId: "done", state: "done" }] } },
    });
    const worker = await mountWorker(main, { host, events });
    try {
      const snapshot = await worker.request("deck.get", {});
      const status = host.callsOf("statusBar.update").at(-1) as { text?: string; visible?: boolean } | undefined;
      assert.equal(status?.text, "Sessions 1 working · 1 waiting");
      assert.equal(status?.visible, setting !== false);
      assert.equal(snapshot.sessions.some(row => row.status === "done"), true);
    } finally {
      await worker.deactivate();
    }
  }
});

test("lists nonterminal and terminal rows; exact focus only for terminal", async () => {
  const host = mockHost({ capabilities, results: base });
  const worker = await mountWorker(main, { host, events });
  try {
    const snap = await worker.request("deck.get", {});
    assert.equal(snap.focusedWorkspaceId, workspace.id);
    assert.deepEqual(
      snap.sessions.map((row) => row.status),
      ["waiting", "working"],
    );
    assert.equal(host.callsOf("workspace.open").length, 0);
    assert.equal(host.callsOf("terminal.focus").length, 0);
    assert.equal((await worker.request("deck.open", { id: snap.sessions[0].id })).exact, false);
    assert.deepEqual(host.callsOf("workspace.open").at(-1), { workspaceId: workspace.id });
    assert.equal((await worker.request("deck.open", { id: snap.sessions[1].id })).exact, true);
    assert.deepEqual(host.callsOf("terminal.focus").at(-1), { terminalId: terminal.terminalId });
    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker.deactivate();
  }
});

test("a Bot-shaped chat status event changes only the matching row; reconciliation preserves a matching outcome", async () => {
  const host = mockHost({ capabilities, results: base });
  const worker = await mountWorker(main, { host, events });
  try {
    await worker.request("deck.get", {});
    await worker.emit("agent.status.changed", {
      workspaceId: workspace.id,
      workspaceListId: workspace.id,
      paneKey: "structured-agent-session-chat-one:leaf",
      sessionId: "chat-one",
      state: "done",
      receivedAt: 456,
      mainAgent: { state: "done", outcome: "failure", stateStartedAt: 456 },
    });
    assert.deepEqual(
      (await worker.request("deck.get", {})).sessions.map((row) => row.status),
      ["error", "working"],
    );
    host.respond("agents.list", { agents: [{ ...chat, state: "done", stateStartedAt: 456 }] });
    assert.deepEqual(
      (await worker.request("deck.get", { refresh: true })).sessions.map((row) => row.status),
      ["error"],
    );
    assert.equal(worker.posts.at(-1)?.event, "deck.changed");
  } finally {
    await worker.deactivate();
  }
});

test("revalidates before action; removed and duplicate identities never navigate", async () => {
  const host = mockHost({ capabilities, results: base });
  const worker = await mountWorker(main, { host, events });
  try {
    const snap = await worker.request("deck.get", {});
    host.respond("agents.list", { agents: [chat, chat] });
    assert.equal((await worker.request("deck.open", { id: snap.sessions[0].id })).ok, false);
    assert.equal((await worker.request("deck.open", { id: snap.sessions[1].id })).ok, false);
    assert.equal(host.callsOf("workspace.open").length, 0);
    assert.equal(host.callsOf("terminal.focus").length, 0);
    assert.match((await worker.request("deck.get", {})).warnings.join(), /Ambiguous/);
  } finally {
    await worker.deactivate();
  }
});

test("an unconfirmed terminal focus is not exact and does not fall back", async () => {
  const host = mockHost({
    capabilities,
    results: { ...base, "terminal.focus": { focused: false } },
  });
  const worker = await mountWorker(main, { host, events });
  try {
    const id = sessionKey(workspace.id, terminal.terminalId, terminal.sessionId)!;
    const answer = await worker.request("deck.open", { id });
    assert.equal(answer.ok, false);
    assert.equal(answer.exact, false);
    assert.equal(host.callsOf("terminal.focus").length, 1);
    assert.equal(host.callsOf("workspace.open").length, 0);
  } finally {
    await worker.deactivate();
  }
});

test("missing stable identity omitted; incomplete and offline views are explicit", async () => {
  const host = mockHost({
    capabilities,
    results: {
      ...base,
      "workspace.list": { ...base["workspace.list"], truncated: true },
      "agents.list": { agents: [chat, { ...chat, sessionId: null }] },
    },
  });
  const worker = await mountWorker(main, { host, events });
  try {
    const first = await worker.request("deck.get", {});
    assert.equal(first.sessions.length, 1);
    assert.equal(first.warnings.length, 2);
    host.respond("workspace.list", () => {
      throw hostError("unavailable");
    });
    const second = await worker.request("deck.get", { refresh: true });
    assert.match(second.error || "", /unavailable/);
    assert.equal(second.sessions[0].status, "offline");
    assert.equal(second.checkedAt, first.checkedAt);
  } finally {
    await worker.deactivate();
  }
});

test("ported model preserves status and completed-window boundary semantics", () => {
  assert.deepEqual(
    ["working", "blocked", "waiting", "stopped"].map((state) => statusOf(state)),
    ["working", "waiting", "waiting", "idle"],
  );
  assert.deepEqual(
    ["failure", "cancellation", "unconfirmed"].map((outcome) => statusOf("done", outcome)),
    ["error", "idle", "unknown"],
  );
  const sample = {
    id: "test",
    source: "orca" as const,
    workspaceId: "demo",
    workspace: "Demo",
    hostId: "local",
    title: "Test",
    provider: "codex",
    sessionId: "s",
    terminalId: null,
    status: "done" as const,
  };
  const now = 8_000_000;
  const boundary = { ...sample, stateChangedAt: now - 60 * 60_000 };
  assert.deepEqual(
    visibleSessions([boundary, { ...sample, stateChangedAt: 0 }], "all", "60", now),
    [boundary],
  );
});
