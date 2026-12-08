// Optional real Chromium regression for the actual HTML panel source. No live Orca data.
// DECK_TEST_PLAYWRIGHT / DECK_TEST_ESBUILD can name an existing local install.
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require(process.env.DECK_TEST_PLAYWRIGHT || 'playwright');
const esbuild = require(process.env.DECK_TEST_ESBUILD || 'esbuild');
const root = join(__dirname, '../src');
const row = (id, botHome, unread) => ({ id, title: id, botHome, unread, source: 'orca',
  workspaceId: botHome ? 'bot' : 'workers', workspace: 'Fixture', hostId: 'local', provider: 'test',
  sessionId: id, terminalId: null, tabId: id, titleExact: true, status: 'done', stateChangedAt: Date.now() });
const snapshot = { sessions: [row('parent', true, false), row('owner', true, null),
  row('unread', false, true), row('read', false, false), row('unknown', false, null)],
  checkedAt: Date.now(), focusedWorkspaceId: null,
  warnings: ['1 saved chat tabs have no workspace in the live inventory; omitted rather than guessing their owner.'], error: null,
  coverage: { workspaces: 185, agentRows: 5, missing: 0, remote: 0, ambiguous: 0, noTab: 0, unreadUnknown: 2, botHomes: 1, botRows: 2, openChatTabs: 5 },
  relations: [{ from: 'parent', to: 'unread', kind: 'parent', label: 'Verified creating session' },
    { from: 'owner', to: 'read', kind: 'owner', label: 'Verified Bot owner; exact creating chat unknown' }] };
