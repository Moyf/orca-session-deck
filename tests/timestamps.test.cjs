// Run: node --test tests/timestamps.test.cjs. All databases live under temporary test directories.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { withTimestampFixture } = require('./timestamp-fixture.cjs');
const { readSessionTimestamps } = require('../src/session-timestamps.cjs');
const local = { workspaceId:'folder:demo', provider:'codex', sessionId:'chat-one', terminalId:null,hostId:'local',status:'working' };
test('no profile guessing, creation, migration or retries when source unavailable', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'deck-test-fallback-'));
  const file = path.join(root,'agent-session-domain.db');
  try {
    for (const location of ['', 'relative-fixture', '//fixture/share', root]) {
      const input = [local]; assert.deepEqual(readSessionTimestamps(input, location), input);
    }
    assert.deepEqual(fs.readdirSync(root), []);
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE incompatible (created_at INTEGER)');
    db.close();
    const before = fs.readFileSync(file);
    assert.deepEqual(readSessionTimestamps([local], root), [local]);
    assert.deepEqual(fs.readFileSync(file), before);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
test('exclude remote/unknown hosts, offline and terminal rows even with exact matching IDs', () =>
  withTimestampFixture(async profile => {
    for (const row of [{ ...local, hostId:'ssh:host' }, { ...local,hostId:null },
        { ...local,terminalId:'term_1' }, { ...local,status:'offline' }]) {
      assert.deepEqual(readSessionTimestamps([row],profile), [row]);
    }
    const ambiguous = [local,{...local,terminalId:'term_1'}];
    assert.deepEqual(readSessionTimestamps(ambiguous,profile),ambiguous);
  }));
