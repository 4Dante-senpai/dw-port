const {test, expect} = require('/opt/node_modules/@playwright/test');
const {errors, reveal, dismiss} = require('./storage.cjs');
const crypto = require('crypto');
const fs = require('fs');
const file = name => `${process.env.DW1_WEB_BUILD}/${name}.pack`; // made by run.py
const hash = name => crypto.createHash('sha256').update(fs.readFileSync(file(name))).digest('hex');
const sha = hash('synthetic'), other = hash('bad-index');
const offer = (page, body) => page.route('**/__fixture/us.pack.sha256', r => r.fulfill(body ? {body: body + '\n'} : {status: 404, body: ''}));
// Worker fetches are not routed: point the copy at a synthetic Pack, and count the copies and what they report.
const synthetic = page => page.addInitScript(() => {
  const NativeWorker = Worker;
  window.copies = 0; window.progress = [];
  window.Worker = class extends NativeWorker {
    constructor(url, ...options) {
      super(sessionStorage.worker || url, ...options);
      this.addEventListener('message', ({data}) => { if (data.progress !== undefined) progress.push(data.progress / data.total); });
    }
    postMessage(data) {
      if (data.type === 'host') { copies++; data.url = sessionStorage.fixture || '/__fixture/synthetic.pack'; }
      super.postMessage(data);
    }
  };
});
const text = (page, id) => page.locator(id).textContent();
test('a host with the Pack loads it by itself, once, and starts the game', async ({page}) => {
  const failures = errors(page);
  await page.route('**/version.txt', r => r.fulfill({body:'0123456789abcdef'}));
  await offer(page, sha); await synthetic(page);
  await page.goto('/');
  await expect(page.locator('#version')).toHaveText('0123456789abcdef');
  await expect(page.locator('#pack-status')).toHaveText('Pack disponible');
  await expect(page.locator('#play')).toBeEnabled();
  for (const id of ['#welcome', '#drop-zone', '#load-pack', '#progress']) await expect(page.locator(id)).toBeHidden();
  expect(await text(page, '#status')).toBe('');
  expect(await page.evaluate(() => copies)).toBe(1);
  const progress = await page.evaluate(() => window.progress);
  expect(progress).toEqual([...progress].sort((a, b) => a - b)); expect(progress.at(-1)).toBe(1);
  await page.reload();
  await expect(page.locator('#pack-status')).toHaveText('Pack disponible');
  expect(await page.evaluate(() => copies)).toBe(0);
  // Another Pack on the host replaces this one.
  await page.evaluate(() => { sessionStorage.fixture = '/__fixture/bad-index.pack'; });
  await offer(page, other);
  await page.reload();
  await expect.poll(() => page.evaluate(() => copies)).toBe(1);
  await expect(page.locator('#pack-status')).toHaveText('Pack disponible');
  // A host with the Pack but without /sessions/ is not a testing host.
  const sessions = page.waitForResponse(r => new URL(r.url()).pathname === '/sessions/');
  await page.locator('#play').click();
  await expect(page.locator('#game')).toBeVisible();
  expect((await sessions).status()).toBe(404);
  expect(await page.evaluate(() => Module.sessionUpload)).toBeUndefined();
  expect((await page.evaluate(() => Module.arguments)).slice(-11)).toEqual(['--frames', '0', '--pack', 'dw1/us.pack', '--record-inputs', 'record.txt', '--digest', 'digest.txt', '--digest-sparse', '--state-ranges', 'dw1.ranges']);
  expect(failures).toEqual([]);
});
test('a failed copy says so, can be retried and keeps the previous Pack', async ({page}) => {
  await offer(page, sha); await synthetic(page);
  const set = values => page.evaluate(values => { sessionStorage.clear(); Object.assign(sessionStorage, values); }, values);
  await page.goto('/seed.html');
  const failed = async (message, state) => {
    await expect(page.locator('#status')).toContainText('No se pudo cargar el juego: ' + message);
    await expect(page.locator('#pack-status')).toHaveText(state);
    await expect(page.locator('#play')).toBeEnabled({enabled: state === 'Pack desactualizado'});
    await expect(page.locator('#drop-zone')).toBeHidden();
    await expect(page.locator('#load-pack')).toHaveText('Reintentar');
  };
  await set({fixture: '/__fixture/missing.pack'});
  await page.goto('/');
  await failed('HTTP 404', 'Pack ausente');
  await set({fixture: '/__fixture/corrupt.pack'});
  await page.locator('#load-pack').click();
  await failed('la descarga no coincide', 'Pack ausente');
  await set({});
  await page.locator('#load-pack').click();
  await expect(page.locator('#pack-status')).toHaveText('Pack disponible');
  await expect(page.locator('#play')).toBeEnabled();
  // The host changes its Pack and the copy is cut or damaged: the one from before still plays.
  await offer(page, other);
  await page.reload();
  await failed('la descarga no coincide', 'Pack desactualizado');
  // With the first Pack offered again, nothing is copied: it never left.
  await offer(page, sha);
  await page.reload();
  await expect(page.locator('#pack-status')).toHaveText('Pack disponible');
  expect(await page.evaluate(() => copies)).toBe(0);
  // Without data the host's Pack is one click away, not copied again behind the player's back.
  await (await reveal(page, '#clear')).click();
  await expect(page.locator('#pack-status')).toHaveText('Pack ausente');
  await expect(page.locator('#load-pack')).toBeEnabled();
  expect(await page.evaluate(() => copies)).toBe(0);
});
test('a worker that does not open is a failure, not a Pack', async ({page}) => {
  await offer(page, sha); await synthetic(page);
  await page.goto('/');
  await expect(page.locator('#pack-status')).toHaveText('Pack disponible');
  await (await reveal(page, '#clear')).click();
  await expect(page.locator('#pack-status')).toHaveText('Pack ausente');
  await page.evaluate(() => { sessionStorage.worker = '/missing.js'; });
  await page.locator('#load-pack').click();
  await expect(page.locator('#status')).toContainText('No se pudo cargar el juego');
  await expect(page.locator('#play')).toBeDisabled();
});
test('a host without the Pack asks for the disc', async ({page}) => {
  await offer(page); await synthetic(page);
  await page.goto('/');
  await expect(page.locator('#disc')).toBeEnabled();
  await expect(page.locator('#pack-status')).toHaveText('Pack ausente');
  await expect(page.locator('#welcome')).toBeVisible();
  await expect(page.locator('#drop-zone')).toBeVisible();
  await expect(page.locator('#load-pack')).toBeHidden();
  expect(await page.evaluate(() => copies)).toBe(0);
});
test('installing is offered over HTTPS only, when the browser says so', async ({page}) => {
  // There is no certificate here: the same files answer for an origin that only exists in this test.
  await page.route('https://dw1.test/**', async r => r.fulfill({response: await r.fetch({url: r.request().url().replace('https://dw1.test', process.env.DW1_WEB_URL)})}));
  const offered = () => page.evaluate(() => {
    const event = new Event('beforeinstallprompt', {cancelable: true});
    event.prompt = () => { window.prompted = true; };
    dispatchEvent(event);
    return event.defaultPrevented;
  });
  await page.goto('/');
  await expect(page.locator('#launcher')).toBeVisible();
  expect(await offered()).toBe(true);
  await reveal(page, '#clear'); // the tab that would show it
  await expect(page.locator('#install')).toBeHidden();
  await page.goto('https://dw1.test/');
  await expect(page.locator('#launcher')).toBeVisible();
  await reveal(page, '#clear');
  await expect(page.locator('#install')).toBeHidden();
  expect(await offered()).toBe(true);
  await page.locator('#install').click();
  expect(await page.evaluate(() => window.prompted)).toBe(true);
  await expect(page.locator('#install')).toBeHidden();
});
