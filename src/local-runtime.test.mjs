import test from 'node:test';
import assert from 'node:assert/strict';
import runtimeModule from './local-runtime.cjs';
const { createLocalRuntime, projectInventory, markedUnread, annotateBotHome } = runtimeModule;
const pane = 'structured-agent-session-current:leaf';
const workspace = { worktreeId: 'folder:demo', displayName: 'Fixture', hostId: 'local', isActive: true,
  agents: [{ paneKey: pane, state: 'done', stateStartedAt: 100, agentType: 'codex' }] };
const tabs = { snapshots: [{ worktree: workspace.worktreeId, activeTabId: 'other', tabs: [{ type: 'agent-session', sessionId: 'current', id: 'target', customTitle: '🧩 指示灯插件开发', title: 'Fallback' }] }] };

test('current session follows exact chat tab and terminal pane identities, and clears on other tabs', async () => {
  const chat = { id: 'chat', hostId: 'local', runtimeId: 'runtime', workspaceId: workspace.worktreeId, tabId: 'target', sessionId: 'current' };
  const terminal = { ...chat, id: 'terminal', terminalId: 'term_test', paneKey: 'terminal-tab:leaf', tabId: null, sessionId: null };
  const snapshot = { ...tabs.snapshots[0], activeTabId: 'target', tabs: [...tabs.snapshots[0].tabs,
    { id: 'terminal-surface', type: 'terminal', parentTabId: 'terminal-tab', leafId: 'leaf' }, { id: 'file', type: 'file' }] };
  const runtime = createLocalRuntime(async () => ({ metadata: { runtimeId: 'runtime' }, read: async (method, params) => {
    assert.equal(method, 'session.tabs.list');
    assert.deepEqual(params, { worktree: 'identity:fixture' });
    return snapshot;
  } }));
  assert.equal(await runtime.activeSession('identity:fixture', [chat, terminal]), 'chat');
  assert.equal(await runtime.activeSession('identity:fixture', [chat, { ...chat, id: 'ambiguous' }]), null);
  assert.equal(await runtime.activeSession('identity:fixture', [{ ...chat, runtimeId: 'stale' }]), null);
  snapshot.activeTabId = 'terminal-surface';
  assert.equal(await runtime.activeSession('identity:fixture', [chat, terminal]), 'terminal');
  snapshot.activeTabId = 'file';
  assert.equal(await runtime.activeSession('identity:fixture', [chat, terminal]), null);
});

test('canonical Home identification uses verified root/current metadata, never a Home title', () => {
  const row = { ...projectInventory({ worktrees: [workspace] }, tabs).sessions[0], botHome: true, botName: '测试 Bot', title: '主聊天' };
  const bot = { id: 'bot', hostId: 'local', folderWorkspaceId: 'demo', name: row.botName };
  const chats = { bot: bot.name, chats: [{ id: 'root', home: true, closed: false }, { id: 'regular', title: 'Home', home: false, closed: false }] };
  const shown = { kind: 'chat', orcaSessionId: 'orca_session_id:root', places: [{ hostId: 'local', worktreeId: row.workspaceId, paneKey: row.paneKey }] };
  assert.equal(annotateBotHome(row, bot, chats, shown).botHomeChat, true);
  assert.equal(annotateBotHome({ ...row, title: 'Home' }, bot, chats, { ...shown, orcaSessionId: 'regular' }).botHomeChat, undefined);
  assert.equal(annotateBotHome(row, bot, { ...chats, chats: [...chats.chats, { ...chats.chats[0] }] }, shown).botHomeChat, undefined);
  assert.equal(annotateBotHome(row, bot, chats, { ...shown, places: [...shown.places, ...shown.places] }).botHomeChat, undefined);
  assert.equal(annotateBotHome(row, { ...bot, folderWorkspaceId: 'other' }, chats, shown).botHomeChat, undefined);
});

test('full pane inventory recovers missing provider IDs without collapsing distinct chats; exact Unicode tab title wins', () => {
  const result = projectInventory({ worktrees: [workspace], truncated: false, runtimeId: 'runtime' }, tabs);
  assert.equal(result.sessions.length, 1);
  assert.equal(result.sessions[0].title, '🧩 指示灯插件开发');
  assert.equal(result.sessions[0].tabId, 'target');
  assert.equal(result.sessions[0].unread, null);
  assert.deepEqual(result.warnings, []);
  const duplicate = projectInventory({ worktrees: [{ ...workspace, agents: [...workspace.agents, ...workspace.agents] }] }, tabs);
  assert.equal(duplicate.sessions.length, 0);
  assert.match(duplicate.warnings.join(), /ambiguous/);
});

test('saved open tabs without status/provider/leaf remain Unknown and addressable by exact tab, orphan workspaces are explicit', () => {
  const saved = { snapshots: [{ worktree: workspace.worktreeId, tabs: [{ type: 'agent-session', id: 'saved', sessionId: 'saved-session', title: 'Saved tab' }] },
    { worktree: 'missing-workspace', tabs: [{ type: 'agent-session', id: 'orphan', sessionId: 'orphan' }] }] };
  const result = projectInventory({ worktrees: [{ ...workspace, agents: [] }] }, saved);
  assert.equal(result.sessions.length, 1);
  assert.equal(result.sessions[0].status, 'unknown');
  assert.equal(result.sessions[0].tabOnly, true);
  assert.equal(result.sessions[0].unread, null);
  assert.equal(result.coverage.tabOnly, 1);
  assert.equal(result.coverage.agentRows, 0);
  assert.match(result.warnings.join(), /1 saved chat tabs have no workspace/);
});

