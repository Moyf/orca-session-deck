const { join } = require('node:path');

function readSessionTimestamps(profile, sessions) {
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
      WHERE record.session_id = ?
        AND json_extract(record.record_json, '$.location.workspaceId') = ?
    `);
    return sessions.map(row => {
      if (row.hostId !== 'local' || row.terminalId || !row.tabId || !row.sessionId) return row;
      const dates = query.get(row.sessionId, row.workspaceId);
      return dates ? { ...row, ...dates } : row;
    });
  } catch {
    // Older journal schemas and runtimes without SQLite still support title sorting.
    return sessions;
  } finally {
    db?.close();
  }
}

module.exports = { readSessionTimestamps };
