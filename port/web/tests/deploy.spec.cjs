// Stories 7.1 and 7.2: the deploy image, as a player meets it. DW1_WEB_URL names the running image; nothing here uses
// files that only development and testing hosts serve.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const fs = require('fs');
const path = require('path');
const {errors, foreignRequests} = require('./storage.cjs');
const h = require('./cards_helpers.cjs');
const real = require('./cards_real.spec.cjs');
const TYPES = {'/': 'text/html', '/index.html': 'text/html', '/dw1.html': 'text/html', '/dw1.js': 'text/javascript', '/dw1.wasm': 'application/wasm',
  '/io_worker.js': 'text/javascript', '/audio_worklet.js': 'text/javascript', '/sw.js': 'text/javascript', '/dw1_pack.js': 'text/javascript',
  '/dw1_pack.wasm': 'application/wasm', '/us.tsv': 'text/plain', '/version.txt': 'text/plain',
  '/manifest.webmanifest': 'application/manifest+json', '/icon-192.png': 'image/png', '/icon-512.png': 'image/png'};
test('isolated page, headers, Brotli and nothing else served', async ({page, request}) => {
  const failures = errors(page), requests = await foreignRequests(page);
  await page.goto('/');
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await expect(page.locator('#pack-status')).toHaveText('Pack ausente');
  await expect(page.locator('#load-pack')).toBeHidden();
  if (process.env.DW1_WEB_EXPECTED_COMMIT) await expect(page.locator('#version')).toHaveText(process.env.DW1_WEB_EXPECTED_COMMIT);
  for (const [name, type] of Object.entries(TYPES)) {
    const bodies = [];
    for (const encoding of ['identity', 'gzip, br', 'br;q=0']) {
      const response = await request.get(name, {headers: {'Accept-Encoding': encoding}}), headers = response.headers();
      expect(response.status(), name).toBe(200);
      expect(headers['content-type'].split(';')[0], name).toBe(type);
      expect(headers['content-encoding'], `${name} ${encoding}`).toBe(encoding === 'gzip, br' ? 'br' : undefined);
      expect(headers['cross-origin-opener-policy'], name).toBe('same-origin');
      expect(headers['cross-origin-embedder-policy'], name).toBe('require-corp');
      expect(headers['content-security-policy'], name).toContain("default-src 'self'");
      expect(headers['cache-control'], name).toBe('no-cache');
      bodies.push(h.sha(await response.body()));
    }
    expect(new Set(bodies).size, name + ' decodes to the same file').toBe(1);
  }
  for (const name of ['/__fixture/us.pack', '/__fixture/us.pack.sha256', '/sessions/', '/seed.html', '/dw1.map', '/us.pack', '/50x.html', '/missing'])
    expect((await request.get(name)).status(), name).toBe(404);
  expect((await request.put('/sessions/x/meta.json', {data: 'x'})).status()).toBeGreaterThanOrEqual(400);
  expect(failures).toEqual([]); expect(requests).toEqual([]);
});
test('the accounts service answers behind the page, with the same headers', async ({request}) => {
  // The public server has no service yet: only hosts that deploy it ask for this.
  test.skip(!process.env.DW1_WEB_API, 'no accounts service on this server');
  const response = await request.get('/api/status'), headers = response.headers();
  expect(response.status()).toBe(200);
  const {origin, ...rest} = await response.json(); // origin: only on a server with accounts
  expect(rest).toEqual({ok: true});
  expect(headers['cache-control']).toBe('no-store');
  expect(headers['cross-origin-opener-policy']).toBe('same-origin');
  expect(headers['cross-origin-embedder-policy']).toBe('require-corp');
  expect(headers['cross-origin-resource-policy']).toBe('same-origin');
  expect(headers['content-security-policy']).toContain("default-src 'self'");
  expect((await request.get('/api/x')).status()).toBe(404);
  expect((await request.put('/api/status')).status()).toBe(405);
  // A whole Memory card gets through nginx to the service, which refuses it without a session.
  expect([401, 403]).toContain((await request.put('/api/cards/0', {data: Buffer.alloc(131072)})).status());
  // The return of a login has its own block in nginx.
  expect((await request.get('/api/callback', {maxRedirects: 0})).status()).toBe(303);
});
test.describe(() => {
  test.use({serviceWorkers: 'allow'});
  test('the service worker installs and serves the page offline', async ({page, context}) => {
    const failures = errors(page);
    await page.goto('/');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    await page.reload();
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
    await expect(page.locator('#pack-status')).toHaveText('Pack ausente');
    await context.setOffline(false);
    expect(failures).toEqual([]);
  });
});
test('own disc to Pack, title, and a saved Memory card', async ({page}) => {
  test.skip(!process.env.DW1_DISC_DIR, 'needs the disc');
  test.setTimeout(3000000);
  const failures = errors(page), requests = await foreignRequests(page), uploads = [];
  page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) uploads.push(`${r.method()} ${r.url()}`); });
  const disc = process.env.DW1_DISC_DIR;
  await page.goto('/');
  await expect(page.locator('#disc')).toBeEnabled();
  await page.locator('#disc').setInputFiles(fs.readdirSync(disc).filter(n => /\.(cue|bin)$/i.test(n)).map(n => path.join(disc, n)), {timeout: 180000});
  await expect.poll(async () => await page.locator('#status').textContent() || page.locator('#pack-status').textContent(), {timeout: 1200000}).toBe('Listo para jugar');
  await page.locator('#play').click();
  await expect.poll(() => page.evaluate(() => window.Module?.marks || []), {timeout: 360000}).toContain('runLandingScreen');
  expect(await page.evaluate(() => Module.sessionUpload)).toBeUndefined();
  // The recorded new game, up to its first save; its inputs come from the test, not from the host.
  await page.route('**/__fixture/card_newgame.replay.txt', r => r.fulfill({path: path.join(real.directory, 'card_newgame.replay.txt')}));
  await real.replay(page, 'card_newgame');
  expect(await h.card(page)).toEqual(fs.readFileSync(path.join(real.directory, 'card_newgame.mcd')));
  expect(failures).toEqual([]); expect(requests).toEqual([]); expect(uploads).toEqual([]);
});
