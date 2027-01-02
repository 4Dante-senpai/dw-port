// Story 18.4: «Partidas en la nube», against the real service. Another device is another context of the browser; a save in
// the Game is a commit of the card the running runtime publishes.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {spawnSync} = require('child_process');
const path = require('path');
const {errors, reveal, dismiss} = require('./storage.cjs');
const h = require('./cards_helpers.cjs');
const {syntheticCard} = require('./card_fixture.cjs');
const {env, useService, startService, stopService, status, apiRequests, home, enter, play} = require('./account_helpers.cjs');

useService();
const card = tag => syntheticCard({tag, prosperity: 30});
const line = page => page.locator('#cloud-status');
const note = page => page.locator('#cloud-notes');
const signedIn = async (page, person) => {
  await home(page);
  await enter(page, person);
  await expect(status(page)).toHaveText('Elegí un apodo.');
};
const activate = async page => {
  await (await reveal(page, '#cloud')).check();
  await dismiss(page);
};
const other = async (browser, person) => {
  const context = await browser.newContext({serviceWorkers: 'block'}), page = await context.newPage();
  await signedIn(page, person);
  return page;
};
// What the server has in a slot, asked with the session of the page.
const inCloud = async (page, port = 0) => {
  const response = await page.context().request.get(`${env.origin}/api/cards/${port}`, {maxRetries: 2});
  return response.status() === 200 ? h.sha(await response.body()) : response.status();
};
const local = async (page, port = 0) => { const bytes = await h.card(page, port); return bytes && h.sha(bytes); };
const save = (page, bytes, port = 0) => page.evaluate(({bytes, port}) => {
  const address = Module._web_card_address(port), word = new Int32Array(HEAPU8.buffer, address, 1);
  Atomics.add(word, 0, 1);
  HEAPU8.set(Uint8Array.from(bytes), address + 4);
  Atomics.add(word, 0, 1);
  Module.cards.committed(port);
}, {bytes: Array.from(bytes), port});
const cardRequests = context => {
  const seen = [];
  context.on('request', request => {
    const {pathname} = new URL(request.url());
    if (pathname.startsWith('/api/cards')) seen.push(`${request.method()} ${pathname}`);
  });
  return seen;
};
const down = page => note(page).getByRole('button', {name: 'Bajar'});

test('off until turned on, with the warning before; nothing asks for /api/cards', async ({page, context}) => {
  const failures = errors(page), seen = cardRequests(context);
  await signedIn(page);
  await expect(await reveal(page, '#cloud')).not.toBeChecked();
  await expect(page.locator('#cloud-about')).toHaveText('Suben tus Memory cards y nada más. El servidor las lee para sacar métricas.');
  // A switch that cannot be stored goes back.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      const request = put.call(this, value, key);
      if (key === 'cloud') this.transaction.abort();
      return request;
    };
  });
  await page.locator('#cloud').click();
  await expect(status(page)).toHaveText('No se pudo cambiar. Probá de nuevo.');
  await expect(page.locator('#cloud')).not.toBeChecked();
  await dismiss(page);
  await h.card(page, 0, card(1));
  await home(page);
  await play(page);
  await save(page, card(2));
  await page.evaluate(() => Module.cards.flush());
  await page.waitForTimeout(2000);
  expect(seen).toEqual([]);
  expect(failures).toEqual([]);
});

test('a save on one device is offered on another and lands with the same bytes', async ({page, browser}) => {
  const failures = errors(page);
  await signedIn(page);
  await h.card(page, 0, card(1));
  await activate(page);
  await expect.poll(() => inCloud(page)).toBe(h.sha(card(1)));
  await expect(line(page)).toContainText('Ranura 1: en la nube.');
  await expect(line(page)).toContainText('Ranura 2: vacía.');
  // The other one is empty: it is offered, not written by itself.
  const twin = await other(browser);
  await activate(twin);
  await expect(note(twin)).toContainText(/Hay una partida más nueva en la ranura 1 \(.*\d.*\)\./);
  expect(await local(twin)).toBeNull();
  await down(twin).click();
  await expect.poll(() => local(twin)).toBe(h.sha(card(1)));
  await expect(line(twin)).toContainText('Ranura 1: en la nube.');
  await expect(await reveal(twin, '#card-slot-1')).toContainText('Con datos');
  await dismiss(twin);
  expect(await local(twin, 1)).toBeNull();
  // A save in the Game goes up by itself; there the offer comes on the next visit.
  await home(page);
  await play(page);
  await save(page, card(2));
  await expect.poll(() => inCloud(page), {timeout: 20000}).toBe(h.sha(card(2)));
  await home(twin);
  await expect(note(twin)).toContainText('Hay una partida más nueva en la ranura 1');
  expect(await local(twin)).toBe(h.sha(card(1)));
  await down(twin).click();
  await expect.poll(() => local(twin)).toBe(h.sha(card(2)));
  await expect(note(twin)).toBeEmpty();
  await twin.context().close();
  expect(failures).toEqual([]);
});

