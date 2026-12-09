import { assert, hostError, mockHost, mountWorker, test } from "orca/testing";
import * as main from "./worker";
import { sessionKey, statusOf, visibleSessions } from "./model";
import type { Session } from "./protocol";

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

test("superseded chat fallback does not confirm navigation or change read state", async () => {
  const pending: (() => void)[] = [];
  const chats = [chat, { ...chat, sessionId: "chat-two" }];
  type Result = { opened: true };
  const open = () => new Promise<Result>(resolve => pending.push(() => resolve({ opened: true })));
  const host = mockHost({ capabilities, results: { ...base, "agents.list": { agents: chats }, "workspace.open": open } });
  const worker = await mountWorker(main, { host, events });
  const waitForPending = async (size: number) => {
    for (let i = 0; i < 100 && pending.length < size; i++) await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(pending.length, size);
  };
  try {
    const rows = (await worker.request("deck.get", {})).sessions;
    const first = worker.request("deck.open", { id: rows[0].id });
    await waitForPending(1);
    const duplicate = worker.request("deck.open", { id: rows[0].id });
    const second = worker.request("deck.open", { id: rows[1].id });
    await waitForPending(2);
    pending[0]();
    pending[1]();
    assert.equal((await duplicate).ok, false);
    assert.equal((await first).ok, false);
    const fallback = await second;
    assert.equal(fallback.ok, true);
    assert.equal(fallback.exact, false);
    assert.equal(host.callsOf("workspace.open").length, 2);
    assert.equal((await worker.request("deck.get", {})).sessions.every(row => row.unread === undefined), true);
    assert.deepEqual(worker.refusals, []);
  } finally {
    pending.forEach(resolve => resolve());
    await worker.deactivate();
  }
});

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

