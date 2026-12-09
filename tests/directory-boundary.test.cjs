const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readGitTree, verify } = require('../scripts/directory-boundary.cjs');
const files = readGitTree();
test('directory Git release contains only reviewed sources and its original grants', () => verify(files));
test('stray payloads, changed grants, and private runtime imports fail the boundary', () => {
  const cases = [
    ['vendor/unexpected.cjs','module.exports={}'],
    ['orca-plugin.json', JSON.stringify({ ...JSON.parse(files.get('orca-plugin.json')), capabilities:[{kind:'storage:own'}] })],
    ['src/worker.ts', files.get('src/worker.ts') + '\nimport "./unlisted-adapter";'],
    ['src/worker.ts', files.get('src/worker.ts') + '\nrequire("node:net");'],
  ];
  for (const [name, value] of cases) assert.throws(() => verify(new Map(files).set(name, value)));
});
