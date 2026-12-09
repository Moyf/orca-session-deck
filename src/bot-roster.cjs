// The directory worker uses only this installation's CLI and fixed local read-only calls.
const { execFile } = require("node:child_process");
const path = require("node:path");
const { homedir } = require("node:os");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
function launch(executable, args) {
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
    try { const data = JSON.parse(stdout); if (data.ok !== true || !data.result) throw Error(); resolve(data.result); }
    catch { reject(new Error("cli_invalid")); }
  }));
}
const clean = (v, fallback) => typeof v === "string" ? (v.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, 120) || fallback) : fallback;
function createBotRoster({ executable = localCli(), run = launch, now = Date.now } = {}) {
  let pending = null, retryAt = 0, cached = null, freshAt = 0;
  async function fetchRoster() {
    if (!executable) return { bots: [], warning: "Bot roster unavailable: this Orca did not expose its CLI location." };
    if (cached && now() - freshAt < 30000) return cached;
    if (pending) return pending;
    if (now() < retryAt) return { bots: [], warning: "Bot roster unavailable; retry is delayed." };
    pending = (async () => {
      try {
        const result = await run(executable, ["bot", "list", "--environment", "local", "--json"]);
        if (!Array.isArray(result.bots) || result.bots.length > MAX_BOTS) throw Error("unsupported_roster");
        const ids = new Set(); const bots = []; let incomplete = false;
        for (const bot of result.bots) {
          // Paired-server rows, if present, are never sent to a local bot selector.
          if (bot && (bot.on || bot.server || bot.environment || bot.client)) continue;
          if (!bot || typeof bot.id !== "string" || !UUID.test(bot.id) || ids.has(bot.id)) throw Error("ambiguous_roster");
          ids.add(bot.id);
          // Fixed arguments; only a UUID from this CLI's local roster enters argv.
          let chats = [];
          try {
            const data = await run(executable, ["bot", "chats", "--bot", bot.id, "--environment", "local", "--json"]);
            if (!Array.isArray(data.chats) || data.chats.length > MAX_CHATS) throw Error("unsupported_chats");
            const seen = new Set();
            for (const chat of data.chats) {
              if (!chat || typeof chat.id !== "string" || !chat.id || seen.has(chat.id)) throw Error("ambiguous_chats");
              seen.add(chat.id);
              if (chat.closed === true) continue;
              // Never retain lastAsked, lastSaid, message bodies, IDs, or raw CLI output.
              chats.push({ title: clean(chat.title, chat.home ? "Home" : "Untitled chat"), home: chat.home === true });
            }
          } catch { chats = []; incomplete = true; }
          bots.push({ name: clean(bot.name, "Bot"), chats });
        }
        cached = { bots, warning: incomplete ? "Some Bot chats were unavailable or ambiguous." : null };
        freshAt = now() + (incomplete ? BACKOFF - 30000 : 0);
        return cached;
      } catch {
        cached = null; retryAt = now() + BACKOFF;
        return { bots: [], warning: "Bot roster unavailable or incompatible; sessions are unaffected." };
      } finally { pending = null; }
    })();
    return pending;
  }
  return { fetchRoster };
}
module.exports = { createBotRoster, localCli };
