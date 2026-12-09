const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_CONTROLS, readControls, timeRangeStart } = require('../src/filter-settings.ts');
test('preferences preserve valid ranges and migrate neither legacy sleeping bots nor invalid saved ranges', () => {
  for (const completed of ['hide','30','60','180','360','today','4320','all']) {
    assert.equal(readControls({ completed }).completed, completed);
  }
  for (const bad of [null, '', '-1', '5', 180, [], {}, true]) {
    assert.equal(readControls({completed: bad}).completed, '60');
  }
  assert.deepEqual(readControls({ hideSleepingBots: true }), DEFAULT_CONTROLS);
  const custom = { state:'waiting',completed:'today',layout:'grid',sort:'message',showNames:false,
    showConnections:false,hideInactiveBots:true,hidePausedBots:true,hideSleepingWorkers:true };
  assert.deepEqual(readControls(custom), custom);
});
test('time windows share one cutoff; today uses local calendar midnight and disabled options have none', () => {
  const now = new Date(2026, 7, 15, 20, 42).getTime();
  for (const mins of [30,60,180,360,4320]) assert.equal(timeRangeStart(String(mins), now), now - mins*60000);
  assert.equal(timeRangeStart('today', now), new Date(2026, 7, 15).getTime());
  for (const empty of ['hide','all','bogus','0']) assert.equal(timeRangeStart(empty,now), null);
  assert.equal(timeRangeStart('today',NaN), null);
});
