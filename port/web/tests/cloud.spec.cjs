// Story 18.4: «Partidas en la nube», against the real service. Another device is another context of the browser; a save in
// the Game is a commit of the card the running runtime publishes.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {spawnSync} = require('child_process');
const path = require('path');
const fs = require('fs');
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
  // The card of the server is read to show what it holds.
  await expect.poll(() => seen).toEqual(['GET /api/cards', 'GET /api/cards/0']);
  expect([await local(twin), await inCloud(twin)]).toEqual([h.sha(card(2)), h.sha(card(1))]);
  // The same content on both sides.
  await h.card(twin, 0, card(1));
  await home(twin);
  await expect(line(twin)).toContainText('Ranura 1: en la nube.');
  expect(seen.filter(request => request !== 'GET /api/cards')).toEqual(['GET /api/cards/0']);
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

// Story 18.5.
const putCloud = async (page, bytes, port = 0) => {
  const base = await inCloud(page, port);
  const response = await page.context().request.put(`${env.origin}/api/cards/${port}`, {data: bytes, maxRetries: 2,
    headers: {Origin: env.origin, 'X-Card-Sha256': h.sha(bytes), 'X-Card-Base': base === 404 ? 'none' : base}});
  expect(response.status()).toBe(200);
};
const copies = async (page, port = 0) =>
  (await (await page.context().request.get(`${env.origin}/api/cards/${port}/versions`, {maxRetries: 2})).json()).versions;
const kept = async page => (await copies(page)).map(version => version.sha256);
const section = page => page.locator('#cloud-slot-1');
const side = (page, name) => section(page).getByRole('group', {name});
const result = page => page.locator('#cloud-result');
const choice = (page, name) => page.getByRole('button', {name});
const restores = page => section(page).getByRole('button', {name: /^Restaurar/});
const compare = async page => {
  await home(page);
  await note(page).getByRole('button', {name: 'Elegir'}).click();
  await expect(section(page).getByRole('heading')).toBeFocused();
};