Object.assign(snapshot.sessions[0], { title: '主聊天', botHomeChat: true, botName: 'Fixture Bot' });
Object.assign(snapshot.sessions[1], { title: 'Home', botHomeChat: false, botName: 'Fixture Bot' });
Object.assign(snapshot.sessions[2], { branch: 'refs/heads/feature/deck' });
let avatarFile = 'fixture.png';
const avatarPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
(async () => {
  const bundle = await esbuild.build({ entryPoints: [join(root, 'dots.ts')], bundle: true, write: false, format: 'esm', platform: 'browser' });
  const init = `window.fixture=${JSON.stringify(snapshot)};window.currentSession='parent';window.callbacks=[];window.orca={plugin:{request:async(name)=>name==='deck.active'?{id:window.currentSession}:name==='deck.open'?{ok:false,exact:false,message:'Fixture failed activation'}:window.fixture,on:(_,fn)=>{window.callbacks.push(fn);return{dispose(){}}}}};window.fixtureUpdate=(id,unread)=>{window.fixture.sessions=window.fixture.sessions.map(r=>r.id===id?{...r,unread}:r);window.callbacks.forEach(fn=>fn(window.fixture))};`;
  const server = createServer((request, response) => {
    if (request.url === '/dots.ts') { response.setHeader('Content-Type', 'text/javascript'); response.end(bundle.outputFiles[0].text); }
    else if (request.url === '/dots.css') { response.setHeader('Content-Type', 'text/css'); response.end(readFileSync(join(root, 'dots.css'))); }
    else if (request.url === '/bot-layout.local.json') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify([{ homeWorkspaceId: 'bot', avatar: avatarFile, children: [] }])); }
    else if (request.url.startsWith('/avatars/')) { response.setHeader('Content-Type', 'image/png'); response.end(avatarPng); }
    else { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(readFileSync(join(root, 'dots.html'), 'utf8').replace('<head>', `<head><script>${init}</script>`)); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 515, height: 965 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      if (!localStorage.getItem('session-deck.controls.v1')) {
        localStorage.setItem('session-deck.controls.v1', JSON.stringify({ focused: true }));
      }
    });
    let releaseLayout;
    const layoutReady = new Promise(resolve => { releaseLayout = resolve; });
    await page.route('**/bot-layout.local.json', async route => { await layoutReady; await route.continue(); });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.locator('[data-id="unread"]').waitFor();
    await page.locator('[data-id="parent"][aria-current="true"]').waitFor();
    assert.equal(await page.locator('[data-id="parent"] .session-name').evaluate(node => {
      const style = getComputedStyle(node);
      return style.borderBottomWidth === '1px' && style.borderBottomColor === style.color;
    }), true);
    await page.evaluate(() => { window.currentSession = 'owner'; });
    await page.locator('[data-id="owner"][aria-current="true"]').waitFor();
    assert.equal(await page.locator('[aria-current="true"]').count(), 1);
    await page.locator('#show-names').uncheck();
    assert.deepEqual(await page.locator('[data-id="owner"]').evaluate(node => {
      const style = getComputedStyle(node, '::after');
      return [style.width, style.height, style.borderRadius, style.translate];
    }), ['5px', '5px', '50%', '-50% -50%']);
    await page.locator('#show-names').check();
    await page.evaluate(() => { window.currentSession = null; });
    await page.locator('[aria-current="true"]').waitFor({ state: 'detached' });
    assert.equal(await page.locator('#inventory-count').textContent(), '5 / 5 sessions');
    assert.deepEqual(await page.locator('#filters input, #filters select').evaluateAll(nodes => nodes.map(node => node.id)),
      ['search', 'state', 'completed', 'show-names', 'show-connections']);
    assert.equal(await page.getByRole('checkbox', { name: 'Show names', exact: true }).isChecked(), true);
    assert.equal(await page.locator('#inventory-details').getAttribute('open'), null);
    assert.equal(await page.locator('#inventory-facts').isVisible(), false);
    assert.equal(await page.locator('#inventory-notes-count').textContent(), '1 note');
    const detailsToggle = page.locator('#inventory-details summary');
    const collapsedPosition = await detailsToggle.boundingBox();
    await detailsToggle.click();
    assert.deepEqual(await detailsToggle.boundingBox(), collapsedPosition);
    assert.equal(await page.locator('#inventory-facts').isVisible(), true);
    assert.equal(await page.locator('#inventory-notes').textContent(), '1 saved tab skipped — workspace unavailable.');
    await page.locator('#search').fill('unread');
    assert.equal(await page.locator('#inventory-filtered').textContent(), '4 filtered');
    assert.equal(await page.locator('#inventory-details').getAttribute('open'), '');
    await page.locator('#search').fill('nothing-matches');
    assert.equal(await page.locator('#notice').textContent(), 'No sessions match these filters.');
    await page.locator('#search').fill('');
    await page.locator('#inventory-details summary').click();
    assert.equal(await page.locator('[data-id="parent"] .session-name').textContent(), 'Fixture Bot');
    assert.equal(await page.locator('[data-id="parent"] .session-name').evaluate(node => getComputedStyle(node).fontWeight), '700');
    assert.equal(await page.locator('[data-id="owner"] .session-name').textContent(), 'Home');
    assert.equal(await page.locator('[data-id="owner"] .session-name').evaluate(node => getComputedStyle(node).fontWeight), '400');
    assert.equal(await page.locator('#bot-deck img').count(), 0);
    releaseLayout();
    await page.waitForFunction(() => [...document.querySelectorAll('#bot-deck img')].length === 2 &&
      [...document.querySelectorAll('#bot-deck img')].every(image => image.complete && image.naturalWidth > 0));
    const originalLamp = await page.locator('[data-id="parent"] .lamp').elementHandle();
    avatarFile = 'updated.png';
    await page.locator('#refresh').click();
    await page.waitForFunction(() => document.querySelector('#refresh-status').textContent === 'Refreshed');
    await page.waitForFunction(() => [...document.querySelectorAll('#bot-deck img')].every(image => image.getAttribute('src') === './avatars/updated.png' && image.complete && image.naturalWidth > 0));
    assert.equal(await originalLamp.evaluate(node => node === document.querySelector('[data-id="parent"] .lamp')), true);
    const counts = () => page.evaluate(() => ({ paths: document.querySelectorAll('#links path:not(.link-flow)').length,
      active: document.querySelectorAll('#links .active-link').length, nodes: document.querySelectorAll('.linked-node').length }));
    assert.equal(await page.locator('#show-connections').isChecked(), true);
    assert.deepEqual(await counts(), { paths: 2, active: 0, nodes: 0 });
    assert.equal(await page.locator('#links path').first().evaluate(path => /^M [\d.]+ [\d.]+ C /.test(path.getAttribute('d'))), true);
    await page.locator('[data-id="unread"]').hover();
    assert.equal(await page.locator('#tooltip').textContent(), '[feature/deck] unread\nDone / Unread\nClick to activate this tab');
    assert.deepEqual(await counts(), { paths: 2, active: 1, nodes: 2 });
    await page.mouse.move(510, 950);
    await page.locator('#show-connections').focus();
    await page.keyboard.press('Tab'); // Real keyboard focus enters parent Bot.
    assert.equal(await page.locator('[data-id="parent"]').evaluate(node => node.matches(':focus-visible')), true);
    assert.equal(await page.locator('#tooltip').textContent(), '[Fixture Bot] 主聊天\nDone / Read\nClick to activate this tab');
    assert.deepEqual(await counts(), { paths: 2, active: 1, nodes: 2 });
    await page.keyboard.press('Tab'); // Owner fallback is visually/semantically distinct.
    assert.equal(await page.locator('#tooltip').textContent(), '[Fixture Bot] Home\nDone / Unread state unknown\nClick to activate this tab');
    await page.locator('#show-connections').uncheck();
    assert.deepEqual(await counts(), { paths: 0, active: 0, nodes: 0 });
    await page.reload(); await page.locator('[data-id="unread"]').waitFor();
    assert.equal(await page.locator('#show-connections').isChecked(), false);
    await page.locator('#show-connections').check();
    const visual = id => page.locator(`[data-id="${id}"] .lamp`).evaluate(node => ({ animation: getComputedStyle(node).animationName, opacity: getComputedStyle(node).opacity }));
    assert.equal((await visual('unread')).animation, 'breathe-unread');
    assert.deepEqual(await visual('read'), { animation: 'none', opacity: '0.75' });
    assert.deepEqual(await visual('unknown'), { animation: 'none', opacity: '1' });
    await page.locator('[data-id="unread"]').click();
    await page.waitForFunction(() => document.querySelector('#feedback').textContent.includes('failed'));
    assert.equal(await page.locator('[data-id="unread"]').getAttribute('data-unread'), 'true');
    await page.evaluate(() => window.fixtureUpdate('unread', false));
    assert.deepEqual(await visual('unread'), { animation: 'none', opacity: '0.75' });
    await page.evaluate(() => window.fixtureUpdate('unread', true));
    assert.equal((await visual('unread')).animation, 'breathe-unread');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal((await visual('unread')).animation, 'none');
    for (const width of [320, 375, 414, 768]) {
      await page.setViewportSize({ width, height: 740 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.locator('#inventory-details').evaluate(node => { node.open = true; });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.locator('#inventory-details').evaluate(node => { node.open = false; });
    }
    await page.setViewportSize({ width: 515, height: 965 });
    if (process.env.DECK_TEST_SCREENSHOT) {
      await page.screenshot({ path: process.env.DECK_TEST_SCREENSHOT });
      await page.locator('#inventory-details').evaluate(node => { node.open = true; });
      await page.screenshot({ path: process.env.DECK_TEST_SCREENSHOT.replace(/\.png$/, '-expanded.png') });
    }
    await page.evaluate(() => {
      window.fixture.error = 'Fixture inventory offline';
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    assert.equal(await page.locator('#notice').isVisible(), true);
    assert.equal(await page.locator('#notice').textContent(), 'Fixture inventory offline');
    assert.equal(await page.locator('#notice').getAttribute('data-error'), 'true');
    await page.locator('#refresh').click();
    await page.waitForFunction(() => document.querySelector('#refresh-status').textContent === 'Refresh failed');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checks: ['late-avatar-layout', 'refresh-avatar-source', 'stable-lamp', 'default-on', 'saved-off', 'child-hover', 'keyboard-parent', 'owner-label', 'curves', 'read/unread/unknown', 'failed-open-preserves-unread', 'read-to-new-unread', 'narrow-layout'], errors: 0 }));
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
