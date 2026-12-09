const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createBotRoster, localCli } = require('../src/bot-roster.cjs');
const id = '11111111-1111-4111-8111-111111111111';
test('fixed read-only local calls, sanitized roster, coalescing and cache', async () => {
  const calls = [];
  const run = async (exe,args) => {
    calls.push([exe,args]);
    if (args[0] === 'bot' && args[1] === 'list') return { bots: [{ id, name:'Fixture Bot', specialty:'secret' }] };
    return { chats: [{id:'c',title:'Fixture chat',home:true,closed:false,lastAsked:'private',lastSaid:'private'}, {id:'d',title:'closed',closed:true}] };
  };
  const r=createBotRoster({executable:'cli',run,now:()=>100});
  const [a,b]=await Promise.all([r.fetchRoster(),r.fetchRoster()]);
  assert.deepEqual(a,b); assert.deepEqual(a,{bots:[{id,name:'Fixture Bot',chats:[]}],warning:null});
  assert.deepEqual(calls.map(x=>x[1]),[['bot','list','--environment','local','--json']]);
  assert.equal(JSON.stringify(a).includes('private'),false); await r.fetchRoster(); assert.equal(calls.length,1);
});
test('unsupported, duplicate, timeout and invalid CLI data degrade with backoff',async()=>{
  for(const payload of [{bots:[{id:'not-a-uuid'}]}, {bots:[{id},{id}]}, {bots:'bad'}]){
    let calls=0,clock=100;const r=createBotRoster({executable:'cli',run:async(_,args)=>{calls++;return args[1]==='list'?payload:{chats:[]}},now:()=>clock});
    assert.equal((await r.fetchRoster()).bots.length,0); await r.fetchRoster();const count=calls;assert.ok(count>0);
    clock+=60001;await r.fetchRoster();assert.ok(calls>count);
  }
  const r=createBotRoster({executable:'cli',run:async()=>{throw Error('timeout')}});
  assert.match((await r.fetchRoster()).warning,/unavailable/);
  assert.match((await createBotRoster({executable:null}).fetchRoster()).warning,/CLI location/);
});
test('only a CLI tied to the running Windows app is selected',()=>{
  assert.equal(localCli('linux','/x','/x/node'),null);
  assert.equal(localCli('win32',null,'C:\\tools\\node.exe'),null);
  assert.equal(localCli('win32','C:\\Orca\\resources','C:\\anything'), 'C:\\Orca\\resources\\bin\\orca.exe');
  assert.equal(localCli('win32',null,'C:\\Orca\\Orca.exe'), 'C:\\Orca\\resources\\bin\\orca.exe');
  assert.equal(localCli('win32',null,'C:\\node.exe','C:\\Orca\\resources\\app.asar.unpacked\\worker.js'), 'C:\\Orca\\resources\\bin\\orca.exe');
});