test('two versions are a conflict and nothing changes; two equal ones are synchronized without a transfer', async ({page, browser}) => {
  await signedIn(page);
  await h.card(page, 0, card(1));
  await activate(page);
  await expect.poll(() => inCloud(page)).toBe(h.sha(card(1)));
  const twin = await other(browser), seen = cardRequests(twin.context());
  await h.card(twin, 0, card(2));
  await activate(twin);
  await expect(note(twin)).toContainText('Hay dos versiones de la ranura 1. No se cambió ninguna.');
  await expect(down(twin)).toHaveCount(0);
  expect([await local(twin), await inCloud(twin), seen]).toEqual([h.sha(card(2)), h.sha(card(1)), ['GET /api/cards']]);
  // The same content on both sides.
  await h.card(twin, 0, card(1));
  await home(twin);
  await expect(line(twin)).toContainText('Ranura 1: en la nube.');
  expect(seen.filter(request => request !== 'GET /api/cards')).toEqual([]);
  // Changed on both: the first to arrive is in the cloud, the other is kept where it is.
  await home(page);
  await play(page);
  await save(page, card(3));
  await expect.poll(() => inCloud(page), {timeout: 20000}).toBe(h.sha(card(3)));
  await play(twin);
  await save(twin, card(4));
  await expect(line(twin)).toContainText('hay dos versiones', {timeout: 20000});
  expect([await local(twin), await inCloud(twin)]).toEqual([h.sha(card(4)), h.sha(card(3))]);
  // Also when the server moves between the comparison and the upload: 409, and compared again.
  const old = h.sha(card(1));
  await page.route('**/api/cards', async route => {
    const response = await route.fetch(), body = await response.json();
    body.cards[0].sha256 = old;
    await route.fulfill({response, json: body});
  }, {times: 1});
  const answers = [];
  page.on('response', response => { if (response.request().method() === 'PUT') answers.push(response.status()); });
  await page.evaluate(hash => changeCloud(state => { state.slots[0] = {base: hash}; return state; }), old);
  await save(page, card(5));
  await expect.poll(() => answers, {timeout: 20000}).toEqual([409]);
  await expect(line(page)).toContainText('hay dos versiones', {timeout: 20000});
  expect([await local(page), await inCloud(page)]).toEqual([h.sha(card(5)), h.sha(card(3))]);
  await twin.context().close();
});

test('without the service the Game goes on, and what is pending goes up later, also after closing the page', async ({page}) => {
  await signedIn(page);
  await h.card(page, 0, card(1));
  await activate(page);
  await expect.poll(() => inCloud(page)).toBe(h.sha(card(1)));
  await home(page);
  await play(page);
  await stopService();
  await save(page, card(2));
  await expect(line(page)).toContainText('Sin conexión con tu cuenta', {timeout: 20000});
  const shown = await page.evaluate(() => Module.frames.shown);
  await expect.poll(() => page.evaluate(() => Module.frames.shown)).toBeGreaterThan(shown);
  await expect(page.locator('.sheet.open')).toHaveCount(0);
  expect(await local(page)).toBe(h.sha(card(2)));
  await page.goto('about:blank');
  await startService();
  await home(page);
  await expect.poll(() => inCloud(page), {timeout: 20000}).toBe(h.sha(card(2)));
  await expect(line(page)).toContainText('Ranura 1: en la nube.');
  // An answer that is lost: the card arrived, and the next save is not a conflict.
  await page.route('**/api/cards/0', async route => {
    await route.fetch();
    await route.abort();
  }, {times: 1});
  await play(page);
  await save(page, card(3));
  await expect.poll(() => inCloud(page), {timeout: 20000}).toBe(h.sha(card(3)));
  await expect(line(page)).toContainText('Ranura 1: sin conexión con tu cuenta');
  await expect(line(page)).toContainText('Ranura 2:'); // the other slot goes on
  await save(page, card(4));
  await expect.poll(() => inCloud(page), {timeout: 20000}).toBe(h.sha(card(4)));
  await expect(line(page)).toContainText('Ranura 1: en la nube.');
});

