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
Object.assign(snapshot.sessions[0], { title: '主聊天', botHomeChat: true, botName: 'Fixture Bot', sleepingBot: true });
Object.assign(snapshot.sessions[1], { title: 'Home', botHomeChat: false, botName: 'Fixture Bot', pausedBot: true });
Object.assign(snapshot.sessions[2], { branch: 'refs/heads/feature/deck' });
Object.assign(snapshot.sessions[2], { createdAt: 100, lastMessageAt: 300 });
Object.assign(snapshot.sessions[3], { createdAt: 300, lastMessageAt: 100, sleepingWorker: true });
let avatarFile = 'fixture.png';
const avatarPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
(async () => {
  const bundle = await esbuild.build({ entryPoints: [join(root, 'dots.ts')], bundle: true, write: false, format: 'esm', platform: 'browser' });
  const init = `window.fixture=${JSON.stringify(snapshot)};window.currentSession='parent';window.callbacks=[];window.requests=[];window.cacheMode=location.search.slice(1);window.cached=window.cacheMode.startsWith('cold')?null:structuredClone(window.fixture);window.oldFixture=structuredClone(window.fixture);window.delayed=new Promise((resolve,reject)=>{window.resolveRefresh=(mode)=>mode==='fail'?reject(Error('offline')):resolve(mode==='empty'?{...window.fixture,sessions:[]}:mode==='stale'?window.oldFixture:window.fixture)});window.orca={settings:{get:async()=>"cli",set:async(_,v)=>{window.lastSource=v}},plugin:{request:async(name,data)=>{window.requests.push(name);if(name==='deck.openBotChat')window.lastBotRequest=data;return name==='deck.peek'?window.cached:name==='deck.get'&&window.cacheMode?window.delayed:name==='deck.active'?{id:window.currentSession}:name==='deck.open'?(window.fixture.hostApiOnly?{ok:true,exact:false,message:'Workspace open requested. Select the chat in Orca.'}:{ok:false,exact:false,message:'Fixture failed activation'}):window.fixture},on:(_,fn)=>{window.callbacks.push(fn);return{dispose(){}}}}};window.fixtureUpdate=(id,unread)=>{window.fixture.sessions=window.fixture.sessions.map(r=>r.id===id?{...r,unread}:r);window.callbacks.forEach(fn=>fn(window.fixture))};`;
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
    browser = await chromium.launch({ headless: true, executablePath: process.env.DECK_TEST_CHROMIUM });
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
    const settings = page.getByRole('button', { name: 'Settings' });
    assert.equal(await page.locator('#settings-options').isVisible(), false);
    assert.equal(await page.locator('#search').isVisible(), true);
    const border = () => page.locator('#settings-options').evaluate(node => getComputedStyle(node).borderBottomWidth);
    assert.equal(await border(), '0px');
    await settings.click();
    assert.equal(await border(), '1px');
    assert.equal(await settings.getAttribute('aria-expanded'), 'true');
    await page.locator('#layout').focus();
    await page.keyboard.press('Escape');
    assert.equal(await settings.getAttribute('aria-expanded'), 'false');
    assert.equal(await border(), '0px');
    assert.equal(await settings.evaluate(node => node === document.activeElement), true);
    await settings.click();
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
      return [style.width, style.height, style.top, style.left, style.translate, style.clipPath, style.backgroundColor];
    }), ['7px', '6px', '-2px', '16px', '-50%', 'polygon(0px 0px, 100% 0px, 50% 100%)', 'rgb(230, 121, 125)']);
    await page.locator('#show-names').check();
    await page.evaluate(() => { window.currentSession = null; });
    await page.locator('[aria-current="true"]').waitFor({ state: 'detached' });
    assert.equal(await page.locator('#inventory-count').textContent(), '5 / 5 sessions');
    assert.deepEqual(await page.locator('#filters input, #filters select').evaluateAll(nodes => nodes.map(node => node.id)),
      ['session-source', 'layout', 'sort', 'show-names', 'show-connections', 'state', 'completed',
        'hide-inactive-bots', 'hide-paused-bots', 'hide-sleeping-workers', 'search']);
    const settingsBox = await page.locator('#settings-options').boundingBox();
    assert.equal(await page.locator('#session-source').inputValue(), 'cli');
    await page.locator('#session-source').selectOption('host');
    assert.equal(await page.evaluate(() => window.lastSource), 'host');
    const searchBox = await page.locator('#search').boundingBox();
    assert.ok(settingsBox.y + settingsBox.height <= searchBox.y);
    assert.equal(await page.locator('#filters').evaluate(node => getComputedStyle(node).borderBottomWidth), '0px');
    assert.equal(await page.locator('#hide-inactive-bots').isChecked(), false);
    await page.locator('#hide-inactive-bots').check();
    await page.locator('#hide-inactive-bots').uncheck();
    assert.equal(await page.getByRole('combobox', { name: 'Time range' }).count(), 1);
    assert.equal(await page.getByRole('checkbox', { name: 'Show names', exact: true }).isChecked(), true);
    assert.equal(await page.locator('#inventory-details').getAttribute('open'), null);
    assert.equal(await page.locator('#inventory-facts').isVisible(), false);
    const detailsToggle = page.locator('#inventory-details summary');
    assert.equal(await detailsToggle.textContent(), 'Details');
    const footer = page.locator('#inventory');
    const footerPosition = await footer.boundingBox();
    assert.equal(footerPosition.y + footerPosition.height, 965);
    const collapsedPosition = await detailsToggle.boundingBox();
    await detailsToggle.click();
    assert.deepEqual(await detailsToggle.boundingBox(), collapsedPosition);
    const expanded = await page.locator('.inventory-detail-body').boundingBox();
    assert.ok(expanded.y + expanded.height < footerPosition.y);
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
    const sessionOrder = () => page.locator('#deck .light-button').evaluateAll(nodes => nodes.map(node => node.dataset.id));
    assert.equal(await page.locator('#sort').inputValue(), 'default');
    assert.deepEqual(await sessionOrder(), ['unread', 'read', 'unknown']);
    await page.locator('#sort').selectOption('created');
    assert.deepEqual(await sessionOrder(), ['read', 'unread', 'unknown']);
    await page.locator('#sort').selectOption('message');
    assert.deepEqual(await sessionOrder(), ['unread', 'read', 'unknown']);
    await page.locator('#sort').selectOption('name');
    assert.deepEqual(await sessionOrder(), ['read', 'unknown', 'unread']);
    assert.deepEqual(await page.locator('#bot-deck .light-button').evaluateAll(nodes => nodes.map(node => node.dataset.id)), ['parent', 'owner']);
    await page.locator('#sort').selectOption('default');
    assert.deepEqual(await sessionOrder(), ['unread', 'read', 'unknown']);
    assert.equal(await page.locator('#bot-deck img').count(), 0);
    releaseLayout();
    await page.waitForFunction(() => [...document.querySelectorAll('#bot-deck img')].length === 2 &&
      [...document.querySelectorAll('#bot-deck img')].every(image => image.complete && image.naturalWidth > 0));
    const originalLamp = await page.locator('[data-id="parent"] .lamp').elementHandle();
    avatarFile = 'updated.png';
    await page.locator('#refresh').click();
    await page.waitForFunction(() => document.querySelector('#refresh').dataset.state === 'done');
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
    await page.evaluate(() => {
      window.fixture.relations.push({ from: 'parent', to: 'unknown', kind: 'parent' });
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    assert.deepEqual(await page.locator('.sibling-node').evaluateAll(nodes => nodes.map(node => node.dataset.id)), ['unknown']);
    const siblingLink = page.locator('#links .sibling-link');
    assert.equal(await siblingLink.count(), 1);
    assert.deepEqual(await siblingLink.evaluate(path => {
      const style = getComputedStyle(path);
      return [style.strokeDasharray, style.animationName, style.strokeOpacity];
    }), ['none', 'none', '0.4']);
    assert.equal(await page.locator('#links .link-flow').count(), 1);
    assert.deepEqual(await counts(), { paths: 3, active: 1, nodes: 2 });
    await page.mouse.move(510, 950);
    await page.locator('#search').focus();
    await page.keyboard.press('Tab'); // Real keyboard focus enters parent Bot.
    assert.equal(await page.locator('[data-id="parent"]').evaluate(node => node.matches(':focus-visible')), true);
    assert.equal(await page.locator('#tooltip').textContent(), '[Fixture Bot] 主聊天\nDone / Read\nClick to activate this tab');
    assert.deepEqual(await counts(), { paths: 3, active: 2, nodes: 3 });
    assert.equal(await page.locator('.sibling-node, #links .sibling-link').count(), 0);
    await page.keyboard.press('Tab'); // Owner fallback is visually/semantically distinct.
    assert.equal(await page.locator('#tooltip').textContent(), '[Fixture Bot] Home\nDone / Unread state unknown\nClick to activate this tab');
    await page.locator('#show-connections').uncheck();
    assert.deepEqual(await counts(), { paths: 0, active: 0, nodes: 0 });
    await page.reload(); await page.locator('[data-id="unread"]').waitFor();
    assert.equal(await page.locator('#show-connections').isChecked(), false);
    assert.equal(await page.locator('#settings-options').isVisible(), false);
    await settings.click();
    await page.locator('#show-connections').check();
    const botFilters = page.getByRole('group', { name: 'Filters' });
    assert.deepEqual(await page.locator('#settings-options fieldset legend').allTextContents(), ['Display', 'Filters']);
    for (const [label, affected] of [
      ['Hide paused bots', 'owner'], ['Hide inactive worker workspaces', 'read'],
    ]) {
      const control = botFilters.getByRole('checkbox', { name: label });
      assert.equal(await control.isChecked(), false);
      await control.check();
      assert.equal(await page.locator(`[data-id="${affected}"]`).count(), 0);
    }
    assert.equal(await page.locator('#inventory-count').textContent(), '3 / 5 sessions');
    await page.reload();
    await page.locator('[data-id="unread"]').waitFor();
    assert.equal(await page.locator('#inventory-count').textContent(), '3 / 5 sessions');
    await settings.click();
    for (const control of await botFilters.locator('#hide-paused-bots, #hide-sleeping-workers').all()) {
      assert.equal(await control.isChecked(), true);
      await control.uncheck();
    }
    // A real HTML interaction checks the new setting and old preference independently.
    await page.evaluate(() => {
      window.currentSession = 'parent';
      window.fixture.sessions.push({ ...window.fixture.sessions[0], id: 'old-bot', sessionId: 'old-bot',
        tabId: 'old-bot', workspaceId: 'old-home', botId: 'old-bot-id', botHomeChat: false,
        sleepingBot: false, pausedBot: false, lastMessageAt: Date.now() - 2 * 60 * 60 * 1000 });
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    await page.locator('[data-id="parent"][aria-current="true"]').waitFor();
    await page.locator('[data-id="old-bot"]').waitFor();
    await page.locator('#hide-inactive-bots').check();
    assert.equal(await page.locator('[data-id="old-bot"]').count(), 0);
    await page.locator('#completed').selectOption('all');
    assert.equal(await page.locator('[data-id="old-bot"]').count(), 1);
    await page.locator('#completed').selectOption('60');
    assert.equal(await page.locator('[data-id="old-bot"]').count(), 0);
    await page.reload(); await settings.click();
    assert.equal(await page.locator('#hide-inactive-bots').isChecked(), true);
    await page.locator('#hide-inactive-bots').uncheck();
    const visual = id => page.locator(`[data-id="${id}"] .lamp`).evaluate(node => ({ animation: getComputedStyle(node).animationName, opacity: getComputedStyle(node).opacity }));
    assert.equal((await visual('unread')).animation, 'breathe-unread');
    assert.deepEqual(await visual('read'), { animation: 'none', opacity: '0.75' });
    assert.deepEqual(await visual('unknown'), { animation: 'none', opacity: '1' });
    await page.locator('[data-id="unread"]').click();
    await page.waitForFunction(() => document.querySelector('#feedback').textContent.includes('failed'));
    assert.equal(await page.locator('[data-id="unread"]').getAttribute('data-unread'), 'true');
    // Drive the real button handler: a second row supersedes the old request,
    // duplicate pending clicks do not resend, and stale replies cannot repaint it.
    await page.evaluate(() => {
      const request = window.orca.plugin.request;
      window.opens = [];
      window.orca.plugin.request = (name, input, options) => name !== 'deck.open' ? request(name, input, options) :
        new Promise(resolve => { window.opens.push({ id: input.id, input, options, resolve }); });
    });
    await page.locator('[data-id="unread"]').click();
    await page.locator('[data-id="unread"]').click();
    assert.equal(await page.evaluate(() => window.opens.length), 1);
    assert.equal(await page.evaluate(() => Object.values(window.opens[0].input).every(v => v !== undefined)), true);
    await page.locator('[data-id="read"]').click();
    assert.deepEqual(await page.evaluate(() => window.opens.map(o => [o.id, o.options.signal.aborted])), [['unread', true], ['read', false]]);
    await page.evaluate(() => window.opens[1].resolve({ ok: true, exact: true, message: 'New target confirmed' }));
    await page.waitForFunction(() => document.querySelector('#feedback').textContent === 'New target confirmed');
    await page.evaluate(() => window.opens[0].resolve({ ok: false, exact: false, message: 'Stale old failure' }));
    assert.equal(await page.locator('#feedback').textContent(), 'New target confirmed');
    assert.equal(await page.locator('[aria-busy="true"]').count(), 0);
    await page.evaluate(() => window.fixtureUpdate('unread', false));
    assert.deepEqual(await visual('unread'), { animation: 'none', opacity: '0.75' });
    await page.evaluate(() => window.fixtureUpdate('unread', true));
    assert.equal((await visual('unread')).animation, 'breathe-unread');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal((await visual('unread')).animation, 'none');
    await page.evaluate(() => {
      window.fixture.sessions = window.fixture.sessions.map(r => r.botHome ? r : { ...r, title: `${r.title} — A lengthy session title to exercise narrow grid columns` });
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    await page.setViewportSize({ width: 390, height: 740 });
    assert.equal(await page.locator('#layout').inputValue(), 'flow');
    assert.equal(await page.locator('#deck').evaluate(node => getComputedStyle(node).display), 'flex');
    const [first, second, third] = await page.locator('#deck .light-button').evaluateAll(nodes => nodes.map(node => {
      const { x, y, width } = node.getBoundingClientRect();
      return { x, y, width };
    }));
    assert.equal(first.y, second.y);
    assert.equal(first.width, second.width);
    assert.ok(second.x > first.x && third.y > first.y);
    assert.equal(await page.locator('#deck .session-name').first().evaluate(node => node.scrollWidth > node.clientWidth), true);
    await page.evaluate(() => {
      window.fixture.sessions = window.fixture.sessions.map(r => r.id === 'unknown' ? { ...r, title: 'Short' } : r);
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    assert.ok((await page.locator('[data-id="unknown"]').boundingBox()).width < first.width);
    await page.locator('#layout').selectOption('grid');
    await page.locator('#sort').selectOption('created');
    assert.equal(await page.locator('#deck').evaluate(node => getComputedStyle(node).display), 'grid');
    assert.equal((await page.locator('[data-id="unknown"]').boundingBox()).width,
      (await page.locator('[data-id="unread"]').boundingBox()).width);
    await page.reload();
    await page.locator('[data-id="unread"]').waitFor();
    await settings.click();
    assert.equal(await page.locator('#sort').inputValue(), 'created');
    await page.locator('#sort').selectOption('default');
    assert.equal(await page.locator('#layout').inputValue(), 'grid');
    await page.setViewportSize({ width: 265, height: 740 });
    const doubleColumn = await page.locator('#deck .light-button').evaluateAll(nodes => nodes.slice(0, 3).map(node => node.getBoundingClientRect().y));
    assert.equal(doubleColumn[1], doubleColumn[0]);
    assert.ok(doubleColumn[2] > doubleColumn[0]);
    await page.setViewportSize({ width: 245, height: 740 });
    const singleColumn = await page.locator('#deck .light-button').evaluateAll(nodes => nodes.slice(0, 2).map(node => node.getBoundingClientRect().y));
    assert.ok(singleColumn[1] > singleColumn[0]);
    await page.locator('#show-names').uncheck();
    assert.equal(await page.locator('#deck').evaluate(node => getComputedStyle(node).display), 'flex');
    await page.locator('#show-names').check();
    for (const layout of ['grid', 'flow']) {
      await page.locator('#layout').selectOption(layout);
      for (const width of [265, 320, 375, 414, 768]) {
        await page.setViewportSize({ width, height: 740 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        assert.equal(await border(), '1px');
        await page.locator('#inventory-details').evaluate(node => { node.open = true; });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.locator('#inventory-details').evaluate(node => { node.open = false; });
      }
    }
    await page.setViewportSize({ width: 515, height: 965 });
    await page.evaluate(() => {
      const initial = window.fixture.sessions.find(row => row.id === 'unread');
      window.fixture.sessions.push(...Array.from({length: 100}, (_, i) => ({...initial, id: `extra-${i}`, title: `Long session ${i} — enough text to occupy a column`})));
      window.callbacks.forEach(fn => fn(window.fixture));
      document.querySelector('#session-scroll').scrollTop = 1000;
    });
    assert.ok(await page.locator('#session-scroll').evaluate(node => node.scrollTop > 0));
    const scrolledFooter = await footer.boundingBox();
    assert.equal(scrolledFooter.y + scrolledFooter.height, 965);
    await detailsToggle.click();
    assert.deepEqual(await footer.boundingBox(), scrolledFooter);
    assert.ok((await page.locator('.inventory-detail-body').boundingBox()).y < scrolledFooter.y);
    await detailsToggle.click();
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
    assert.equal(await page.locator('#notice').textContent(), '状态未更新，显示上次结果。');
    assert.equal(await page.locator('#notice').getAttribute('data-error'), 'true');
    await page.locator('#refresh').click();
    await page.waitForFunction(() => document.querySelector('#refresh-status').textContent === '状态未更新');
    await page.evaluate(() => {
      window.requests.length = 0;
      window.fixture = { hostApiOnly: true, checkedAt: Date.now(), focusedWorkspaceId: 'sample', warnings: [], error: null,
        sessions: [{ id: 'host-chat', title: 'Chat session', source: 'orca', workspaceId: 'sample',
          workspace: 'Example workspace', hostId: 'local', provider: 'agent', sessionId: 'sample-chat',
          terminalId: null, status: 'waiting', stateChangedAt: Date.now() }] };
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    await page.locator('[data-id="host-chat"]').waitFor();
    if (await settings.getAttribute('aria-expanded') === 'false') await settings.click();
    assert.equal(await page.locator('#show-connections').isVisible(), false);
    assert.equal(await page.locator('#hide-inactive-bots').isVisible(), false);
    assert.equal(await page.locator('#sort option[value="message"]').evaluate(node => node.disabled && node.hidden), true);
    await page.locator('[data-id="host-chat"]').hover();
    assert.match(await page.locator('#tooltip').textContent(), /Click to open the workspace/);
    await page.locator('[data-id="host-chat"]').click();
    assert.match(await page.locator('#feedback').textContent(), /Select the chat/);
    assert.equal(await page.locator('[data-id="host-chat"]').getAttribute('aria-current'), null);
    await page.evaluate(() => {
      const first = window.fixture.sessions[0];
      window.fixture.sessions.push({ ...first, id: 'time-one', createdAt: 100, lastMessageAt: 250 },
        { ...first, id: 'time-two', createdAt: 200, lastMessageAt: 150 });
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    const ordered = () => page.locator('#deck .light-button').evaluateAll(nodes => nodes.map(node => node.dataset.id));
    await page.locator('#sort').selectOption('message');
    assert.deepEqual(await ordered(), ['time-one', 'time-two', 'host-chat']);
    await page.locator('#sort').selectOption('created');
    assert.deepEqual(await ordered(), ['time-two', 'time-one', 'host-chat']);
    await page.evaluate(() => {
      for (const row of window.fixture.sessions) delete row.createdAt;
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    assert.equal(await page.locator('#sort').inputValue(), 'default');
    assert.equal(await page.locator('#sort option[value="message"]').isDisabled(), false);
    await page.evaluate(() => {
      window.fixture.sessions[1].createdAt = 100;
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    assert.equal(await page.locator('#sort').inputValue(), 'created');
    // A local reminder is not native unread. Replacing the turn invalidates a selected acknowledgment.
    await page.evaluate(() => {
      const request = window.orca.plugin.request;
      window.orca.plugin.request = async (name, input, options) => {
        if (name !== 'deck.ack') return request(name,input,options);
        window.lastAck = input;
        const row = window.fixture.sessions.find(r => r.id === input.id && r.reviewTurn === input.reviewTurn);
        if (row) { delete row.reviewTurn; delete row.needsReview; }
        window.callbacks.forEach(fn => fn(window.fixture));
        return { acknowledged: !!row };
      };
      Object.assign(window.fixture.sessions[0], { status: 'done', stateChangedAt: Date.now(), needsReview: true, reviewTurn: 42, navigation:'bot' });
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    await page.locator('[data-id="host-chat"]').hover();
    assert.match(await page.locator('#tooltip').textContent(), /Needs your review \(Session Deck\)[\s\S]*focus this Bot chat/);
    assert.equal(await page.locator('[data-id="host-chat"]').getAttribute('data-unread'),'unknown');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.equal((await visual('host-chat')).animation, 'breathe-unread');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal((await visual('host-chat')).animation, 'none');
    assert.equal(await page.locator('#review-actions, #review-target, #acknowledge').count(), 0);
    // The compact Bot button requests a uniquely verified Home on activation.
    await page.evaluate(() => {
      window.fixture.botRoster = [
        { id: '11111111-1111-4111-8111-111111111111', name: '🧑‍💻 Example Bot with a deliberately long name', chats: [
          { id: '22222222-2222-4222-8222-222222222222', title: 'Home title', home: true }, { id: '33333333-3333-4333-8333-333333333333', title: 'Side title', home: false },
        ] },
        { name: '', chats: [] },
      ];
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    assert.equal(await page.locator('#bot-roster').isVisible(), true);
    assert.equal(await page.locator('#bot-roster .roster-avatar').first().textContent(), '🧑‍💻');
    assert.equal(await page.locator('#bot-roster .roster-avatar').last().textContent(), '?');
    assert.equal(await page.locator('#bot-roster .lamp, #bot-roster a').count(), 0);
    assert.equal(await page.locator('#bot-roster .roster-home').count(), 2);
    const rosterHome = page.locator('#bot-roster .roster-home').first();
    assert.match(await rosterHome.getAttribute('aria-label'), /Open .* Home chat/);
    assert.equal(await page.locator('#bot-roster .roster-home').last().isDisabled(), true);
    await rosterHome.focus();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => {
      const request = window.orca.plugin.request;
      window.orca.plugin.request = (name, input, options) => name === 'deck.openBotChat'
        ? new Promise(resolve => { window.finishBotOpen = resolve; window.lastBotRequest = input; window.requests.push(name); })
        : request(name, input, options);
    });
    await page.keyboard.press('Enter');
    assert.equal(await rosterHome.getAttribute('aria-busy'), 'true');
    assert.equal(await rosterHome.locator('.roster-avatar').evaluate(node => getComputedStyle(node).animationName), 'opening');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await rosterHome.locator('.roster-avatar').evaluate(node => getComputedStyle(node).animationName), 'none');
    await page.evaluate(() => window.finishBotOpen({ok:true,exact:false,message:'Requested'}));
    await page.waitForFunction(() => !document.querySelector('.roster-home').hasAttribute('aria-busy'));
    assert.ok(await page.evaluate(() => window.requests.includes('deck.openBotChat')));
    assert.deepEqual(await page.evaluate(() => window.lastBotRequest), {botId:'11111111-1111-4111-8111-111111111111',home:true});
    assert.equal(await page.locator('#bot-roster details, #bot-roster li, #bot-roster summary').count(), 0);
    assert.equal(await page.getByText('Other chats', {exact:false}).count(), 0);
    assert.equal(await page.getByRole('button', {name:'Open chat'}).count(), 0);
    await page.evaluate(() => {
      window.savedSegmenter = Intl.Segmenter;
      Intl.Segmenter = undefined;
      window.fixture.botRoster[0].name = '👩🏽‍🚀 Fallback';
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    assert.equal(await page.locator('#bot-roster .roster-avatar').first().textContent(), '👩🏽‍🚀');
    await page.evaluate(() => { Intl.Segmenter = window.savedSegmenter; });
    await page.evaluate(() => {
      window.fixture.sessions = [
        { id:'cli-chat', source:'cli', title:'Actual chat', taskTitle:'Task supplement', workspaceId:'sample', workspace:'Fixture', hostId:'local', provider:'codex', sessionId:'cli-one', terminalId:null, status:'working', stateChangedAt:0 },
        { id:'host-terminal', source:'orca', title:'Terminal', workspaceId:'sample', workspace:'Fixture', hostId:'local', provider:'codex', sessionId:'terminal-one', terminalId:'terminal', status:'working', stateChangedAt:1 }
      ];
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    await page.locator('[data-id="cli-chat"]').waitFor();
    assert.equal(await page.locator('[data-id="cli-chat"] .session-name').textContent(), 'Actual chat');
    await page.locator('[data-id="cli-chat"]').hover();
    assert.match(await page.locator('#tooltip').textContent(), /CLI chat title[\s\S]*Task: Task supplement[\s\S]*open the workspace/);
    await page.locator('[data-id="host-terminal"]').hover();
    assert.match(await page.locator('#tooltip').textContent(), /focus this terminal/);
    assert.equal(await page.locator('#bot-roster').isVisible(), true);
    for (const width of [240, 320, 515]) {
      await page.setViewportSize({ width, height: 740 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.locator('#bot-roster .roster-avatar').first().evaluate(node => {
        const r = node.getBoundingClientRect();
        return r.width === r.height && r.width === 23;
      }), true);
    }
    for (const mode of ['warm', 'failure', 'empty', 'cold', 'coldFail', 'stale', 'staleFail']) {
      const cachePage = await browser.newPage({ viewport: { width: 515, height: 965 } });
      await cachePage.goto(`http://127.0.0.1:${server.address().port}/?${mode}`);
      await cachePage.waitForFunction(() => window.requests.includes('deck.get'));
      assert.equal(await cachePage.locator('#refresh-status').textContent(), '正在更新状态…');
      assert.equal(await cachePage.evaluate(() => window.requests.filter(x => x === 'deck.get').length), 1);
      if (mode === 'cold' || mode === 'coldFail') {
        assert.equal(await cachePage.locator('[data-id="unread"]').count(), 0);
        assert.match(await cachePage.locator('#notice').textContent(), /Loading/);
      } else {
        await cachePage.locator('[data-id="unread"]').waitFor();
        assert.equal(await cachePage.locator('#inventory').isVisible(), false);
        assert.equal(await cachePage.locator('[data-id="unread"]').getAttribute('data-unread'), 'unknown');
        assert.match(await cachePage.locator('[data-id="unread"]').getAttribute('aria-label'), /Last known/);
      }
      await cachePage.evaluate(m => { if (m === 'warm') window.fixture.sessions[2].title = 'Updated name'; if (m === 'stale' || m === 'staleFail') { window.fixture.sessions[2].title = 'Newer event'; window.callbacks.forEach(fn => fn(window.fixture)); } window.resolveRefresh(m === 'failure' || m === 'staleFail' || m === 'coldFail' ? 'fail' : m); }, mode);
      if (mode === 'failure' || mode === 'coldFail') {
        await cachePage.waitForFunction(() => document.querySelector('#notice').textContent.includes('状态未更新'));
        assert.equal(await cachePage.locator('#refresh-status').textContent(), '状态未更新');
        assert.equal(await cachePage.locator('[data-id="unread"]').count(), mode === 'coldFail' ? 0 : 1);
      } else if (mode === 'staleFail') {
        await cachePage.waitForFunction(() => document.querySelector('#refresh-status').textContent === '状态未更新');
        assert.match(await cachePage.locator('[data-id="unread"]').textContent(), /Newer event/);
      } else if (mode === 'empty') {
        await cachePage.waitForFunction(() => document.querySelectorAll('#deck [data-id]').length === 0);
        await cachePage.waitForFunction(() => document.querySelector('#refresh-status').textContent === '');
      } else {
        await cachePage.locator('[data-id="unread"]').waitFor();
        await cachePage.waitForFunction(() => document.querySelector('#refresh-status').textContent === '');
        if (mode === 'warm') assert.match(await cachePage.locator('[data-id="unread"]').textContent(), /Updated name/);
        if (mode === 'stale' || mode === 'staleFail') assert.match(await cachePage.locator('[data-id="unread"]').textContent(), /Newer event/);
      }
      await cachePage.close();
    }
    const visiblePage = await browser.newPage({ viewport: { width: 515, height: 965 } });
    await visiblePage.goto(`http://127.0.0.1:${server.address().port}/?warm`);
    await visiblePage.waitForFunction(() => window.requests.includes('deck.get'));
    await visiblePage.evaluate(() => window.resolveRefresh('warm'));
    await visiblePage.locator('#refresh:not(:disabled)').waitFor();
    await visiblePage.evaluate(() => {
      window.fixture.sessions[2].title = 'Background event';
      window.callbacks.forEach(fn => fn(window.fixture));
    });
    assert.equal(await visiblePage.locator('#refresh-status').textContent(), '');
    await visiblePage.evaluate(() => {
      window.delayed = new Promise(resolve => { window.resolveRefresh = () => resolve(window.fixture); });
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await visiblePage.locator('#refresh-status').textContent(), '');
    await visiblePage.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await visiblePage.locator('#refresh-status').textContent(), '正在更新状态…');
    assert.equal(await visiblePage.evaluate(() => window.requests.filter(x => x === 'deck.get').length), 2);
    await visiblePage.evaluate(() => { window.callbacks.forEach(fn => fn(window.fixture)); });
    assert.equal(await visiblePage.locator('#refresh-status').textContent(), '正在更新状态…');
    await visiblePage.evaluate(() => window.resolveRefresh());
    await visiblePage.waitForFunction(() => document.querySelector('#refresh-status').textContent === '');
    await visiblePage.close();
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checks: ['late-avatar-layout', 'refresh-avatar-source', 'stable-lamp', 'default-on', 'saved-off', 'child-hover', 'keyboard-parent', 'owner-label', 'curves', 'read/unread/unknown', 'failed-open-preserves-unread', 'new-click-cancels-old', 'pending-duplicate-deduped', 'stale-open-reply-ignored', 'read-to-new-unread', 'narrow-layout', 'official-host-workspace-fallback', 'official-host-filters', 'local-date-sorts-and-fallback','pending-is-not-native-unread','mark-specific-observed-turn','verified-bot-tooltip','reduced-motion-reminder'], errors: 0 }));
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
