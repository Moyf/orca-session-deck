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

test("workspace open reports acceptance without claiming the chat, and preserves a host error code", async () => {
  const host = mockHost({capabilities, results:{...base,"agents.list":{agents:[chat]}}});
  const worker = await mountWorker(main,{host,events});
  try {
    const row=(await worker.request("deck.get",{})).sessions[0];
    const opened=await worker.request("deck.open",{id:row.id});
    assert.equal(opened.ok,true); assert.equal(opened.exact,false); assert.match(opened.message,/Select the chat/);
    host.respond("workspace.open",()=>{throw hostError("unavailable")});
    const failed=await worker.request("deck.open",{id:row.id});
    assert.equal(failed.ok,false); assert.equal(failed.exact,false); assert.match(failed.message,/unavailable/);
  } finally { await worker.deactivate(); }
});

test("Bot Home request does not wait behind a slow inventory refresh", async () => {
  const {createDeckWorker}=await import("./deck-worker");
  let release: (() => void) | undefined;
  const implementation=createDeckWorker(() => ({hostApiOnly:true as const,
    inventory: async () => { await new Promise<void>(resolve=>{release=resolve}); return {sessions:[],warnings:[],focusedWorkspaceId:null}; },
    open: async()=>({ok:false,exact:false,message:"unused"}),
    openBotChat: async()=>({ok:true,exact:false,message:"accepted"})}));
  const host=mockHost({capabilities,results:base});
  const worker=await mountWorker({default:implementation.activate,deactivate:implementation.deactivate},{host,events});
  try {
    const refreshing=worker.request("deck.get",{refresh:true});
    for(let i=0;i<100 && !release;i++) await new Promise(resolve=>setTimeout(resolve,0));
    assert.ok(release);
    const result=await Promise.race([worker.request("deck.openBotChat",{botId:"bot",home:true}),new Promise<never>((_,reject)=>setTimeout(()=>reject(Error("blocked by inventory")),1000))]);
    assert.equal(result.ok,true); assert.equal(result.exact,false);
    release?.(); await refreshing;
  } finally {release?.(); await worker.deactivate();}
});