test('a damaged card is reported and not sent again; an import during an upload stays pending and goes up next', async ({page}) => {
  await signedIn(page);
  const seen = cardRequests(page.context());
  await h.card(page, 1, h.pattern(1));
  // Any other refusal is not a damaged card.
  await page.route('**/api/cards/0', route => route.fulfill({status: 413, body: 'too large'}), {times: 1});
  await h.card(page, 0, card(7));
  await activate(page);
  await expect(line(page)).toContainText('Ranura 1: no se pudo subir.');
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.waitForTimeout(1000);
  expect(seen.filter(request => request === 'PUT /api/cards/0')).toHaveLength(1);
  await expect(note(page)).toContainText('La Memory card de la ranura 2 está dañada y no se subió a la nube.');
  await expect(line(page)).toContainText('Ranura 2: la Memory card está dañada');
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.waitForTimeout(1000);
  expect(seen.filter(request => request === 'PUT /api/cards/1')).toHaveLength(1);
  expect(await inCloud(page, 1)).toBe(404);
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/cards/0', async route => {
    await held;
    await route.continue();
  }, {times: 1});
  const sent = page.waitForRequest(request => request.method() === 'PUT' && request.url().endsWith('/0'));
  await reveal(page, '#card-slot-1');
  page.on('dialog', dialog => dialog.accept());
  await h.importCard(page, card(1));
  await sent;
  await h.importCard(page, card(2));
  await expect.poll(() => local(page)).toBe(h.sha(card(2)));
  release();
  await expect.poll(() => inCloud(page), {timeout: 20000}).toBe(h.sha(card(2)));
  expect(seen.filter(request => request === 'PUT /api/cards/0')).toHaveLength(3); // the refused one and these two
});

test('a download that is not what was offered, or that arrives with a game open, is discarded', async ({page, browser}) => {
  await signedIn(page);
  await h.card(page, 0, card(1));
  await activate(page);
  await expect.poll(() => inCloud(page)).toBe(h.sha(card(1)));
  const twin = await other(browser);
  await activate(twin);
  await expect(down(twin)).toBeVisible();
  await twin.route('**/api/cards/0', route => route.fulfill({status: 200, contentType: 'application/octet-stream', body: card(9)}));
  await down(twin).click();
  await expect(note(twin)).toContainText('No se pudo bajar la partida.');
  expect(await local(twin)).toBeNull();
  await twin.unroute('**/api/cards/0');
  await expect(down(twin)).toBeVisible({timeout: 20000});
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await twin.route('**/api/cards/0', async route => { await held; await route.continue(); });
  const sent = twin.waitForRequest('**/api/cards/0');
  await down(twin).click();
  await sent;
  await play(twin);
  const answered = twin.waitForResponse('**/api/cards/0');
  release();
  await answered;
  await twin.waitForTimeout(1000);
  expect(await local(twin)).toBeNull();
  // A card imported while it is under way stays.
  await twin.unroute('**/api/cards/0');
  await home(twin);
  const again = new Promise(resolve => { release = resolve; });
  await twin.route('**/api/cards/0', async route => { await again; await route.continue(); }, {times: 1});
  const resent = twin.waitForRequest('**/api/cards/0');
  await down(twin).click();
  await resent;
  await reveal(twin, '#card-slot-1');
  await h.importCard(twin, card(6));
  await expect.poll(() => local(twin)).toBe(h.sha(card(6)));
  release();
  await expect(note(twin)).toContainText('Hay dos versiones de la ranura 1.');
  expect(await local(twin)).toBe(h.sha(card(6)));
  await twin.context().close();
});

test('a server that went back to a backup does not offer its older card', async ({page}) => {
  await signedIn(page);
  await h.card(page, 0, card(1));
  await activate(page);
  await expect.poll(() => inCloud(page)).toBe(h.sha(card(1)));
  const cli = (...args) => {
    const result = spawnSync(process.execPath, [path.join(__dirname, '../../server/cli.mjs'), ...args],
      {env: {...process.env, DW1_DATA_DIR: env.folder, DW1_BACKUP_DIR: env.folder}, encoding: 'utf8'});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
  };
  const backup = cli('backup');
  await h.card(page, 0, card(2));
  await home(page);
  await expect.poll(() => inCloud(page)).toBe(h.sha(card(2)));
  await stopService();
  cli('restore', backup);
  await startService();
  // The restore closed the session.
  await home(page);
  await expect(page.locator('#sign-in')).toBeAttached();
  await expect(note(page)).toContainText('volvé a entrar');
  await enter(page);
  await expect(note(page)).toContainText('Hay dos versiones de la ranura 1.');
  await expect(down(page)).toHaveCount(0);
  expect([await local(page), await inCloud(page)]).toEqual([h.sha(card(2)), h.sha(card(1))]);
});

