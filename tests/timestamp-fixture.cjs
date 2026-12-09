// Test-only synthetic data; never open a real profile.
const { mkdtempSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const assert = require('node:assert/strict');

async function withTimestampFixture(run) {
  const profile = mkdtempSync(join(tmpdir(), 'deck-test-profile-'));
  const path = join(profile, 'agent-session-domain.db');
  const old = process.env.ORCA_USER_DATA_PATH;
  try {
    const db = new DatabaseSync(path);
    try {
      db.exec(`
        CREATE TABLE agent_session_records(session_id TEXT PRIMARY KEY,record_json TEXT,
          adopted_native_id TEXT GENERATED ALWAYS AS (COALESCE(json_extract(record_json,'$.providerHandleChain[#-1].handle.nativeId'),
            json_extract(record_json,'$.providerHandleChain[#-1].handle.sessionId'), json_extract(record_json,'$.providerHandleChain[#-1].handle.threadId'))) VIRTUAL);
        CREATE TABLE journal_chat_state(session_id TEXT PRIMARY KEY,workspace_id TEXT,epoch TEXT);
        CREATE TABLE journal_items(session_id TEXT,epoch TEXT,hidden INTEGER,root INTEGER,subagent_row INTEGER,
          kind TEXT,message_role TEXT,sequence INTEGER,context_clear INTEGER,payload_json TEXT);
      `);
      const record = db.prepare('INSERT INTO agent_session_records VALUES(?,?)');
      const chat = db.prepare('INSERT INTO journal_chat_state VALUES(?,?,?)');
      const item = db.prepare('INSERT INTO journal_items VALUES(?,?,?,?,?,?,?,?,?,?)');
      for (const [id, workspace, host, distro] of [
        ['chat-one', 'folder:demo', 'local', null], ['term-session','folder:demo','local',null],
        ['wrong-workspace','folder:other','local',null], ['other-host','folder:demo','ssh:other',null],
        ['wsl-chat','folder:demo','local','Ubuntu'], ['empty-chat','folder:demo','local',null],
        ['unlisted-chat','folder:demo','local',null], ['mismatched-journal','folder:demo','local',null],
        ['duplicate-one','folder:demo','local',null],['duplicate-two','folder:demo','local',null],
        ['wrong-provider','folder:demo','local',null], ['canonical-collision','folder:demo','local',null]
      ]) {
        const native = id.startsWith('duplicate-') ? 'shared-provider-session' : id;
        const canonical = id === 'canonical-collision' ? 'bare-canonical' : 'journal-' + id;
        const provider = id === 'wrong-provider' ? 'claude' : 'codex';
        const handle = provider === 'claude' ? { provider, sessionId:native } : { provider, threadId:native };
        record.run(canonical, JSON.stringify({ createdAt: 101, provider, providerHandleChain:[{handle}], location: {workspaceId:workspace, executionHostId:host, wslDistro:distro} }));
        chat.run(canonical, id === 'mismatched-journal' ? 'folder:other' : workspace, 'current');
        if (id === 'empty-chat') continue;
        for (const [epoch,hidden,root,sub,kind,role,seq,clear,time] of [
          ['current',0,1,0,'message','assistant',1,0,900], // removed by context clear
          ['current',0,1,0,'event','system',2,1,999],
          ['current',0,1,0,'message','user',3,0,202],
          ['current',0,1,0,'message','assistant',4,0,303],
          ['old',0,1,0,'message','assistant',5,0,999],
          ['current',1,1,0,'message','assistant',6,0,999],
          ['current',0,0,1,'message','assistant',7,0,999],
          ['current',0,1,0,'message','tool',8,0,999],
        ]) item.run(canonical,epoch,hidden,root,sub,kind,role,seq,clear,JSON.stringify({observedAt:time,text:'NEVER_RETURN_THIS'}));
      }
    } finally { db.close(); }
    const before = readFileSync(path);
    process.env.ORCA_USER_DATA_PATH = profile;
    await run(profile);
    assert.deepEqual(readFileSync(path), before);
    assert.deepEqual(readdirSync(profile), ['agent-session-domain.db']);
  } finally {
    if (old === undefined) delete process.env.ORCA_USER_DATA_PATH;
    else process.env.ORCA_USER_DATA_PATH = old;
    rmSync(profile, {recursive:true,force:true});
  }
}
module.exports = { withTimestampFixture };
