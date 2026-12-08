const { readMetadata, getDefaultUserDataPath, sendRequest } = require('../vendor/orca-local-rpc.cjs');
const { readSessionTimestamps } = require('./session-timestamps.cjs');

const bare = value => String(value || '').replace(/^orca_session_id:/, '');
const selector = id => /^(folder|identity|id):/.test(id) ? id : `id:${id}`;
const key = (workspace, pane) => JSON.stringify([workspace, pane]);
const currentId = pane => /^structured-agent-session-(?!bot-group-member-)([^:]+):[^:]+$/.exec(pane || '')?.[1];
function statusOf(agent) {
  if (agent.interrupted) return 'idle';
  if (agent.state === 'done') {
    if (agent.mainAgent?.outcome === 'failure') return 'error';
    if (['cancellation', 'superseded'].includes(agent.mainAgent?.outcome)) return 'idle';
    if (['unconfirmed', 'interruption'].includes(agent.mainAgent?.outcome)) return 'unknown';
    return 'done';
  }
  return ['waiting', 'blocked', 'permission'].includes(agent.state) ? 'waiting'
    : ['working', 'running'].includes(agent.state) ? 'working' : 'unknown';
}
function markedUnread(agent, pane, marks) {
  if (typeof agent.activity?.unread === 'boolean') return agent.activity.unread;
  const at = Number(agent.stateStartedAt);
  if (!(at > 0) || !marks) return null;
  // Explicit host marks only. Compare a recorded acknowledgement with the current
  // turn, never wall-clock elapsed time; no mark/verdict means Unknown.
  const manual = marks.manuallyUnreadTurnsByPaneKey?.[pane];
  if (typeof manual === 'number' && manual >= at) return true;
  const read = marks.acknowledgedAgentsByPaneKey?.[pane];
  return typeof read === 'number' && read > 0 ? read < at : null;
}
function annotateBotHome(row, bot, chats, shown) {
  if (!row.botHome || row.hostId !== 'local' || !row.sessionId || !row.paneKey ||
      bot.hostId !== 'local' || `folder:${bot.folderWorkspaceId}` !== row.workspaceId ||
      !bot.name || bot.name !== row.botName || chats.bot !== bot.name || !Array.isArray(chats.chats) ||
      shown.kind !== 'chat' || !shown.orcaSessionId || shown.places?.length !== 1 ||
      shown.places[0].hostId !== 'local' || shown.places[0].worktreeId !== row.workspaceId ||
      shown.places[0].paneKey !== row.paneKey) return row;
  const homes = chats.chats.filter(chat => chat.home === true && chat.closed === false);
  const exact = chats.chats.filter(chat => bare(chat.id) === bare(shown.orcaSessionId));
  if (exact.length !== 1 || exact[0].closed !== false) return row;
  return { ...row, botId: bot.id, ...(homes.length === 1 && exact[0] === homes[0] ? { botHomeChat: true, botName: bot.name } : {}) };
}
function projectInventory(inventory, tabsResult, contexts = {}, marks = null) {
  const snapshots = tabsResult.snapshots || [];
  const sessions = [], warnings = [], seen = new Set(), ambiguous = new Set();
  let missing = 0, remote = 0, noTab = 0;
  for (const workspace of inventory.worktrees || []) {
    for (const agent of workspace.agents || []) {
      if (workspace.hostId !== 'local') { remote++; continue; }
      const paneKey = agent.paneKey;
      if (!paneKey) { missing++; continue; }
      const id = key(workspace.worktreeId, paneKey);
      if (seen.has(id)) { ambiguous.add(id); continue; }
      seen.add(id);
      const sid = currentId(paneKey);
      const terminalId = !sid && /^term_/.test(agent.address || '') ? agent.address : null;
      const places = snapshots.filter(snapshot => snapshot.worktree === workspace.worktreeId);
      const tabs = places.flatMap(snapshot => snapshot.tabs.filter(tab => tab.type === 'agent-session' && tab.sessionId === sid));
      const exactTab = sid && tabs.length === 1 ? tabs[0] : null;
      if (sid && !exactTab) noTab++;
      const title = exactTab?.customTitle || exactTab?.title || agent.conversationName || agent.displayName || agent.taskTitle;
      sessions.push({ id, source: 'orca', workspaceId: workspace.worktreeId,
        workspace: workspace.displayName || 'Workspace', branch: workspace.branch || null, hostId: 'local',
        title: title || `Session · ${workspace.displayName || 'Workspace'} (title unavailable)`,
        titleExact: !!exactTab, provider: agent.agentType || 'agent', sessionId: sid || bare(agent.orcaSessionId) || null,
        terminalId, paneKey, tabId: exactTab?.id || null, runtimeId: inventory.runtimeId,
        botHome: workspace.botHome === true, botName: workspace.bot || null,
        status: statusOf(agent), stateChangedAt: Number(agent.stateStartedAt) || 0,
        unread: markedUnread(agent, paneKey, marks),
        parentPaneKey: contexts[paneKey]?.parentPaneKey || agent.parentPaneKey || null,
      });
    }
    // Tabs with no accepted status/provider handle are still real chats. Keep them
    // as Unknown rather than silently losing them or inventing a completed turn.
    if (workspace.hostId === 'local') {
      const places = snapshots.filter(snapshot => snapshot.worktree === workspace.worktreeId);
      for (const tab of places.flatMap(snapshot => snapshot.tabs.filter(tab => tab.type === 'agent-session'))) {
        if (!tab.sessionId || !tab.id) continue;
        const paneKey = tab.leafId ? `structured-agent-session-${tab.sessionId}:${tab.leafId}` : null;
        const id = key(workspace.worktreeId, paneKey || `tab:${tab.id}`);
        if (seen.has(id)) continue;
        const matches = places.flatMap(snapshot => snapshot.tabs.filter(candidate => candidate.type === 'agent-session' && candidate.sessionId === tab.sessionId));
        if (matches.length !== 1 || sessions.some(row => row.workspaceId === workspace.worktreeId && row.sessionId === tab.sessionId)) continue;
        seen.add(id);
        const status = tab.chatStatus || {};
        sessions.push({ id, source: 'orca', workspaceId: workspace.worktreeId, workspace: workspace.displayName || 'Workspace', branch: workspace.branch || null,
          hostId: 'local', title: tab.customTitle || tab.title || 'Chat (title unavailable)', titleExact: true,
          provider: tab.agent || 'agent', sessionId: tab.sessionId, terminalId: null, paneKey, tabId: tab.id,
          runtimeId: inventory.runtimeId, botHome: workspace.botHome === true, botName: workspace.bot || null,
          status: statusOf(status), stateChangedAt: Number(status.mainAgent?.stateStartedAt) || 0,
          unread: typeof tab.unread === 'boolean' ? tab.unread : null,
          parentPaneKey: paneKey ? contexts[paneKey]?.parentPaneKey || null : null, tabOnly: true,
        });
      }
    }
  }
  const unique = sessions.filter(row => !ambiguous.has(row.id));
  const relations = [];
  for (const child of unique) {
    if (!child.parentPaneKey) continue;
    const parents = unique.filter(parent => parent.paneKey === child.parentPaneKey);
    if (parents.length === 1 && parents[0].id !== child.id)
      relations.push({ from: parents[0].id, to: child.id, kind: 'parent', label: 'Verified creating session (Orca dispatch parent)' });
  }
  if (inventory.truncated) warnings.push('Orca workspace listing was truncated; session counts are partial.');
  if (missing) warnings.push(`${missing} agent rows omitted: no stable pane identity.`);
  if (remote) warnings.push(`${remote} remote agent rows not included: local identity/navigation only.`);
  if (ambiguous.size) warnings.push(`${ambiguous.size} ambiguous duplicate pane identities omitted.`);
  if (noTab) warnings.push(`${noTab} chat rows have no unique open tab; exact activation is unavailable for those rows.`);
  const orphanTabs = snapshots.filter(snapshot => !inventory.worktrees?.some(workspace => workspace.worktreeId === snapshot.worktree))
    .flatMap(snapshot => snapshot.tabs || []).filter(tab => tab.type === 'agent-session').length;
  if (orphanTabs) warnings.push(`${orphanTabs} saved chat tabs have no workspace in the live inventory; omitted rather than guessing their owner.`);
  return { sessions: unique, relations, warnings,
    coverage: { workspaces: inventory.worktrees?.length || 0, agentRows: inventory.worktrees?.reduce((sum, workspace) => sum + (workspace.agents?.length || 0), 0) || 0,
      missing, remote, ambiguous: ambiguous.size, noTab,
      unreadUnknown: unique.filter(row => row.unread === null).length,
      botHomes: inventory.worktrees?.filter(workspace => workspace.botHome).length || 0,
      botRows: unique.filter(row => row.botHome).length,
      tabOnly: unique.filter(row => row.tabOnly).length,
      openChatTabs: snapshots.flatMap(snapshot => snapshot.tabs || []).filter(tab => tab.type === 'agent-session').length } };
}

