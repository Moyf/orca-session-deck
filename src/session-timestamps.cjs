const { isAbsolute, join } = require('node:path');

// Orca injects its active user-data directory into the trusted worker. Never guess a profile.
function readSessionTimestamps(sessions, profile = process.env.ORCA_USER_DATA_PATH) {
  if (!profile || !isAbsolute(profile) || /^[\\/]{2}/.test(profile)) return sessions;
  const counts = new Map();
  const identity = row => JSON.stringify([row.hostId, row.workspaceId, row.provider, row.sessionId]);
  for (const row of sessions) counts.set(identity(row), (counts.get(identity(row)) || 0) + 1);
  const eligible = row => counts.get(identity(row)) === 1 && row.hostId === 'local' && row.terminalId === null &&
    row.status !== 'offline' && Boolean(row.sessionId && row.workspaceId && row.provider && row.provider !== 'agent');
  if (!sessions.some(eligible)) return sessions;
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(join(profile, 'agent-session-domain.db'), { readOnly: true });
    // Read only creation and message timestamps, never return transcript contents.
    const query = db.prepare(`
      SELECT json_extract(record.record_json, '$.createdAt') AS createdAt,
        (SELECT MAX(json_extract(item.payload_json, '$.observedAt'))
         FROM journal_items item
         WHERE item.session_id = record.session_id AND item.epoch = chat.epoch
           AND item.hidden = 0 AND item.root = 1 AND item.subagent_row = 0
           AND item.kind = 'message' AND item.message_role IN ('user', 'assistant')
           AND item.sequence >= COALESCE((SELECT MAX(boundary.sequence) FROM journal_items boundary
             WHERE boundary.session_id = record.session_id AND boundary.epoch = chat.epoch
               AND boundary.hidden = 0 AND boundary.context_clear = 1), 0)
        ) AS lastMessageAt
      FROM agent_session_records record
      LEFT JOIN journal_chat_state chat ON chat.session_id = record.session_id
      -- agents.list.sessionId is the provider handle, not Orca's journal primary key.
      -- adopted_native_id is Orca's indexed projection of the current (last) handle.
      WHERE record.adopted_native_id = ?
        AND json_extract(record.record_json, '$.provider') = ?
        AND COALESCE(json_extract(record.record_json, '$.providerHandleChain[#-1].handle.provider'),
                     json_extract(record.record_json, '$.providerHandleChain[#-1].handle.agent')) = ?
        AND json_extract(record.record_json, '$.location.workspaceId') = ?
        AND json_extract(record.record_json, '$.location.executionHostId') = 'local'
        AND json_extract(record.record_json, '$.location.wslDistro') IS NULL
        AND (chat.session_id IS NULL OR chat.workspace_id = json_extract(record.record_json, '$.location.workspaceId'))
      LIMIT 2
    `);
    return sessions.map(row => {
      if (!eligible(row)) return row;
      const matches = query.all(row.sessionId, row.provider, row.provider, row.workspaceId);
      if (matches.length !== 1) return row;
      const dates = matches[0];
      const valid = n => Number.isSafeInteger(n) && n > 0;
      return { ...row, ...(valid(dates.createdAt) ? { createdAt: dates.createdAt } : {}),
        ...(valid(dates.lastMessageAt) ? { lastMessageAt: dates.lastMessageAt } : {}) };
    });
  } catch {
    // Older journal schemas and runtimes without SQLite still support title sorting.
    return sessions;
  } finally {
    try { db?.close(); } catch { /* No persistent handle or retry. */ }
  }
}

module.exports = { readSessionTimestamps };