test('an ended session stops and keeps what is pending; another account gets it turned off; 429 and «Salir» wait', async ({page, context, browser}) => {
  const twin = await other(browser, 'beto');
  await h.card(twin, 0, card(8));
  await activate(twin);
  await expect.poll(() => inCloud(twin)).toBe(h.sha(card(8)));
  await twin.context().close();
  await signedIn(page);
  await h.card(page, 0, card(1));
  await activate(page);
  await expect.poll(() => inCloud(page)).toBe(h.sha(card(1)));
  await home(page);
  await play(page);
  await context.clearCookies();
  await save(page, card(2));
  await expect(line(page)).toBeEmpty({timeout: 20000});
  await expect(note(page)).toContainText('volvé a entrar');
  const seen = apiRequests(context);
  await save(page, card(3));
  await page.waitForTimeout(2000);
  expect(seen).toEqual([]);
  expect(await local(page)).toBe(h.sha(card(3)));
  // Back with the same account: the base holds and the pending save goes up.
  await home(page);
  await expect(note(page)).toContainText('volvé a entrar');
  await enter(page);
  await expect.poll(() => inCloud(page), {timeout: 20000}).toBe(h.sha(card(3)));
  // The session ends again and another account signs in: off, and nothing of this browser reaches it.
  await context.clearCookies();
  await home(page);
  await expect(note(page)).toContainText('volvé a entrar');
  const requests = cardRequests(context);
  await enter(page, 'beto');
  await expect(status(page)).toHaveText('Elegí un apodo.'); // «Cuenta» opens by itself
  await expect(await reveal(page, '#cloud')).not.toBeChecked();
  await expect(note(page)).toBeEmpty();
  await page.waitForTimeout(1500);
  expect([requests, await inCloud(page)]).toEqual([['GET /api/cards'], h.sha(card(8))]);
  // Turned on by this account, without a base: two versions.
  await dismiss(page);
  await h.card(page, 1, card(4));
  const times = [];
  await page.route('**/api/cards/1', async route => {
    times.push(Date.now());
    if (times.length > 1) return route.continue();
    await route.fulfill({status: 429, headers: {'Retry-After': '4'}, json: {error: 'too many writes'}});
  });
  await activate(page);
  await expect.poll(() => times.length).toBe(1);
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect.poll(() => times.length, {timeout: 20000}).toBeGreaterThan(1);
  expect(times[1] - times[0]).toBeGreaterThanOrEqual(3900);
  await expect(note(page)).toContainText('Hay dos versiones de la ranura 1.');
  await expect(down(page)).toHaveCount(0);
  expect([await local(page), await inCloud(page)]).toEqual([h.sha(card(3)), h.sha(card(8))]);
  // «Salir» waits for the upload under way, turns it off and is not read as an ended session.
  await page.unroute('**/api/cards/1');
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/cards/1', async route => { await held; await route.continue(); }, {times: 1});
  const sent = page.waitForRequest(request => request.method() === 'PUT');
  await h.card(page, 1, card(5));
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await sent;
  const after = apiRequests(context);
  await (await reveal(page, '#sign-out')).click();
  await page.waitForTimeout(500);
  expect(after).toEqual([]);
  release();
  await expect(page.locator('#sign-in')).toBeVisible();
  await expect(status(page)).toHaveText('');
  await expect(note(page)).toBeEmpty();
  await enter(page, 'beto');
  await expect(status(page)).toHaveText('Elegí un apodo.'); // «Cuenta» opens by itself
  await expect(await reveal(page, '#cloud')).not.toBeChecked();
});

test('turned off, a written card asks nothing of /api/cards', async ({page, context}) => {
  await signedIn(page);
  await h.card(page, 0, card(1));
  await activate(page);
  await expect.poll(() => inCloud(page)).toBe(h.sha(card(1)));
  await (await reveal(page, '#cloud')).uncheck();
  await expect(line(page)).toBeEmpty();
  const seen = cardRequests(context);
  await reveal(page, '#card-slot-2');
  await h.importCard(page, card(2), 2);
  await expect.poll(() => local(page, 1)).toBe(h.sha(card(2)));
  await page.waitForTimeout(2000);
  expect(seen).toEqual([]);
});