function projectBotFilters(rows, workspaces, snapshots, bots) {
  const flags = new Map();
  for (const workspace of workspaces) {
    if (workspace.hostId !== 'local' || !workspace.bot) continue;
    const views = snapshots.filter(view => view.worktree === workspace.worktreeId);
    const owner = bots.filter(bot => bot.hostId === 'local' && bot.name === workspace.bot &&
      `folder:${bot.folderWorkspaceId}` === workspace.worktreeId);
    // Orca counts open browsers and chats without a known Sleep mark as host activity.
    // A completed row alone doesn't tell us whether its workspace is asleep.
    const sleeping = workspace.isActive === false && workspace.status === 'inactive' &&
      workspace.hasAttachedPty === false && workspace.liveTerminalCount === 0 &&
      workspace.unverifiableTerminalCount === 0 && workspace.hasHostSidebarActivity === false &&
      views.length === 1 && !views[0].tabs.some(tab => tab.type === 'browser');
    flags.set(workspace.worktreeId, {
      sleepingBot: workspace.botHome === true && sleeping,
      pausedBot: workspace.botHome === true && owner.length === 1 && owner[0].paused === true,
      sleepingWorker: workspace.botHome !== true && sleeping,
    });
  }
  return rows.map(row => ({ ...row, ...flags.get(row.workspaceId) }));
}

