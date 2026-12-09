// The directory worker uses only this installation's CLI and fixed local read-only calls.
const { execFile } = require("node:child_process");
const path = require("node:path");
const { homedir } = require("node:os");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAT_ID = /^(?:chat:)?(?:orca_session_id:)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const canonicalChatId = value => CHAT_ID.test(value) ? value.replace(/^chat:/i, "").replace(/^orca_session_id:/i, "").toLowerCase() : value;
const orcaSessionId = value => typeof value === "string" && /^(?:orca_session_id:)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  ? `orca_session_id:${value.replace(/^orca_session_id:/i, "").toLowerCase()}` : null;
const MAX_BOTS = 30, MAX_CHATS = 30, TIMEOUT = 5000, BACKOFF = 60000;
function localCli(platform = process.platform, resources = process.resourcesPath, executable = process.execPath, script = process.argv[1]) {
  if (platform !== "win32") return null;
  // Never search PATH or a default install: either source identifies this running app.
  if (resources && path.win32.isAbsolute(resources)) return path.win32.join(resources, "bin", "orca.exe");
  if (executable && /^orca\.exe$/i.test(path.win32.basename(executable)))
    return path.win32.join(path.win32.dirname(executable), "resources", "bin", "orca.exe");
  if (script && path.win32.isAbsolute(script)) {
    const marker = /[\\/]app\.asar\.unpacked[\\/]/i.exec(script);
    const base = marker ? script.slice(0, marker.index) : "";
    if (/^resources$/i.test(path.win32.basename(base))) return path.win32.join(base, "bin", "orca.exe");
  }
  return null;
}
function projectResult(args, result) {
  if (JSON.stringify(args) === JSON.stringify(["worktree", "list", "--limit", "500", "--environment", "local", "--json"]))
    return { truncated: result.truncated, worktrees: Array.isArray(result.worktrees) ? result.worktrees.map(({ id, hostId, identity }) => ({ id, hostId, identityKey: identity?.key })) : null };
  if (JSON.stringify(args) === JSON.stringify(["worktree", "ps", "--limit", "300", "--environment", "local", "--json"]))
    return { truncated: result.truncated, worktrees: Array.isArray(result.worktrees) ? result.worktrees.map(w => ({ hostId: w.hostId, worktreeId: w.worktreeId, agents: Array.isArray(w.agents) ? w.agents.map(({ orcaSessionId, taskTitle }) => ({ orcaSessionId, taskTitle })) : [] })) : null };
  if (JSON.stringify(args) === JSON.stringify(["agent", "list", "--environment", "local", "--json"]))
    return { agents: Array.isArray(result.agents) ? result.agents.map(({ kind, orcaSessionId, title, workspace, worktreeId, hostId, state, agent }) => ({ kind, orcaSessionId, title, workspace, worktreeId, hostId, state, agent })) : null, truncated: result.truncated };
  if (JSON.stringify(args) === JSON.stringify(["bot", "list", "--environment", "local", "--json"]))
    return { bots: Array.isArray(result.bots) ? result.bots.map(({ id, name, on, server, environment, client }) => ({ id, name, on, server, environment, client })) : null };
  if (args.length === 7 && args[0] === "bot" && args[1] === "chats" && args[2] === "--bot" && UUID.test(args[3]) && args[4] === "--environment" && args[5] === "local" && args[6] === "--json")
    return { chats: Array.isArray(result.chats) ? result.chats.map(({ id, title, home, closed }) => ({ id, title, home, closed })) : null };
  if (args.length === 10 && args[0] === "bot" && args[1] === "chats" && args[2] === "open" && CHAT_ID.test(args[3]) && args[4] === "--bot" && UUID.test(args[5]) && args[6] === "--focus" && args[7] === "--environment" && args[8] === "local" && args[9] === "--json") return { focused: result.focused, opened: result.opened };
  throw Error("unsupported_command");
}
function launch(executable, args) {
  try { projectResult(args, {}); } catch { return Promise.reject(new Error("unsupported_command")); }
  if (!process.env.ORCA_USER_DATA_PATH) return Promise.reject(new Error("profile_unavailable"));
  const env = { ...process.env };
  // The worker is not an agent: never impersonate its caller or select a paired server.
  for (const key of Object.keys(env)) if (/^ORCA_/i.test(key) && key !== "ORCA_USER_DATA_PATH") delete env[key];
  if (process.platform === "win32") {
    env.APPDATA ||= path.win32.join(homedir(), "AppData", "Roaming");
    env.LOCALAPPDATA ||= path.win32.join(homedir(), "AppData", "Local");
  }
  return new Promise((resolve, reject) => execFile(executable, args, {
    shell: false, windowsHide: true, timeout: TIMEOUT, maxBuffer: 2 * 1024 * 1024, env,
  }, (error, stdout) => {
    if (error) { reject(new Error("cli_unavailable")); return; }
    try { const data = JSON.parse(stdout); if (data.ok !== true || !data.result) throw Error(); resolve(projectResult(args, data.result)); }
    catch { reject(new Error("cli_invalid")); }
  }));
}
const clean = (v, fallback) => typeof v === "string" ? (Array.from(v.replace(/[\x00-\x1f\x7f]/g, " ").trim()).slice(0, 120).join("") || fallback) : fallback;
function createBotRoster({ executable = localCli(), run = launch, now = Date.now } = {}) {
  let pending = null, retryAt = 0, cached = null, freshAt = 0;
  let tasksPending = null, tasksCached = null, tasksFreshAt = 0;
  async function fetchRoster({ force = false } = {}) {
    if (!executable) return { bots: [], warning: "Bot roster unavailable: this Orca did not expose its CLI location." };
    if (!force && cached && now() - freshAt < 30000) return cached;
    if (pending) return pending;
    if (now() < retryAt) return { bots: [], warning: "Bot roster unavailable; retry is delayed." };
    pending = (async () => {
      try {
        const result = await run(executable, ["bot", "list", "--environment", "local", "--json"]);
        if (!Array.isArray(result.bots) || result.bots.length > MAX_BOTS) throw Error("unsupported_roster");
        const ids = new Set(); const bots = [];
        for (const bot of result.bots) {
          // Paired-server rows, if present, are never sent to a local bot selector.
          if (bot && (bot.on || bot.server || bot.environment || bot.client)) continue;
          if (!bot || typeof bot.id !== "string" || !UUID.test(bot.id) || ids.has(bot.id)) throw Error("ambiguous_roster");
          ids.add(bot.id);
          bots.push({ id: bot.id, name: clean(bot.name, "Bot"), chats: [] });
        }
        cached = { bots, warning: null };
        freshAt = now();
        return cached;
      } catch {
        cached = null; retryAt = now() + BACKOFF;
        return { bots: [], warning: "Bot roster unavailable or incompatible; sessions are unaffected." };
      } finally { pending = null; }
    })();
    return pending;
  }
  async function fetchChats() {
    if (!executable) return null;
    try {
      const result = await run(executable, ["agent", "list", "--environment", "local", "--json"]);
      if (result.truncated !== false || !Array.isArray(result.agents) || result.agents.length > 2000) return null;
      const counts = new Map();
      for (const row of result.agents) {
        const id = orcaSessionId(row?.orcaSessionId);
        if (id) counts.set(id, (counts.get(id) || 0) + 1);
      }
      if ([...counts.values()].some(count => count > 1)) return null;
      return result.agents.filter(row => row && row.kind === "chat" && row.hostId === "local" &&
        typeof row.worktreeId === "string" && row.worktreeId.length > 0 && orcaSessionId(row.orcaSessionId) &&
        counts.get(orcaSessionId(row.orcaSessionId)) === 1 && typeof row.state === "string")
        .map(row => ({ workspaceId: row.worktreeId, sessionId: orcaSessionId(row.orcaSessionId),
          title: clean(row.title, "Untitled session"), state: row.state, agent: clean(row.agent, "agent") }));
    } catch { return null; }
  }
  async function readTasks() {
    if (!executable) return null;
    try {
      const result = await run(executable, ["worktree", "ps", "--limit", "300", "--environment", "local", "--json"]);
      if (result.truncated !== false || !Array.isArray(result.worktrees)) return null;
      return result.worktrees.flatMap(w => w.hostId === "local" && Array.isArray(w.agents) ? w.agents.flatMap(a =>
        typeof w.worktreeId === "string" && w.worktreeId.length > 0 && orcaSessionId(a.orcaSessionId)
          ? [{ workspaceId: w.worktreeId, sessionId: orcaSessionId(a.orcaSessionId), title: clean(a.taskTitle, "") }] : []) : []);
    } catch { return null; }
  }
  function fetchTasks() {
    if (tasksCached && now() < tasksFreshAt) return Promise.resolve(tasksCached);
    if (tasksPending) return tasksPending;
    tasksPending = readTasks().then(result => {
      if (result) { tasksCached = result; tasksFreshAt = now() + 30000; }
      return result;
    }).finally(() => { tasksPending = null; });
    return tasksPending;
  }
  async function fetchWorkspaces() {
    if (!executable) return null;
    try {
      const result = await run(executable, ["worktree", "list", "--limit", "500", "--environment", "local", "--json"]);
      if (result.truncated !== false || !Array.isArray(result.worktrees) || result.worktrees.length > 500) return null;
      return result.worktrees.filter(row => row && row.hostId === "local" && typeof row.id === "string" && row.id.length > 0)
        .map(row => ({ rawId: row.id, listedId: typeof row.identityKey === "string" && row.identityKey && !row.id.startsWith("folder:") ? `identity:${row.identityKey}` : row.id }));
    } catch { return null; }
  }
  const opening = new Set();
  async function openChat(botId, chatId, signal, home = false) {
    if (!UUID.test(botId || "") || (!home && !CHAT_ID.test(chatId || "")) || signal?.aborted || opening.has(botId)) return false;
    if (!cached || cached.warning || !cached.bots.some(bot => bot.id === botId)) return false;
    opening.add(botId);
    try {
      const data = await run(executable, ["bot", "chats", "--bot", botId, "--environment", "local", "--json"]);
      if (!Array.isArray(data.chats) || data.chats.length > MAX_CHATS || signal?.aborted) return false;
      const seen = new Set();
      for (const chat of data.chats) {
        if (!chat || typeof chat.id !== "string" || !chat.id) return false;
        const id = canonicalChatId(chat.id);
        if (seen.has(id)) return false;
        seen.add(id);
      }
      const available = data.chats.filter(chat => chat.closed === false);
      const homes = available.filter(chat => chat.home === true);
      const target = home ? (homes.length === 1 ? homes[0] : null) : available.find(chat => chat.id === chatId);
      if (!target || !CHAT_ID.test(target.id || "") || (home && chatId && target.id !== chatId) || signal?.aborted) return false;
      const result = await run(executable, ["bot", "chats", "open", target.id, "--bot", botId, "--focus", "--environment", "local", "--json"]);
      return result.opened !== false && result.focused !== false;
    } catch { return false; } finally { opening.delete(botId); }
  }

  return { fetchRoster, fetchChats, fetchTasks, fetchWorkspaces, openChat };
}
module.exports = { createBotRoster, localCli, projectResult };