test('a conflict shows both contents and is resolved, and a copy restored, with the keyboard only', async ({page}) => {
  const failures = errors(page);
  const mine = syntheticCard({tag: 1, prosperity: 30, player: 'ANA', partner: 'AGUMON', hours: 7});
  const theirs = syntheticCard({tag: 2});
  await signedIn(page);
  await activate(page);
  await putCloud(page, theirs);
  await home(page);
  await reveal(page, '#card-slot-1');
  await h.importCard(page, mine);
  await expect.poll(() => local(page)).toBe(h.sha(mine));
  await dismiss(page);
  await note(page).getByRole('button', {name: 'Elegir'}).focus();
  await page.keyboard.press('Enter');
  await expect(section(page).getByRole('heading')).toBeFocused();
  await expect(side(page, 'En este navegador')).toContainText('Jugador: ANA. Compañero: AGUMON. 7 h jugadas. Prosperidad 30.');
  await expect(side(page, 'En este navegador')).toContainText(/\d{4}/);
  await expect(side(page, 'En la nube')).toContainText('Sin partida de Digimon World');
  await expect(side(page, 'En la nube')).toContainText(/\d{4}/);
  // «Decidir después»: nothing changes and it is still there.
  await choice(page, 'Decidir después').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.sheet.open')).toHaveCount(0);
  await expect(note(page).getByRole('button', {name: 'Elegir'})).toBeFocused();
  expect([await local(page), await inCloud(page), await kept(page)]).toEqual([h.sha(mine), h.sha(theirs), []]);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(choice(page, 'Conservar esta')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(result(page)).toHaveText('Ranura 1: quedó la de este navegador. La otra está en las copias anteriores.');
  await expect(result(page)).toBeFocused();
  await expect(choice(page, 'Conservar esta')).toHaveCount(0);
  await expect(note(page)).toBeEmpty();
  expect([await local(page), await inCloud(page), await kept(page)]).toEqual([h.sha(mine), h.sha(mine), [h.sha(theirs)]]);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(restores(page)).toHaveCount(1);
  await expect(section(page).locator('li')).toContainText('Sin partida de Digimon World');
  await page.keyboard.press('Tab');
  await expect(restores(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(result(page)).toHaveText('Ranura 1: se restauró la copia.');
  await expect(result(page)).toBeFocused();
  await expect.poll(() => local(page)).toBe(h.sha(theirs));
  expect(await inCloud(page)).toBe(h.sha(theirs));
  expect(await kept(page)).toEqual([h.sha(mine)]); // what is current does not take a place among the copies
  await expect(restores(page)).toHaveCount(1); // the list stays open
  await expect(line(page)).toContainText('Ranura 1: en la nube.');
  // Not offered with a game open.
  await dismiss(page);
  await play(page);
  await reveal(page, '#cloud-status');
  await expect(page.locator('#cloud-versions')).toBeHidden();
  expect(failures).toEqual([]);
});

test('a cut at each request of a choice or a restore never loses a version', async ({page}) => {
  test.setTimeout(150000); // twelve cuts, each with its own conflict
  await signedIn(page);
  await activate(page);
  const bytes = new Map(), make = tag => {
    const card = syntheticCard({tag, prosperity: 10});
    bytes.set(h.sha(card), card);
    return card;
  };
  let tag = 0;
  await putCloud(page, make(++tag));
  // Two new versions over a synchronized base: a conflict.
  const conflict = async () => {
    const mine = make(++tag), theirs = make(++tag);
    await putCloud(page, theirs);
    await h.card(page, 0, mine);
    await compare(page);
    return [h.sha(mine), h.sha(theirs)];
  };
  const everywhere = async () => [await local(page), await inCloud(page), ...await kept(page)];
  // lost: the request arrives and its answer does not.
  const cut = async (pattern, method, lost) => {
    let done = false;
    await page.route(pattern, async route => {
      if (done || route.request().method() !== method) return route.continue();
      done = true;
      if (lost) await route.fetch();
      await route.abort();
    });
    return async () => { expect(done).toBe(true); await page.unroute(pattern); };
  };
  const failed = async () => expect(result(page)).toContainText('No se pudo completar.');
  for (const [pattern, method, button] of [['**/api/cards/0', 'PUT', 'Conservar esta'],
    ['**/api/cards/0/versions', 'POST', 'Usar la de la nube'], ['**/api/cards/0', 'GET', 'Usar la de la nube']]) {
    for (const lost of [false, true]) {
      const [mine, theirs] = await conflict();
      const end = await cut(pattern, method, lost);
      await choice(page, button).click();
      await failed();
      await end();
      expect(await everywhere()).toEqual(expect.arrayContaining([mine, theirs]));
      expect(await local(page)).toBe(mine);
      // Still a conflict, or solved because the upload arrived.
      if (method === 'PUT' && lost) {
        await expect(line(page)).toContainText('Ranura 1: en la nube.');
        expect(await inCloud(page)).toBe(mine);
      } else {
        expect(await inCloud(page)).toBe(theirs);
        await choice(page, button).click();
        await expect(result(page)).toContainText('quedó la de');
        expect(await everywhere()).toEqual(expect.arrayContaining([mine, theirs]));
        expect(await inCloud(page)).toBe(button === 'Conservar esta' ? mine : theirs);
        await expect.poll(() => local(page)).toBe(button === 'Conservar esta' ? mine : theirs);
      }
    }
  }
  // Restoring the oldest of five, which storing the local card would discard.
  for (const [pattern, method] of [['**/api/cards/0/versions/*', 'GET'], ['**/api/cards/0/versions', 'POST'], ['**/api/cards/0', 'PUT']]) {
    for (const lost of [false, true]) {
      const [mine, theirs] = await conflict();
      await section(page).locator('summary').click();
      await expect(restores(page)).toHaveCount(5);
      const chosen = (await kept(page))[4];
      const end = await cut(pattern, method, lost);
      await restores(page).last().click();
      await failed();
      await end();
      expect(await everywhere()).toEqual(expect.arrayContaining([mine, theirs, chosen]));
      expect(await local(page)).toBe(mine);
      // Never solved by itself: the local card does not go up over anything.
      await home(page);
      await expect(note(page)).toContainText('Hay dos versiones de la ranura 1.');
      expect(await inCloud(page)).toBe(method === 'PUT' && lost ? chosen : theirs);
    }
  }
  // Closed in the middle of a choice.
  const [mine, theirs] = await conflict();
  await page.route('**/api/cards/0/versions', () => {});
  const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/versions'));
  await choice(page, 'Usar la de la nube').click();
  await sent;
  await page.goto('about:blank');
  await page.unroute('**/api/cards/0/versions');
  await compare(page);
  expect([await local(page), await inCloud(page)]).toEqual([mine, theirs]);
  // The cloud moves while the two are shown: nothing is replaced, and they are shown again.
  const newer = make(++tag);
  await putCloud(page, newer);
  await choice(page, 'Conservar esta').click();
  await expect(result(page)).toHaveText('La partida de la nube cambió. Mirá las versiones otra vez.');
  expect([await local(page), await inCloud(page)]).toEqual([mine, h.sha(newer)]);
  // Every copy is whole, byte for byte.
  for (const version of await copies(page)) {
    const response = await page.context().request.get(`${env.origin}/api/cards/0/versions/${version.n}`, {maxRetries: 2});
    expect((await response.body()).equals(bytes.get(version.sha256))).toBe(true);
  }
  // A damaged card of this browser cannot be kept: nothing changes.
  const damaged = Buffer.from(bytes.get(mine));
  damaged[127] ^= 1;
  await h.card(page, 0, damaged);
  await compare(page);
  await expect(side(page, 'En este navegador')).toContainText('No se puede leer');
  await choice(page, 'Usar la de la nube').click();
  await expect(result(page)).toContainText('está dañada y no se puede guardar como copia');
  expect([await local(page), await inCloud(page)]).toEqual([h.sha(damaged), h.sha(newer)]);
});

const localDate = page => page.evaluate(() => dwStore('cards', 'readonly', store => store.get('date0')));

test('«Bajar» keeps the local card first, and each card has its date', async ({page}) => {
  await signedIn(page);
  await h.card(page, 0, card(1));
  await activate(page);
  await expect.poll(() => inCloud(page)).toBe(h.sha(card(1)));
  await home(page);
  await play(page);
  const before = Date.now();
  await save(page, card(2));
  await expect.poll(() => inCloud(page), {timeout: 20000}).toBe(h.sha(card(2)));
  expect(await localDate(page)).toBeGreaterThanOrEqual(before);
  await putCloud(page, card(3));
  await home(page);
  await page.route('**/api/cards/0/versions', route => route.abort(), {times: 1});
  await down(page).click();
  await expect(note(page)).toContainText('No se pudo bajar la partida.');
  expect(await local(page)).toBe(h.sha(card(2)));
  await down(page).click(); // offered again by itself
  await expect.poll(() => local(page)).toBe(h.sha(card(3)));
  expect(await kept(page)).toContain(h.sha(card(2)));
  const {cards} = await (await page.context().request.get(`${env.origin}/api/cards`, {maxRetries: 2})).json();
  expect(await localDate(page)).toBe(cards[0].saved);
});

test('slot 2 is resolved and restored alone, a copy that cannot be read hides no other, and «Jugar» stops a restore', async ({page}) => {
  await signedIn(page);
  await h.card(page, 0, card(1));
  await activate(page);
  await expect.poll(() => inCloud(page)).toBe(h.sha(card(1)));
  await putCloud(page, card(2), 1);
  await h.card(page, 1, card(3));
  await home(page);
  await note(page).getByRole('button', {name: 'Elegir'}).click();
  const two = page.locator('#cloud-slot-2');
  await expect(two.getByRole('heading')).toBeFocused();
  // The notes of the home were drawn again meanwhile: the focus goes to the button like the one that opened.
  await page.evaluate(() => {
    const notes = document.querySelector('#cloud-notes');
    notes.replaceChildren(...Array.from(notes.children, child => child.cloneNode(true)));
  });
  await two.getByRole('button', {name: 'Decidir después'}).click();
  await expect(note(page).getByRole('button', {name: 'Elegir'})).toBeFocused();
  await home(page);
  await note(page).getByRole('button', {name: 'Elegir'}).click();
  await choice(page, 'Usar la de la nube').click();
  await expect(result(page)).toContainText('Ranura 2: quedó la de la nube.');
  await expect.poll(() => local(page, 1)).toBe(h.sha(card(2)));
  await two.locator('summary').click();
  await two.getByRole('button', {name: /^Restaurar/}).click();
  await expect(result(page)).toHaveText('Ranura 2: se restauró la copia.');
  await expect.poll(() => local(page, 1)).toBe(h.sha(card(3)));
  expect([await inCloud(page, 1), await local(page), await inCloud(page), await kept(page)])
    .toEqual([h.sha(card(3)), h.sha(card(1)), h.sha(card(1)), []]);
  // Two copies, the newest answered with an error: the other one is still offered.
  await putCloud(page, card(4), 1);
  await h.card(page, 1, card(4));
  await home(page);
  await expect(line(page)).toContainText('Ranura 2: en la nube.');
  const [newest] = await copies(page, 1);
  await page.route(`**/api/cards/1/versions/${newest.n}`, route => route.fulfill({status: 500, body: ''}));
  await (await reveal(page, '#cloud-slot-2 summary')).click();
  await expect(two.locator('li')).toHaveCount(2);
  await expect(two.locator('li').first()).toContainText('No se puede leer');
  await expect(two.getByRole('button', {name: /^Restaurar/})).toHaveCount(1);
  // «Jugar» while the local card is being stored: no PUT, and nothing changes.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/cards/1/versions', async route => {
    if (route.request().method() === 'POST') await held;
    await route.continue();
  });
  const seen = cardRequests(page.context());
  const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/versions'));
  await two.getByRole('button', {name: /^Restaurar/}).click();
  await sent;
  await expect(two.getByRole('button', {name: /^Restaurar/})).toBeDisabled();
  await play(page);
  const answered = page.waitForResponse(response => response.request().method() === 'POST');
  release();
  await answered;
  await page.waitForTimeout(1000);
  expect(seen.filter(request => request.startsWith('PUT'))).toEqual([]);
  expect([await local(page, 1), await inCloud(page, 1)]).toEqual([h.sha(card(4)), h.sha(card(4))]);
});

test('what a card holds: the second copy of a damaged save, and names in full width', async ({page}) => {
  await home(page);
  const name = bytes => Buffer.from(bytes);
  const whole = syntheticCard({prosperity: 12, hours: 3, player: name([0x82, 0x60, 0x82, 0x6d, 0x82, 0x60]), partner: name([0x82, 0x61])});
  const describe = bytes => page.evaluate(bytes => describeCard(Uint8Array.from(bytes).buffer), Array.from(bytes));
  const text = 'Jugador: ANA. Compañero: B. 3 h jugadas. Prosperidad 12.';
  expect(await describe(whole)).toBe(text);
  whole[8192 + 0x200 + 0x10] ^= 1;
  expect(await describe(whole)).toBe(text);
  whole[8192 + 0x200 + 0xf00 + 0x10] ^= 1;
  expect(await describe(whole)).toBe('No se puede leer');
});

// Story 18.6.
const exportStatus = page => page.locator('#export-status');
const erase = page => page.locator('#delete-form button');
// Presses «Descargar mis datos» and reads what the browser saves.
const downloadAll = async (page, count) => {
  const saved = [];
  page.on('download', download => saved.push(download));
  await (await reveal(page, '#export')).click();
  await expect.poll(() => saved.length).toBe(count);
  return Object.fromEntries(await Promise.all(saved.map(async download =>
    [download.suggestedFilename(), fs.readFileSync(await download.path())])));
};

test('«Mis datos» downloads every version as .mcd files that another browser imports, and the rest as .json', async ({page, browser}) => {
  const failures = errors(page);
  await signedIn(page);
  await reveal(page, '#export');
  await expect(page.locator('#my-data')).toContainText('El servidor de quien publica esta página guarda');
  await expect(page.locator('#my-data')).toContainText('a los 14 días');
  // A new account: only the .json.
  const empty = await downloadAll(page, 1);
  expect(Object.keys(empty)[0]).toMatch(/^dw1-mis-datos_[\d_-]+\.json$/);
  expect(JSON.parse(Object.values(empty)[0])).toMatchObject({provider: 'fake', nickname: null, cards: []});
  page.removeAllListeners('download');
  await putCloud(page, card(1));
  await putCloud(page, card(2));
  await putCloud(page, card(3), 1);
  // One fails: nothing is saved, and it can be repeated.
  await page.route('**/api/cards/0/versions/*', route => route.abort(), {times: 1});
  await page.locator('#export').click();
  await expect(exportStatus(page)).toHaveText('No se pudo bajar todo y no se bajó nada. Probá de nuevo.');
  await expect(page.locator('#export-files a')).toHaveCount(0);
  const files = await downloadAll(page, 4), names = Object.keys(files).filter(name => name.endsWith('.mcd')).sort();
  expect(names.map(name => name.replace(/_[\d_-]+_/, ' '))).toEqual(['dw1-ranura-1 actual.mcd', 'dw1-ranura-1 copia-1.mcd', 'dw1-ranura-2 actual.mcd']);
  for (const name of names) expect(name).toMatch(/_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_/);
  const data = JSON.parse(files[Object.keys(files).find(name => name.endsWith('.json'))]);
  expect(data.cards.map(entry => entry.file).sort()).toEqual(names);
  await expect(page.locator('#export-files a')).toHaveCount(4);
  // Imported in another browser, the slots have the same bytes.
  const context = await browser.newContext({serviceWorkers: 'block'}), twin = await context.newPage();
  await home(twin);
  twin.on('dialog', dialog => dialog.accept());
  await reveal(twin, '#card-slot-1');
  for (const [name, port, bytes] of [[names[0], 0, card(2)], [names[2], 1, card(3)], [names[1], 0, card(1)]]) {
    await h.importCard(twin, files[name], port + 1, name);
    await expect.poll(() => local(twin, port)).toBe(h.sha(bytes));
  }
  await context.close();
  expect(failures.filter(text => !/Failed to load|NetworkError|blocked/i.test(text))).toEqual([]);
});

test('deleting the account asks for the word, keeps the local cards and closes the other device', async ({page, browser}) => {
  await signedIn(page);
  await h.card(page, 0, card(1));
  await activate(page);
  await expect.poll(() => inCloud(page)).toBe(h.sha(card(1)));
  const twin = await other(browser);
  await h.card(twin, 0, card(2));
  await reveal(page, '#delete-confirm');
  await expect(page.locator('#delete-word')).toHaveText('BORRAR');
  await expect(erase(page)).toBeDisabled();
  await page.locator('#delete-confirm').fill('borrar');
  await expect(erase(page)).toBeDisabled();
  await page.locator('#nickname').fill('Ana');
  await page.locator('#nickname-form button').click();
  await expect(page.locator('#delete-word')).toHaveText('Ana');
  await page.locator('#delete-confirm').fill('BORRAR');
  await expect(erase(page)).toBeDisabled();
  await page.locator('#delete-confirm').fill('Ana');
  await expect(erase(page)).toBeEnabled();
  // A DELETE that never arrives: the account stays. With the service down, nothing can be said.
  await page.route('**/api/me', route => route.abort(), {times: 1});
  await erase(page).click();
  await expect(status(page)).toHaveText('No se pudo borrar. Tu cuenta sigue.');
  await stopService();
  await erase(page).click();
  await expect(status(page)).toHaveText('No se sabe si se borró. Volvé a abrir la página con conexión.');
  await expect(page.locator('#signed-in')).toBeVisible();
  await startService();
  await erase(page).click();
  await expect(status(page)).toHaveText('Se borró tu cuenta. Las Memory cards de este navegador no cambiaron.');
  await expect(page.locator('#sign-in')).toBeVisible();
  await expect(note(page)).toBeEmpty();
  expect(await local(page)).toBe(h.sha(card(1)));
  expect(await page.evaluate(async () => [await settingsStore('readonly', store => store.get('account')), await readCloud()]))
    .toEqual([undefined, undefined]);
  const seen = apiRequests(page.context());
  await home(page);
  await page.waitForTimeout(500);
  expect(seen).toEqual([]);
  // The other device: signed out on its next request, with its card.
  await home(twin);
  await expect(await reveal(twin, '#account-status')).toHaveText('Tu sesión venció. Entrá de nuevo.');
  expect(await local(twin)).toBe(h.sha(card(2)));
  await twin.context().close();
  // The same person again: a new and empty account, with the switch off.
  await enter(page);
  await expect(status(page)).toHaveText('Elegí un apodo.');
  await expect(await reveal(page, '#cloud')).not.toBeChecked();
  expect(await inCloud(page)).toBe(404);
});

const confirm = async (page, word) => {
  await (await reveal(page, '#delete-confirm')).fill(word);
  await erase(page).click();
};

test('another account signed in from another tab is not the one deleted', async ({page}) => {
  await signedIn(page);
  await reveal(page, '#delete-confirm');
  const api = page.context().request, me = async () => (await (await api.get(env.origin + '/api/me')).json()).account;
  const ana = await me();
  // The cookie of the other tab, without its page.
  const login = await api.get(env.origin + '/api/login', {maxRedirects: 0});
  await api.get(login.headers().location + '&person=beto');
  const beto = await me();
  expect(beto).not.toBe(ana);
  const reloaded = page.waitForEvent('load');
  await confirm(page, 'BORRAR');
  await reloaded;
  await expect(page.locator('#signed-out')).toBeHidden();
  expect(await me()).toBe(beto);
  await expect.poll(() => page.evaluate(async () => (await settingsStore('readonly', store => store.get('account')))?.account)).toBe(beto);
});

test('a DELETE whose answer is lost is reported as done, with the field and the button held until then', async ({page}) => {
  await signedIn(page);
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/me', async route => {
    await held;
    await route.fetch();
    await route.abort();
  }, {times: 1});
  await confirm(page, 'BORRAR');
  await expect(status(page)).toHaveText('Borrando…');
  await expect(page.locator('#delete-confirm')).toBeDisabled();
  await expect(erase(page)).toBeDisabled();
  release();
  await expect(status(page)).toHaveText('Se borró tu cuenta. Las Memory cards de este navegador no cambiaron.');
  await expect(page.locator('#sign-in')).toBeVisible();
});

