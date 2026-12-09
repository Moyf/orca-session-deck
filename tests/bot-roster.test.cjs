const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createBotRoster, localCli } = require('../src/bot-roster.cjs');
const id = '11111111-1111-4111-8111-111111111111';
test('fixed read-only local calls, sanitized roster, coalescing and cache', async () => {
  const calls = [];
  const run = async (exe,args) => {
    calls.push([exe,args]);
    if (args[0] === 'bot' && args[1] === 'list') return { bots: [{ id, name:'Fixture Bot', specialty:'secret' }] };
    return { chats: [{id:'c',title:'Fixture chat',home:true,lastAsked:'private',lastSaid:'private'}, {id:'d',title:'closed',closed:true}] };
  };
  const r=createBotRoster({executable:'cli',run,now:()=>100});
  const [a,b]=await Promise.all([r.fetchRoster(),r.fetchRoster()]);
  assert.deepEqual(a,b); assert.deepEqual(a,{bots:[{name:'Fixture Bot',chats:[{title:'Fixture chat',home:true}]}],warning:null});
  assert.deepEqual(calls.map(x=>x[1]),[['bot','list','--environment','local','--json'],['bot','chats','--bot',id,'--environment','local','--json']]);
  assert.equal(JSON.stringify(a).includes('private'),false); await r.fetchRoster(); assert.equal(calls.length,2);
});
test('unsupported, duplicate, timeout and invalid CLI data degrade with backoff',async()=>{
  for(const payload of [{bots:[{id:'not-a-uuid'}]}, {bots:[{id},{id}]}, {bots:'bad'}]){
    let calls=0,clock=100;const r=createBotRoster({executable:'cli',run:async(_,args)=>{calls++;return args[1]==='list'?payload:{chats:[]}},now:()=>clock});
    assert.equal((await r.fetchRoster()).bots.length,0); await r.fetchRoster();const count=calls;assert.ok(count>0);
    clock+=60001;await r.fetchRoster();assert.ok(calls>count);
  }
  const r=createBotRoster({executable:'cli',run:async()=>{throw Error('timeout')}});
  assert.match((await r.fetchRoster()).warning,/unavailable/);
  const ambiguous=createBotRoster({executable:'cli',run:async(_,args)=>args[1]==='list'
    ? {bots:[{id}]} : {chats:[{id:'duplicate'},{id:'duplicate'}]}});
  const partial=await ambiguous.fetchRoster();
  assert.deepEqual(partial.bots,[{name:'Bot',chats:[]}]);
  assert.match(partial.warning,/ambiguous/);
  assert.match((await createBotRoster({executable:null}).fetchRoster()).warning,/CLI location/);
});
test('only a CLI tied to the running Windows app is selected',()=>{
  assert.equal(localCli('linux','/x','/x/node'),null);
  assert.equal(localCli('win32',null,'C:\\tools\\node.exe'),null);
  assert.equal(localCli('win32','C:\\Orca\\resources','C:\\anything'), 'C:\\Orca\\resources\\bin\\orca.exe');
  assert.equal(localCli('win32',null,'C:\\Orca\\Orca.exe'), 'C:\\Orca\\resources\\bin\\orca.exe');
  assert.equal(localCli('win32',null,'C:\\node.exe','C:\\Orca\\resources\\app.asar.unpacked\\worker.js'), 'C:\\Orca\\resources\\bin\\orca.exe');
});