test("status bar hides zero waiting without leaving a separator", async () => {
  for (const [agents, expected] of [
    [[], "Sessions 0 working"],
    [[terminal], "Sessions 1 working"],
    [[chat, terminal], "Sessions 1 working · 1 waiting"],
  ] as const) {
    const host = mockHost({ capabilities, results: { ...base, "agents.list": { agents: [...agents] } } });
    const worker = await mountWorker(main, { host, events });
    try {
      await worker.request("deck.get", {});
      const status = host.callsOf("statusBar.update").at(-1) as { text?: string } | undefined;
      assert.equal(status?.text, expected);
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
    assert.equal(snap.hostApiOnly, true);
    assert.deepEqual(await worker.request("deck.active", {}), { id: null });
    assert.equal(snap.sessions.every(row => row.unread === undefined), true);
    assert.deepEqual(
      snap.sessions.map((row) => row.status),
      ["waiting", "working"],
    );
    assert.equal(host.callsOf("workspace.open").length, 0);
    assert.equal(host.callsOf("terminal.focus").length, 0);
    const fallback = await worker.request("deck.open", { id: snap.sessions[0].id });
    assert.equal(fallback.ok, true);
    assert.equal(fallback.exact, false);
    assert.match(fallback.message, /Select the chat in Orca/);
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
    assert.ok(first.warnings.some((warning) => warning.includes("inventory is incomplete")));
    assert.ok(first.warnings.some((warning) => warning.includes("without a stable session")));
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

test("local timestamp exception projects dates only for official, matching nonterminal sessions", async () => {
  const { withTimestampFixture } = await import("../tests/timestamp-fixture.cjs");
  await withTimestampFixture(async () => {
    const extras = ["wrong-workspace", "other-host", "wsl-chat", "empty-chat", "mismatched-journal", "shared-provider-session", "wrong-provider", "bare-canonical"];
    const agents = [chat, terminal, ...extras.map(sessionId => ({ ...chat, sessionId }))];
    const host = mockHost({ capabilities, results: { ...base, "agents.list": { agents } } });
    const worker = await mountWorker(main, { host, events });
    try {
      const snap = await worker.request("deck.get", {});
      const get = (id: string) => snap.sessions.find(row => row.sessionId === id);
      assert.equal(snap.error, null);
      assert.equal(snap.sessions.length, agents.length);
      assert.equal(get("chat-one")?.createdAt, 101);
      assert.equal(get("chat-one")?.lastMessageAt, 303);
      assert.equal(get("empty-chat")?.createdAt, 101);
      assert.equal(get("empty-chat")?.lastMessageAt, undefined);
      for (const id of ["term-session", "wrong-workspace", "other-host", "wsl-chat", "mismatched-journal", "shared-provider-session", "wrong-provider", "bare-canonical"])
        assert.equal(get(id)?.createdAt, undefined);
      assert.equal(get("unlisted-chat"), undefined);
      assert.equal(JSON.stringify(snap).includes("NEVER_RETURN_THIS"), false);
      assert.equal(snap.sessions.some(row => row.unread !== undefined), false);
      assert.deepEqual(await worker.request("deck.active", {}), { id: null });
      assert.deepEqual(worker.refusals, []);
    } finally { await worker.deactivate(); }
  });
});

test("observed completion reminders are local, per turn, and never seeded from inventory", async () => {
  const done = (at: number) => ({ ...chat, state: "done", stateStartedAt: at });
  const host = mockHost({ capabilities, results: { ...base, "agents.list": { agents: [done(100)] } } });
  const worker = await mountWorker(main, { host, events });
  const emit = (state: "working" | "done", at: number) => worker.emit("agent.status.changed", {
    workspaceId: workspace.id, workspaceListId: workspace.id, paneKey: "chat-one:leaf",
    sessionId: chat.sessionId, state, receivedAt: at, mainAgent: { state, stateStartedAt: at },
  });
  const current = async () => (await worker.request("deck.get", {})).sessions[0];
  try {
    const initial = await current();
    assert.equal(!!initial.needsReview, false);
    await emit("done", 100); // duplicate/replay does not turn old inventory into reminders
    assert.equal(!!(await current()).needsReview, false);
    await emit("working", 200);
    await emit("done", 300);
    host.respond("agents.list", { agents: [done(300)] });
    const pending = await current();
    assert.equal(pending.needsReview, true);
    assert.equal(pending.reviewTurn, 300);
    assert.equal(pending.unread, undefined);
    assert.equal((await worker.request("deck.open", { id: pending.id, reviewTurn: 300 })).exact, false);
    assert.equal((await current()).needsReview, true);
    host.respond("agents.list", () => { throw hostError("unavailable"); });
    const offline = (await worker.request("deck.get", { refresh: true })).sessions[0];
    assert.equal(offline.status, "offline");
    assert.equal((await worker.request("deck.ack", { id: pending.id, reviewTurn: 300 })).acknowledged, false);
    host.respond("agents.list", { agents: [done(300)] });
    assert.equal((await worker.request("deck.get", { refresh: true })).sessions[0].needsReview, true);
    await emit("working", 400);
    await emit("done", 500);
    await emit("done", 300);
    assert.equal((await worker.request("deck.ack", { id: pending.id, reviewTurn: 300 })).acknowledged, false);
    assert.equal((await current()).reviewTurn, 500);
    assert.equal((await worker.request("deck.ack", { id: pending.id, reviewTurn: 500 })).acknowledged, true);
    await emit("done", 500);
    assert.equal(!!(await current()).needsReview, false);
    assert.equal((await current()).unread, undefined);
  } finally { await worker.deactivate(); }
});

test("a newer completion survives an exact navigation for the previous turn", async () => {
  let finish: (() => void) | undefined;
  let started: () => void = () => {};
  const waiting = new Promise<void>(resolve => { started = resolve; });
  const host = mockHost({ capabilities, results: { ...base, "agents.list": { agents: [terminal] },
    "terminal.focus": () => new Promise(resolve => { finish=()=>resolve({ focused:true }); started(); }) } });
  const worker = await mountWorker(main, { host, events });
  const emit = (state: "working" | "done", at: number) => worker.emit("agent.status.changed", {
    workspaceId: workspace.id, workspaceListId: workspace.id, paneKey: "term:leaf", terminalId: terminal.terminalId,
    sessionId: terminal.sessionId, state, receivedAt: at, mainAgent: { state, stateStartedAt: at },
  });
  const current = async () => (await worker.request("deck.get", {})).sessions[0];
  try {
    const id = (await current()).id;
    await emit("done", 200);
    host.respond("agents.list", { agents: [{ ...terminal, state: "done", stateStartedAt: 200 }] });
    const first = worker.request("deck.open", { id, reviewTurn: 200 });
    await waiting;
    // The SDK waits for *all* host calls on each emit. Queue the later events
    // while focus is held, wait for their visible snapshot, then release the host.
    const later = [emit("working", 300), emit("done", 400)];
    for (let n = 0; n < 100 && !worker.posts.some(p => p.event === "deck.changed" &&
      (p.payload as { sessions: Session[] }).sessions.some(r => r.reviewTurn === 400)); n++)
      await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(worker.posts.some(p => (p.payload as { sessions: Session[] }).sessions.some(r => r.reviewTurn === 400)), true);
    finish!();
    await Promise.all(later);
    assert.equal((await first).exact, true);
    assert.equal((await current()).reviewTurn, 400);
    host.respond("agents.list", { agents: [{ ...terminal, state: "done", stateStartedAt: 400 }] });
    host.respond("terminal.focus", { focused: false });
    assert.equal((await worker.request("deck.open", { id, reviewTurn: 400 })).ok, false);
    assert.equal((await current()).needsReview, true);
    host.respond("terminal.focus", { focused: true });
    assert.equal((await worker.request("deck.open", { id, reviewTurn: 400 })).exact, true);
    assert.equal(!!(await current()).needsReview, false);
    assert.equal((await current()).unread, undefined);
  } finally { finish?.(); await worker.deactivate(); }
});