test('a session that ended is said before deleting or downloading; another nickname refuses; «Salir» drops the links',
  async ({page, context, browser}) => {
    const ended = 'Tu sesión venció. Entrá de nuevo.';
    await signedIn(page);
    await context.clearCookies();
    await confirm(page, 'BORRAR');
    await expect(status(page)).toHaveText(ended);
    await enter(page);
    await expect(status(page)).toHaveText('Elegí un apodo.');
    await context.clearCookies();
    await (await reveal(page, '#export')).click();
    await expect(status(page)).toHaveText(ended);
    await expect(page.locator('#export-files a')).toHaveCount(0);
    await enter(page);
    await expect(status(page)).toHaveText('Elegí un apodo.');
    // Two spaces in a row are shown and asked for as they are.
    await page.locator('#nickname').fill('Ana  B');
    await page.locator('#nickname-form button').click();
    await expect(page.locator('#delete-word')).toHaveText('Ana  B', {useInnerText: true});
    // Another device changes the nickname: this one still asks for the old one, and the account stays.
    const second = await browser.newContext({serviceWorkers: 'block'}), twin = await second.newPage();
    await home(twin);
    await enter(twin);
    await (await reveal(twin, '#nickname')).fill('Beto');
    await twin.locator('#nickname-form button').click();
    await expect(status(twin)).toHaveText('Apodo guardado.');
    await confirm(page, 'Ana  B');
    await expect(status(page)).toHaveText('La confirmación no coincide. Volvé a abrir la página y probá de nuevo.');
    await expect(page.locator('#signed-in')).toBeVisible();
    await (await reveal(twin, '#export')).click();
    await expect(twin.locator('#export-files a')).toHaveCount(1);
    await twin.locator('#sign-out').click();
    await expect(twin.locator('#sign-in')).toBeVisible();
    await expect(twin.locator('#export-files a')).toHaveCount(0);
    await second.close();
  });
