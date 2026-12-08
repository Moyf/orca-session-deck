import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";

export const bareId = (value) => typeof value === "string"
  ? value.replace(/^(?:orca_session_id:|chat:)/, "") : "";

// Treat Orca chat roots, current panes and provider-native IDs as separate identities.
// A collision in any namespace is not evidence for choosing the first candidate.
export function matchBotTitle(entry, records, show, chats) {
  const candidates = records.filter(record =>
    record.workspaceId === entry.homeWorkspaceId &&
    (record.providerId === entry.parentSessionId || record.sessionId === bareId(entry.parentSessionId)));
  if (candidates.length !== 1)
    return { titleMatch: candidates.length > 1 ? "ambiguous" : "unmatched" };
  const current = candidates[0];
  const places = show?.places;
  if (show?.kind !== "chat" || !Array.isArray(places) || places.length !== 1 ||
      !bareId(show.orcaSessionId) ||
      places[0].hostId !== "local" || places[0].worktreeId !== entry.homeWorkspaceId ||
      !places[0].paneKey?.startsWith(`structured-agent-session-${current.sessionId}:`) ||
      !places[0].paneKey.slice(`structured-agent-session-${current.sessionId}:`.length) ||
      places[0].paneKey.slice(`structured-agent-session-${current.sessionId}:`.length).includes(":"))
    return { titleMatch: "unmatched" };
  const matches = chats.filter(chat => bareId(chat.id) === bareId(show.orcaSessionId));
  if (matches.length !== 1) return { titleMatch: matches.length > 1 ? "ambiguous" : "unmatched" };
  if (matches[0].closed !== false) return { titleMatch: "unmatched" };
  const title = matches[0].title;
  return typeof title === "string" && title.trim()
    ? { titleMatch: "exact", sessionTitle: title, chatId: bareId(show.orcaSessionId) }
    : { titleMatch: "untitled" };
}

export function enrichBotLayout(entries, { cli, databasePath }) {
  const call = (...args) => {
    const reply = JSON.parse(execFileSync(cli, [...args, "--environment", "local", "--json"],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, windowsHide: true }));
    if (!reply.ok) throw new Error(reply.error?.code || "metadata_unavailable");
    return reply.result;
  };
  const inventory = call("worktree", "ps", "--limit", "10000");
  if (inventory.truncated) throw new Error("workspace_inventory_incomplete");
  const roster = call("bot", "list");
  let database;
  try { database = new DatabaseSync(databasePath, { readOnly: true }); } catch { /* Explicit fallback below. */ }
  const chatsByBot = new Map();
  try {
    return entries.map(entry => {
      // Never carry a stale title forward when refreshing the identity map.
      const { sessionTitle: _title, chatId: _chat, titleMatch: _match, botName: _bot, ...base } = entry;
      const homes = inventory.worktrees.filter(home => home.botHome === true && home.hostId === "local" &&
        home.worktreeId === entry.homeWorkspaceId);
      if (homes.length !== 1) return { ...base, titleMatch: "unmatched" };
      let identity;
      try {
        const root = realpathSync(join(homedir(), ".orca", "bots"));
        const homePath = realpathSync(homes[0].path);
        const within = relative(root, homePath);
        if (!within || within.startsWith("..") || isAbsolute(within)) throw new Error("not_bot_home");
        identity = JSON.parse(readFileSync(join(homePath, "bot.json"), "utf8"));
      } catch { return { ...base, titleMatch: "unmatched" }; }
      const bots = roster.bots.filter(bot => bot.id === identity.id && bot.name === identity.name && bot.name === homes[0].bot);
      if (bots.length !== 1 || roster.bots.filter(bot => bot.id === identity.id).length !== 1)
        return { ...base, titleMatch: "ambiguous" };
      const verified = { ...base, botName: bots[0].name };
      if (!database) return { ...verified, titleMatch: "unmatched" };
      try {
        // Metadata only, scoped to this Bot home and the displayed provider ID. No transcript query.
        const records = database.prepare(`SELECT session_id AS sessionId,
          json_extract(record_json, '$.location.workspaceId') AS workspaceId,
          COALESCE(json_extract(record_json, '$.providerHandleChain[#-1].handle.nativeId'),
            json_extract(record_json, '$.providerHandleChain[#-1].handle.sessionId'),
            json_extract(record_json, '$.providerHandleChain[#-1].handle.threadId')) AS providerId
          FROM agent_session_records WHERE json_valid(record_json)
          AND json_extract(record_json, '$.location.workspaceId') = ?
          AND (session_id = ? OR COALESCE(
            json_extract(record_json, '$.providerHandleChain[#-1].handle.nativeId'),
            json_extract(record_json, '$.providerHandleChain[#-1].handle.sessionId'),
            json_extract(record_json, '$.providerHandleChain[#-1].handle.threadId')) = ?)`)
          .all(entry.homeWorkspaceId, bareId(entry.parentSessionId), entry.parentSessionId);
        if (records.length !== 1) return { ...verified, titleMatch: records.length > 1 ? "ambiguous" : "unmatched" };
        // Only current Orca UUIDs can be interpolated into the pane check or sent to agent show.
        if (!/^[a-f0-9-]{36}$/i.test(records[0].sessionId)) return { ...verified, titleMatch: "unmatched" };
        const reply = call("agent", "show", `orca_session_id:${records[0].sessionId}`);
        const show = { kind: reply.kind, orcaSessionId: reply.orcaSessionId,
          places: reply.places?.map(place => ({ hostId: place.hostId, worktreeId: place.worktreeId, paneKey: place.paneKey })) };
        if (!chatsByBot.has(bots[0].id)) {
          const listed = call("bot", "chats", "--bot", bots[0].id, "--all");
          if (listed.bot !== bots[0].name || !Array.isArray(listed.chats)) throw new Error("bot_metadata_changed");
          // The CLI also returns previews. Discard them immediately; never store or print them.
          chatsByBot.set(bots[0].id, listed.chats.map(chat => ({ id: chat.id, title: chat.title, closed: chat.closed })));
        }
        return { ...verified, ...matchBotTitle(entry, records, show, chatsByBot.get(bots[0].id)) };
      } catch { return { ...verified, titleMatch: "unmatched" }; }
    });
  } finally { database?.close(); }
}