test('Bot open is click-only, checks live roster and rejects closed or ambiguous identities', async () => {
  const chat = '22222222-2222-4222-8222-222222222222';
  let closed = false; const calls = [];
  const run = async (_, args) => {
    calls.push(args);
    if (args[1] === 'list') return { bots: [{id,name:'Bot'}] };
    if (args[2] === 'open') return {focused:true};
    return {chats:[{id:chat,title:'中文 🐈',home:true,closed}]};
  };
  const roster = createBotRoster({executable:'cli',run});
  await roster.fetchRoster();
  assert.equal(await roster.openChat(id,chat),true);
  assert.deepEqual(calls.at(-1), ['bot','chats','open',chat,'--bot',id,'--focus','--environment','local','--json']);
  closed = true;
  assert.equal(await roster.openChat(id,chat),false);
  assert.equal(calls.filter(a => a[2] === 'open').length,1);
  assert.equal(await roster.openChat(id,'--bad'),false);
});
test('Home opening revalidates a unique live Home independently of Bot names', async () => {
  const chat='22222222-2222-4222-8222-222222222222', other='33333333-3333-4333-8333-333333333333';
  let homes=[{id:chat,home:true,closed:false}], calls=0;
  const roster=createBotRoster({executable:'cli',run:async(_,args)=>{
    if(args[1]==='list') return {bots:[{id,name:'Same'},{id:'44444444-4444-4444-8444-444444444444',name:'Same'}]};
    if(args[2]==='open'){calls++; return {focused:true}};
    return {chats:args[3]===id?homes:[]};
  }});
  await roster.fetchRoster();
  assert.equal(await roster.openChat(id,chat,undefined,true),true);
  homes=[{id:chat,home:true,closed:false},{id:other,home:true,closed:false}];
  assert.equal(await roster.openChat(id,chat,undefined,true),false);
  homes=[{id:chat,home:true,closed:true}];
  assert.equal(await roster.openChat(id,chat,undefined,true),false);
  homes=[{id:chat,home:false,closed:false}];
  assert.equal(await roster.openChat(id,chat,undefined,true),false);
  assert.equal(calls,1);
});
test('Home click bypasses an in-flight full roster refresh and suppresses duplicates', async () => {
  const chat='22222222-2222-4222-8222-222222222222'; let lists=0,releaseList,releaseOpen,opens=0;
  const roster=createBotRoster({executable:'cli',run:async(_,args)=>{
    if(args[1]==='list'){lists++; if(lists===2) await new Promise(resolve=>{releaseList=resolve}); return {bots:[{id}]};}
    if(args[2]==='open'){opens++; await new Promise(resolve=>{releaseOpen=resolve}); return {opened:true};}
    return {chats:[{id:chat,home:true,closed:false}]};
  }});
  await roster.fetchRoster(); const background=roster.fetchRoster({force:true});
  const click=roster.openChat(id,undefined,undefined,true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(opens,1); assert.equal(await roster.openChat(id,undefined,undefined,true),false);
  releaseOpen(); assert.equal(await click,true); releaseList(); await background;
});
test('CLI projection allows only exact commands and required fields', () => {
  const { projectResult } = require('../src/bot-roster.cjs');
  const args = ['agent','list','--environment','local','--json'];
  const projected = projectResult(args,{agents:[{kind:'chat',orcaSessionId:'id',title:'title',workspace:'ws',lastAssistantMessage:'secret',state:'working'}],truncated:false});
  assert.deepEqual(projected,{agents:[{kind:'chat',orcaSessionId:'id',title:'title',workspace:'ws',worktreeId:undefined,hostId:undefined,state:'working',agent:undefined}],truncated:false});
  assert.throws(() => projectResult([...args,'--all'],{}));
  assert.throws(() => projectResult(['agent','read','id'],{}));
});

test('Regia task projection discards prompts, replies and unrelated fields', () => {
  const { projectResult } = require('../src/bot-roster.cjs');
  const args = ['worktree','ps','--limit','300','--environment','local','--json'];
  const out = projectResult(args, {truncated:false,worktrees:[{hostId:'local',worktreeId:'folder:x',path:'private',agents:[{orcaSessionId:'id',taskTitle:'task',prompt:'secret',lastAssistantMessage:'secret'}]}]});
  assert.deepEqual(out,{truncated:false,worktrees:[{hostId:'local',worktreeId:'folder:x',agents:[{orcaSessionId:'id',taskTitle:'task'}]}]});
  assert.equal(JSON.stringify(out).includes('secret'),false);
});

test('workspace identity projection retains only fields needed for the public mapping', async () => {
  const { projectResult } = require('../src/bot-roster.cjs');
  const args=['worktree','list','--limit','500','--environment','local','--json'];
  assert.deepEqual(projectResult(args,{truncated:false,worktrees:[{id:'raw',hostId:'local',identity:{key:'key'},path:'private'}]}),
    {truncated:false,worktrees:[{id:'raw',hostId:'local',identityKey:'key'}]});
  const roster=createBotRoster({executable:'cli',run:async()=>({truncated:false,worktrees:[{id:'raw',hostId:'local',identityKey:'key'},{id:'raw2',hostId:'remote',identityKey:'key2'}]})});
  assert.deepEqual(await roster.fetchWorkspaces(),[{rawId:'raw',listedId:'identity:key'}]);
});

test('optional task reads coalesce and reuse a bounded cache', async () => {
  let calls=0, release;
  const roster=createBotRoster({executable:'cli',now:()=>100,run:async()=>{calls++; await new Promise(resolve=>{release=resolve}); return {truncated:false,worktrees:[]};}});
  const first=roster.fetchTasks(), second=roster.fetchTasks();
  assert.equal(calls,1); release(); assert.deepEqual(await first,[]); assert.deepEqual(await second,[]);
  assert.deepEqual(await roster.fetchTasks(),[]); assert.equal(calls,1);
});

test('CLI chats retain only unique local identities and distinguish failure', async () => {
  const sid = 'orca_session_id:22222222-2222-4222-8222-222222222222';
  let mode = 'ok';
  const row = {kind:'chat',hostId:'local',worktreeId:'folder:x',orcaSessionId:sid,title:'标题 🐈',state:'working',agent:'codex'};
  const roster = createBotRoster({executable:'cli',run:async () => { if (mode === 'error') throw Error(); return { agents: mode === 'duplicate' ? [row,row] : [row], truncated: mode === 'truncated' }; }});
  assert.deepEqual(await roster.fetchChats(), [{workspaceId:'folder:x',sessionId:sid,title:'标题 🐈',state:'working',agent:'codex'}]);
  mode = 'duplicate'; assert.equal(await roster.fetchChats(), null);
  for (mode of ['truncated','error']) assert.equal(await roster.fetchChats(), null);
});

test('bare and prefixed Orca UUIDs normalize consistently and collisions fail closed', async () => {
  const bare = '22222222-2222-4222-8222-222222222222';
  const other = '33333333-3333-4333-8333-333333333333';
  const row = {kind:'chat',hostId:'local',worktreeId:'folder:x',orcaSessionId:bare,title:'A',state:'working',agent:'codex'};
  let agents = [row, {...row,orcaSessionId:`orca_session_id:${other}`,title:'B'},
    {...row,orcaSessionId:'non-uuid'}, {...row,orcaSessionId:undefined},
    {...row,orcaSessionId:'44444444-4444-4444-8444-444444444444',hostId:'remote'},
    {...row,orcaSessionId:'55555555-5555-4555-8555-555555555555',worktreeId:''}];
  const roster = createBotRoster({executable:'cli',run:async (_,args) => args[0] === 'agent'
    ? { agents, truncated:false }
    : {truncated:false,worktrees:[{hostId:'local',worktreeId:'folder:x',agents:[{orcaSessionId:`orca_session_id:${bare}`,taskTitle:'Task'}]}]}});
  const chats = await roster.fetchChats();
  assert.deepEqual(chats.map(item => item.sessionId), [`orca_session_id:${bare}`, `orca_session_id:${other}`]);
  assert.equal((await roster.fetchTasks())[0].sessionId, chats[0].sessionId);
  agents = [row, {...row,orcaSessionId:`orca_session_id:${bare}`}];
  assert.equal(await roster.fetchChats(), null);
  agents = []; assert.deepEqual(await roster.fetchChats(), []);
});

test('duplicate canonical target chat IDs cannot open', async () => {
  const other = '33333333-3333-4333-8333-333333333333';
  const chat = '22222222-2222-4222-8222-222222222222'; let opens=0;
  const roster = createBotRoster({executable:'cli',run:async (_,args) => {
    if (args[1] === 'list') return {bots:[{id},{id:other}]};
    if (args[2] === 'open') { opens++; return {}; }
    return {chats:[{id:chat,home:true,closed:false},{id:'chat:orca_session_id:'+chat,home:true,closed:false}]};
  }});
  const result = await roster.fetchRoster();
  assert.equal(result.bots.every(bot => bot.chats.length === 0),true);
  assert.equal(result.warning,null);
  assert.equal(await roster.openChat(id,chat,undefined,true),false);
  assert.equal(opens,0);
});

test('documented prefixed Bot chat IDs are accepted without shell interpretation', async () => {
  const chat = 'chat:orca_session_id:22222222-2222-4222-8222-222222222222';
  const calls=[];
  const roster = createBotRoster({executable:'cli',run:async (_,args) => {
    calls.push(args); if (args[1] === 'list') return {bots:[{id}]};
    if (args[2] === 'open') return {opened:true};
    return {chats:[{id:chat,title:'test',closed:false}]};
  }});
  await roster.fetchRoster();
  assert.equal(await roster.openChat(id,chat),true);
  assert.equal(calls.at(-1)[3],chat);
  assert.throws(() => require('../src/bot-roster.cjs').projectResult(['bot','chats','open',chat+';bad','--bot',id,'--focus','--environment','local','--json'],{}));
});