test("a slow refresh does not block known or unknown clicks", async () => {
  const {createDeckWorker}=await import("./deck-worker");
  let release: (() => void) | undefined;
  let calls=0;
  const row: Session = {id:"stable",source:"cli",workspaceId:"folder:demo",workspace:"Demo",hostId:"local",title:"Chat",provider:"test",sessionId:"session",terminalId:null,status:"working",stateChangedAt:0};
  const implementation=createDeckWorker(() => ({hostApiOnly:true as const,
    inventory: async () => { if (++calls > 1) await new Promise<void>(resolve=>{release=resolve}); return {sessions:[row],warnings:[],focusedWorkspaceId:null,complete:true}; },
    open: async (_row, _signal, valid) => ({ok:!!valid?.(),exact:false,message:"accepted"})}));
  const worker=await mountWorker({default:implementation.activate,deactivate:implementation.deactivate},{host:mockHost({capabilities,results:base}),events});
  try {
    await worker.request("deck.get",{});
    const pending=worker.request("deck.get",{refresh:true});
    for(let i=0;i<100 && !release;i++) await new Promise(resolve=>setTimeout(resolve,0));
    assert.ok(release);
    const bounded = <T>(p: Promise<T>) => Promise.race([p,new Promise<never>((_,reject)=>setTimeout(()=>reject(Error("blocked by refresh")),1000))]);
    assert.equal((await bounded(worker.request("deck.open",{id:"missing"}))).ok,false);
    assert.equal((await bounded(worker.request("deck.open",{id:"stable"}))).ok,true);
    release?.(); await pending;
  } finally {release?.(); await worker.deactivate();}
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
    await worker.request("deck.get", {});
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

test("CLI never replaces Host rows or transfers status across identities", async () => {
  const { createDirectoryAdapter } = await import("./directory-adapter");
  const host = { call: async (method: string) => {
    if (method === "workspace.list") return { workspaces: [workspace], truncated: false };
    if (method === "workspace.readContext") return base["workspace.readContext"];
    if (method === "agents.list") return { agents: [chat, terminal] };
    throw Error(method);
  } };
  const roster = { fetchRoster: async () => ({ bots: [], warning: null }),
    fetchChats: async () => [{workspaceId:workspace.id,sessionId:"different",title:"CLI title",state:"done",agent:"codex"}],
    openChat: async () => false };
  const adapter = createDirectoryAdapter({host} as any, undefined, roster as any);
  const previous = {sessions:[],checkedAt:0,focusedWorkspaceId:null,warnings:[],error:null};
  const snap = await adapter.inventory(previous, new Map());
  assert.equal(snap.sessions.length, 2);
  assert.equal(snap.sessions.find(row => row.sessionId === chat.sessionId)?.status, "waiting");
  assert.equal(snap.sessions.some(row => row.title === "CLI title"), false);
  roster.fetchChats = async () => [{workspaceId:workspace.id,sessionId:chat.sessionId,title:"Exact title",state:"done",agent:"codex"}];
  const exact = await adapter.inventory(previous, new Map());
  assert.equal(exact.sessions.find(row => row.sessionId === chat.sessionId)?.title, "Exact title");
  assert.equal(exact.sessions.find(row => row.sessionId === chat.sessionId)?.status, "waiting");
});

test("CLI working lights use exact workspace and unique task identity, and fall back to Host", async () => {
  const { createDirectoryAdapter } = await import("./directory-adapter");
  const other = { ...workspace, id: "other-workspace", name: workspace.name };
  const host = { call: async (method: string) => {
    if (method === "workspace.list") return { workspaces: [workspace, other], truncated: false };
    if (method === "workspace.readContext") return base["workspace.readContext"];
    if (method === "agents.list") return { agents: [chat, terminal] };
    if (method === "terminal.focus") return { focused: true };
    throw Error(method);
  } };
  let available = true;
  const roster = { fetchRoster: async () => ({ bots: [{id:"bot",name:"Bot",chats:[]}], warning: null }),
    fetchChats: async () => available ? [
      { workspaceId: "raw-worktree", sessionId: "orca-1", title: "Same", state: "working", agent: "codex" },
      { workspaceId: other.id, sessionId: "orca-2", title: "Same", state: "working", agent: "codex" },
      { workspaceId: workspace.id, sessionId: "orca-3", title: "Old", state: "done", agent: "codex" },
    ] : null,
    fetchTasks: async () => [
      { workspaceId: "raw-worktree", sessionId: "orca-1", title: "Task" },
      { workspaceId: other.id, sessionId: "orca-2", title: "A" },
      { workspaceId: other.id, sessionId: "orca-2", title: "B" },
    ], fetchWorkspaces: async () => [{rawId:"raw-worktree",listedId:workspace.id},{rawId:other.id,listedId:other.id}], openChat: async () => true };
  const adapter = createDirectoryAdapter({host, grantedCapabilities: ["settings:own"], settings: {get: async () => "cli"}} as any, undefined, roster as any);
  const previous = {sessions:[],checkedAt:0,focusedWorkspaceId:null,warnings:[],error:null};
  const live = await adapter.inventory(previous, new Map());
  const cli = live.sessions.filter(row => row.source === "cli");
  const terminals = live.sessions.filter(row => row.terminalId !== null);
  assert.equal(cli.length, 2);
  assert.equal(terminals.length, 2);
  assert.equal((await adapter.open(terminals[0], new AbortController().signal)).exact, true);
  assert.equal(live.botRoster?.length, 1);
  assert.equal((await adapter.openBotChat!("bot", "chat", new AbortController().signal)).ok, true);
  assert.equal(cli[0].title, "Same");
  assert.equal(cli[0].taskTitle, "Task");
  assert.equal(cli[1].title, "Same");
  assert.equal(cli[1].taskTitle, undefined);
  assert.notEqual(cli[0].id, cli[1].id);
  roster.fetchWorkspaces = async () => [{rawId:"raw-worktree",listedId:workspace.id},{rawId:"other-raw",listedId:workspace.id}];
  const collision = await adapter.inventory(previous, new Map());
  assert.ok(!collision.sessions.some(row => row.source === "cli" && row.sessionId === "orca-1"));
  roster.fetchChats = async () => [];
  const empty = await adapter.inventory(previous, new Map());
  assert.ok(empty.sessions.some(row => row.source === "orca" && row.terminalId === null));
  assert.ok(empty.warnings.some(warning => warning.includes("no matching working chats") && warning.includes("Host lights")));
  roster.fetchChats = async () => null;
  available = false;
  const fallback = await adapter.inventory(previous, new Map());
  assert.ok(fallback.sessions.every(row => row.source === "orca"));
  assert.ok(fallback.warnings.some(warning => warning.includes("showing Host")));
  roster.fetchChats = async () => [{workspaceId: "raw-worktree", sessionId: "orca-1", title: "Same", state: "working", agent: "codex"}];
  roster.fetchWorkspaces = async () => [{rawId:"raw-worktree",listedId:workspace.id}];
  roster.fetchTasks = async () => new Promise(() => {});
  const slowTask = await Promise.race([adapter.inventory(previous, new Map()), new Promise<never>((_, reject) => setTimeout(() => reject(Error("optional task blocked inventory")), 2000))]);
  assert.equal(slowTask.sessions.filter(row => row.source === "cli").length, 1);
  assert.ok(slowTask.warnings.some(warning => warning.includes("task titles unavailable")));
});

test("peek retains failed and incomplete results but clears on confirmed empty", async () => {
  const { createDeckWorker } = await import("./deck-worker");
  let mode = "ok"; let release: (() => void) | undefined;
  const row: Session = {id:"fixture",source:"orca",workspaceId:workspace.id,workspace:"Demo",hostId:"local",title:"Cached",provider:"codex",sessionId:"s",terminalId:null,status:"working",stateChangedAt:1};
  const implementation = createDeckWorker(() => ({ hostApiOnly:true as const,
    inventory: async () => { if (mode === "pending") await new Promise<void>(resolve => { release=resolve; });
      if (mode === "fail") throw Error("offline");
      return { sessions: mode === "empty" || mode === "partial" ? [] : [row], complete: mode !== "partial", focusedWorkspaceId:null, warnings:[] }; },
    open: async () => ({ok:false,exact:false,message:"no"}) }));
  const worker = await mountWorker({default:implementation.activate,deactivate:implementation.deactivate}, {host:mockHost({capabilities,results:base}), events});
  try {
    assert.equal(await worker.request("deck.peek", {}),null);
    await worker.request("deck.get", {});
    assert.equal((await worker.request("deck.peek", {}))!.sessions[0].title,"Cached");
    mode="pending"; const pending = worker.request("deck.get", {refresh:true});
    for (let i=0;i<100 && !release;i++) await new Promise(resolve => setTimeout(resolve,0));
    assert.equal((await worker.request("deck.peek", {}))!.sessions[0].title,"Cached");
    release!(); await pending;
    mode="partial"; await worker.request("deck.get", {refresh:true});
    assert.equal((await worker.request("deck.peek", {}))!.sessions[0].title,"Cached");
    mode="fail"; await worker.request("deck.get", {refresh:true});
    assert.equal((await worker.request("deck.peek", {}))!.sessions[0].title,"Cached");
    mode="empty"; await worker.request("deck.get", {refresh:true});
    assert.equal((await worker.request("deck.peek", {}))!.sessions.length,0);
  } finally { release?.(); await worker.deactivate(); }
});
