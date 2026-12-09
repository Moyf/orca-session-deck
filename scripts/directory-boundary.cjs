// Verify the tracked Git tree shipped to Orca, not a developer's untracked working files.
const { execFileSync } = require('node:child_process');
const { posix: path } = require('node:path');
const metadata = [
  '.gitattributes', '.gitignore', '.github/workflows/directory-boundary.yml', 'CHANGELOG.md',
  'LICENSE', 'README.md', 'README.zh-CN.md', 'orca-plugin.json', 'shared-core.json', 'tsconfig.json',
  'assets/cover.png', 'assets/sessions.png', 'assets/settings.png', 'assets/banner.png',
  'scripts/directory-boundary.cjs', 'scripts/dots-smoke.cjs', 'tests/directory-boundary.test.cjs',
  'tests/filter-settings.test.cjs', 'tests/timestamp-fixture.cjs', 'tests/timestamp-fixture.d.cts', 'tests/timestamps.test.cjs', 'tests/bot-roster.test.cjs',
];
const runtime = ['src/worker.ts', 'src/directory-adapter.ts', 'src/session-timestamps.cjs', 'src/session-timestamps.d.cts', 'src/bot-roster.cjs', 'src/bot-roster.d.cts'];
const ui = ['src/panel.tsx'];
const tests = ['bot-layout', 'inactive-bots', 'inventory-view', 'light-visuals', 'worker'].map(n => 'src/'+n+'.test.ts').concat('src/panel.test.tsx', 'src/panel.check.ts');
const publicModules = new Set(['orca', 'orca/worker', 'node:path', 'node:sqlite', 'node:child_process', 'node:os']);
const expectedGrants = ['agent:read', 'settings:own', 'workspace:read', 'workspace:write'];
const json = (files, name) => JSON.parse(files.get(name));
function verify(files) {
  const spec = json(files, 'shared-core.json'), manifest = json(files, 'orca-plugin.json');
  if (manifest.id !== 'session-deck' || manifest.repository !== 'https://github.com/Moyf/orca-session-deck' ||
      manifest.main !== 'src/worker.ts' || manifest.execution !== 'trusted-worker' ||
      manifest.contributes?.panels?.length !== 1 || manifest.contributes.panels[0].entry !== 'src/dots.html' ||
      JSON.stringify(manifest.capabilities.map(v => v.kind).sort()) !== JSON.stringify(expectedGrants))
    throw new Error('Unexpected directory manifest, entry point, or grants');
  if (spec.schemaVersion !== 1 || !Array.isArray(spec.files) ||
      spec.files.some(n => !/^src\/[a-z][a-z-]+\.(?:ts|css|html)$/.test(n) || runtime.includes(n)) ||
      !spec.files.includes('src/dots.html') || !spec.files.includes('src/deck-worker.ts') ||
      JSON.stringify(spec.directoryAdapterFiles) !== JSON.stringify(runtime.slice(1)))
    throw new Error('Invalid shared source boundary');
  const allowed = new Set([...metadata, ...runtime, ...ui, ...tests, ...spec.files]);
  for (const name of allowed) if (!files.has(name)) throw new Error('Missing reviewed file: '+name);
  for (const [name, src] of files) {
    if (!allowed.has(name)) throw new Error('Unexpected directory payload: '+name);
    if (!name.startsWith('src/') || tests.includes(name)) continue;
    if (/orca-runtime\.json|orca-local-rpc|session\.tabs\.activate|agentActivity\.setRead|moyf\.session-deck-plus/i.test(src))
      throw new Error('Forbidden implementation in '+name);
    // The directory has no installed dependencies. Constrain literal imports to reviewed source
    // or supported platform modules, and keep all SQLite access in the timestamp reader.
    for (const [, target] of src.matchAll(/(?:\bfrom\s+|\bimport\s*(?:\(\s*)?|\brequire\(\s*)["']([^"']+)["']/g)) {
      if (!target.startsWith('.')) {
        if (!publicModules.has(target) || (target.startsWith('node:') &&
          !(name === 'src/session-timestamps.cjs' && ['node:path','node:sqlite'].includes(target)) &&
          !(name === 'src/bot-roster.cjs' && ['node:path','node:os','node:child_process'].includes(target))))
          throw new Error('Unexpected module '+target+' in '+name);
      } else {
        const base = path.normalize(path.join(path.dirname(name), target));
        if (![base,base+'.ts',base+'.tsx'].some(n => (runtime.includes(n) || spec.files.includes(n) || ui.includes(n)) && files.has(n)))
          throw new Error('Import outside the directory runtime in '+name+': '+target);
      }
    }
  }
}
function readGitTree(ref = 'HEAD') {
  const git = (...args) => execFileSync('git', args, { encoding:'utf8', maxBuffer:8*1024*1024 });
  const files = new Map();
  for (const entry of git('ls-tree','-rz',ref).split('\0').filter(Boolean)) {
    const [header, name] = entry.split('\t');
    if (!/^100(?:644|755) blob /.test(header)) throw new Error('Unreviewable entry: '+name);
    files.set(name, git('cat-file','blob',header.split(' ')[2]));
  }
  return files;
}
module.exports = { readGitTree, verify };