function createLocalRuntime(connect, timing = {}) {
  const now = timing.now || Date.now;
  const pause = timing.pause || ((signal) => new Promise(resolve => {
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', finish); resolve(); };
    const timer = setTimeout(finish, 120);
    signal?.addEventListener('abort', finish, { once: true });
    if (signal?.aborted) finish();
  }));
  async function connection() {
    if (connect) return connect();
    const metadata = readMetadata(getDefaultUserDataPath());
    const read = async (method, params, timeout = 15000) => {
      const reply = await sendRequest(metadata, method, params, timeout);
      if (readMetadata(getDefaultUserDataPath()).runtimeId !== metadata.runtimeId ||
          (reply._meta?.runtimeId && reply._meta.runtimeId !== metadata.runtimeId)) throw new Error('runtime_changed');
      if (!reply.ok) throw Object.assign(new Error(reply.error.code), { code: reply.error.code });
      return reply.result;
    };
    return { metadata, read };
  }
  return {
    async activeSession(workspaceId, sessions) {
      if (!workspaceId) return null;
      const { metadata, read } = await connection();
      const snapshot = await read('session.tabs.list', { worktree: selector(workspaceId) }, 3000);
      if (!snapshot.activeTabId) return null;
      const tabs = snapshot.tabs.filter(tab => tab.id === snapshot.activeTabId);
      if (tabs.length !== 1) return null;
      const [tab] = tabs;
      const matches = sessions.filter(row => {
        if (row.hostId !== 'local' || row.runtimeId !== metadata.runtimeId || row.workspaceId !== snapshot.worktree || row.status === 'offline') return false;
        if (tab.type === 'agent-session') return !!tab.sessionId && row.sessionId === tab.sessionId && row.tabId === tab.id;
        return tab.type === 'terminal' && !!row.terminalId && !!tab.parentTabId && !!tab.leafId && row.paneKey === `${tab.parentTabId}:${tab.leafId}`;
      });
      return matches.length === 1 ? matches[0].id : null;
    },
    async inventory() {
      const { metadata, read } = await connection();
      const [inventory, tabs, contexts, marks, roster] = await Promise.all([
        read('worktree.ps', { limit: 10000 }), read('session.tabs.listAll'),
        read('agentActivity.orchestration', {}).catch(() => ({ contexts: {} })),
        read('agentActivity.marks', {}).catch(() => ({ marks: null })),
        read('bots.list').catch(() => ({ bots: [] })),
      ]);
      const projected = projectInventory({ ...inventory, runtimeId: metadata.runtimeId }, tabs, contexts.contexts, marks.marks);
      const chatLists = new Map();
      projected.sessions = await Promise.all(projected.sessions.map(async row => {
        if (!row.botHome || !row.paneKey || !row.sessionId) return row;
        const bots = roster.bots.filter(bot => bot.hostId === 'local' &&
          `folder:${bot.folderWorkspaceId}` === row.workspaceId && bot.name === row.botName);
        if (bots.length !== 1 || roster.bots.filter(bot => bot.id === bots[0].id).length !== 1) return row;
        const bot = bots[0];
        if (!chatLists.has(bot.id)) chatLists.set(bot.id, read('bots.chats', { botId: bot.id }));
        try {
          const [chats, shown] = await Promise.all([chatLists.get(bot.id),
            read('agent.show', { id: `orca_session_id:${row.sessionId}` })]);
          return annotateBotHome(row, bot, chats, shown);
        } catch { return row; }
      }));
      if (!connect) projected.sessions = readSessionTimestamps(getDefaultUserDataPath(), projected.sessions);
      projected.sessions = projectBotFilters(projected.sessions, inventory.worktrees, tabs.snapshots || [], roster.bots);
      return projected;
    },
    async open(row, signal) {
      const { metadata, read } = await connection();
      const cancelled = () => signal?.aborted === true;
      const failure = message => ({ ok: false, exact: false, message });
      const cancelledResult = () => failure('Navigation cancelled or superseded; no further activation or read mark sent.');
      if (cancelled()) return cancelledResult();
      if (row.hostId !== 'local' || row.runtimeId !== metadata.runtimeId || !row.sessionId || !row.tabId || (!row.tabOnly && !currentId(row.paneKey)))
        return { ok: false, exact: false, message: 'Exact chat identity is unavailable; no workspace-only navigation was attempted.' };
      const inv = await read('worktree.ps', { limit: 10000 });
      const homes = inv.worktrees.filter(workspace => workspace.worktreeId === row.workspaceId && workspace.hostId === 'local');
      if (inv.truncated || homes.length !== 1 || (!row.tabOnly && homes[0].agents?.filter(agent => agent.paneKey === row.paneKey).length !== 1))
        return { ok: false, exact: false, message: 'Chat pane changed or became ambiguous; refresh before retrying.' };
      const target = selector(row.workspaceId);
      const before = await read('session.tabs.list', { worktree: target });
      const exactTab = snapshot => snapshot.worktree === row.workspaceId &&
        snapshot.tabs.filter(tab => tab.type === 'agent-session' && tab.sessionId === row.sessionId).length === 1 &&
        snapshot.tabs.filter(tab => tab.type === 'agent-session' && tab.sessionId === row.sessionId && tab.id === row.tabId).length === 1;
      const exactWorkspace = ps => !ps.truncated && ps.worktrees.filter(workspace =>
        workspace.worktreeId === row.workspaceId && workspace.hostId === 'local' &&
        (row.tabOnly || workspace.agents?.filter(agent => agent.paneKey === row.paneKey).length === 1)).length === 1;
      const activeWorkspace = ps => {
        const active = ps.worktrees.filter(workspace => workspace.isActive);
        return active.length === 1 ? active[0].worktreeId : null;
      };
      const matches = exactTab(before);
      if (!matches || cancelled()) return failure('Exact chat tab is missing or navigation was cancelled.');
      let botProof = null;
      if (row.botHome) {
        const roster = await read('bots.list');
        const bots = roster.bots.filter(bot => bot.hostId === 'local' &&
          `folder:${bot.folderWorkspaceId}` === row.workspaceId && bot.name === homes[0].bot);
        const shown = await read('agent.show', { id: `orca_session_id:${row.sessionId}` });
        if (bots.length !== 1 || roster.bots.filter(bot => bot.id === bots[0].id).length !== 1 ||
            shown.kind !== 'chat' || shown.places?.length !== 1 || shown.places[0].paneKey !== row.paneKey ||
            shown.places[0].hostId !== 'local' || shown.places[0].worktreeId !== row.workspaceId)
          return { ok: false, exact: false, message: 'Bot ownership/current chat identity could not be verified.' };
        const chats = await read('bots.chats', { botId: bots[0].id });
        if (chats.bot !== bots[0].name || chats.chats.filter(chat => chat.id === shown.orcaSessionId).length !== 1 ||
            chats.chats.filter(chat => chat.id === shown.orcaSessionId && chat.closed === false).length !== 1)
          return { ok: false, exact: false, message: 'Bot chat root is missing, closed or ambiguous.' };
        botProof = { id: bots[0].id, name: bots[0].name, root: shown.orcaSessionId };
      }
      if (!homes[0].isActive && !row.botHome) {
        if (cancelled()) return cancelledResult();
        const activated = await read('worktree.activate', { worktree: target, navigation: 'host' });
        if (activated.activated !== true) return { ok: false, exact: false, message: 'Workspace activation was not confirmed; no tab activation sent.' };
        // activated:true acknowledges delivery, not renderer selection. A tab focus
        // sent now can be ignored as a courtesy reveal of an inactive workspace.
        // Wait for the host to actually select it; never repeat the mutation.
        const origin = activeWorkspace(inv);
        const deadline = now() + 6000;
        let ready = false;
        do {
          if (cancelled()) return cancelledResult();
          const ps = await read('worktree.ps', { limit: 10000 }, 3000);
          if (cancelled()) return cancelledResult();
          if (!exactWorkspace(ps)) return failure('Chat pane changed while opening its workspace; no tab activation sent.');
          const active = activeWorkspace(ps);
          if (active === row.workspaceId) { ready = true; break; }
          if (active && active !== origin) return failure('Another workspace was selected; pending tab activation cancelled.');
          await pause(signal);
        } while (now() < deadline);
        if (!ready) return failure('Workspace request was delivered, but selection was not confirmed; no tab activation sent.');
      }
      if (cancelled()) return cancelledResult();
      // Revalidate after the asynchronous workspace switch. Preserve a newer tab
      // pick instead of overwriting it with the old panel click.
      const readyTabs = await read('session.tabs.list', { worktree: target }, 3000);
      if (cancelled()) return cancelledResult();
      if (!exactTab(readyTabs)) return failure('Exact chat tab changed before activation; refresh before retrying.');
      if (readyTabs.activeTabId !== before.activeTabId && readyTabs.activeTabId !== row.tabId)
        return failure('Another tab was selected; pending activation cancelled.');
      const readyWorkspace = await read('worktree.ps', { limit: 10000 }, 3000);
      if (cancelled()) return cancelledResult();
      const readyActive = activeWorkspace(readyWorkspace);
      if (!exactWorkspace(readyWorkspace) || (!botProof && readyActive !== row.workspaceId) ||
          (botProof && readyActive !== row.workspaceId && readyActive !== activeWorkspace(inv)))
        return failure('Workspace selection changed before tab activation; navigation cancelled.');
      if (botProof) {
        // Same official Bot opener as `orca bot chats open`, with the original Deck's root/current fencing.
        const opened = await read('bots.chats.open', { bot: botProof.id, chatId: botProof.root, focus: true });
        if (opened.focused !== true || opened.bot !== botProof.name || opened.chatId !== botProof.root || opened.sessionId !== row.sessionId)
          return { ok: false, exact: false, message: 'Bot opener did not confirm the exact current chat; no request repeated.' };
      } else await read('session.tabs.activate', { worktree: target, tabId: row.tabId, navigation: 'host', intent: 'user' });
      // Readback, never a repeat mutation. Require two consecutive exact samples:
      // the first selection publication may still be followed by workspace restore.
      let confirmed = 0;
      const origin = activeWorkspace(inv);
      let reachedWorkspace = !botProof || homes[0].isActive;
      const deadline = now() + 6000;
      do {
        if (cancelled()) return cancelledResult();
        const after = await read('session.tabs.list', { worktree: target }, 3000);
        const ps = await read('worktree.ps', { limit: 10000 }, 3000);
        if (cancelled()) return cancelledResult();
        if (!exactTab(after) || !exactWorkspace(ps)) return failure('Exact chat identity changed after activation; success cannot be confirmed.');
        const workspaceActive = activeWorkspace(ps) === row.workspaceId;
        if (workspaceActive) reachedWorkspace = true;
        else if (reachedWorkspace || (activeWorkspace(ps) && activeWorkspace(ps) !== origin))
          return failure('Another workspace was selected; navigation confirmation cancelled.');
        if (after.activeTabId !== row.tabId && (confirmed || after.activeTabId !== readyTabs.activeTabId))
          return failure('Another tab was selected; navigation confirmation cancelled.');
        confirmed = after.activeTabId === row.tabId && workspaceActive ? confirmed + 1 : 0;
        if (confirmed >= 2) break;
        await pause(signal);
      } while (now() < deadline);
      if (cancelled()) return cancelledResult();
      if (confirmed < 2) return failure('Tab activation was requested once, but stable active tab/workspace readback did not confirm it.');
      if (botProof) {
        const shown = await read('agent.show', { id: `orca_session_id:${row.sessionId}` });
        if (shown.orcaSessionId !== botProof.root || shown.kind !== 'chat' || shown.places?.length !== 1 ||
            shown.places[0].paneKey !== row.paneKey || shown.places[0].worktreeId !== row.workspaceId || shown.places[0].hostId !== 'local')
          return { ok: false, exact: false, message: 'Bot identity changed after activation; success cannot be confirmed.' };
        if (cancelled()) return cancelledResult();
        const finalTabs = await read('session.tabs.list', { worktree: target }, 3000);
        const finalWorkspace = await read('worktree.ps', { limit: 10000 }, 3000);
        if (cancelled()) return cancelledResult();
        if (!exactTab(finalTabs) || finalTabs.activeTabId !== row.tabId || !exactWorkspace(finalWorkspace) || activeWorkspace(finalWorkspace) !== row.workspaceId)
          return failure('Bot selection changed during identity confirmation; no read mark sent.');
      }
      // Only the exact selected pane may be acknowledged, and only after all
      // readbacks confirmed it. Failed/unconfirmed navigation never clears unread.
      if (cancelled()) return cancelledResult();
      if (row.paneKey && row.stateChangedAt > 0) {
        await read('agentActivity.setRead', { paneKeys: [row.paneKey], read: true,
          upToTimestamp: row.stateChangedAt }).catch(() => undefined);
      }
      return { ok: true, exact: true, message: 'Orca confirmed the exact chat tab and workspace.' };
    },
  };
}
module.exports = { createLocalRuntime, projectInventory, markedUnread, statusOf, annotateBotHome };