test('dispatch parent joins exact unique panes; no inferred siblings, remote or ambiguous parents', () => {
  const parent = { ...workspace, botHome: true };
  const child = { ...workspace, worktreeId: 'child', agents: [{ ...workspace.agents[0], paneKey: 'structured-agent-session-child:leaf' }] };
  const contexts = { 'structured-agent-session-child:leaf': { parentPaneKey: pane } };
  const result = projectInventory({ worktrees: [parent, child] }, tabs, contexts);
  assert.equal(result.relations.length, 1);
  assert.equal(result.relations[0].kind, 'parent');
  assert.equal(projectInventory({ worktrees: [parent, { ...child, hostId: 'ssh:elsewhere' }] }, tabs, contexts).relations.length, 0);
  assert.equal(projectInventory({ worktrees: [parent, { ...parent, worktreeId: 'ambiguous' }, child] }, tabs, contexts).relations.length, 0);
});

test('unread requires authoritative verdict/manual/current-turn read stamp; no time-based inference', () => {
  const agent = workspace.agents[0];
  assert.equal(markedUnread(agent, pane, null), null);
  assert.equal(markedUnread(agent, pane, { acknowledgedAgentsByPaneKey: { [pane]: 99 } }), true);
  assert.equal(markedUnread(agent, pane, { acknowledgedAgentsByPaneKey: { [pane]: 100 } }), false);
  assert.equal(markedUnread(agent, pane, { manuallyUnreadTurnsByPaneKey: { [pane]: 100 } }), true);
  assert.equal(markedUnread({ ...agent, activity: { unread: false } }, pane, null), false);
  assert.equal(markedUnread({ ...agent, stateStartedAt: 200 }, pane, { acknowledgedAgentsByPaneKey: { [pane]: 100 } }), true);
});

test('same-workspace exact tab action still activates once and verifies active tab; failure never writes read marks', async () => {
  let active = 'other'; const calls = [];
  const row = projectInventory({ worktrees: [workspace], runtimeId: 'runtime' }, tabs).sessions[0];
  const runtime = createLocalRuntime(async () => ({ metadata: { runtimeId: 'runtime' }, read: async (method, params) => {
    calls.push(method);
    if (method === 'worktree.ps') return { worktrees: [workspace], truncated: false };
    if (method === 'session.tabs.list') return { ...tabs.snapshots[0], activeTabId: active };
    if (method === 'session.tabs.activate') { active = params.tabId; return {}; }
    if (method === 'agentActivity.setRead') return { applied: true };
    throw Error(method);
  } }));
  const result = await runtime.open(row);
  assert.equal(result.exact, true);
  assert.equal(active, 'target');
  assert.equal(calls.filter(method => method === 'session.tabs.activate').length, 1);
  assert.equal(calls.includes('worktree.activate'), false);
  assert.equal(calls.filter(method => method === 'agentActivity.setRead').length, 1);
  assert.equal(calls.some(method => /send/.test(method)), false);
  active = 'other'; row.tabId = 'missing';
  assert.equal((await runtime.open(row)).ok, false);
  assert.equal(active, 'other');
  assert.equal(calls.filter(method => method === 'agentActivity.setRead').length, 1);
});

test('Bot activation proves owner, canonical root/current pane and active tab, using official opener only once', async () => {
  const home = { ...workspace, botHome: true, bot: 'Fixture Bot' };
  const row = projectInventory({ worktrees: [home], runtimeId: 'runtime' }, tabs).sessions[0];
  let active = 'other'; const calls = [];
  const shown = { kind: 'chat', orcaSessionId: 'root', places: [{ hostId: 'local', worktreeId: home.worktreeId, paneKey: pane }] };
  const runtime = createLocalRuntime(async () => ({ metadata: { runtimeId: 'runtime' }, read: async (method, params) => {
    calls.push(method);
    if (method === 'worktree.ps') return { worktrees: [home], truncated: false };
    if (method === 'session.tabs.list') return { ...tabs.snapshots[0], activeTabId: active };
    if (method === 'bots.list') return { bots: [{ id: 'bot-id', name: home.bot, hostId: 'local', folderWorkspaceId: 'demo' }] };
    if (method === 'agent.show') return shown;
    if (method === 'bots.chats') return { bot: home.bot, chats: [{ id: 'root', closed: false }] };
    if (method === 'bots.chats.open') { assert.deepEqual(params, { bot: 'bot-id', chatId: 'root', focus: true }); active = row.tabId; return { focused: true, bot: home.bot, chatId: 'root', sessionId: 'current' }; }
    if (method === 'agentActivity.setRead') return { applied: true };
    throw Error(method);
  } }));
  assert.equal((await runtime.open(row)).exact, true);
  assert.equal(calls.filter(method => method === 'bots.chats.open').length, 1);
  assert.equal(calls.includes('session.tabs.activate'), false);
  shown.places.push(shown.places[0]);
  assert.equal((await runtime.open(row)).ok, false);
  assert.equal(calls.filter(method => method === 'bots.chats.open').length, 1);
});
