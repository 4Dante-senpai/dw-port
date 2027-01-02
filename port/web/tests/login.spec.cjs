// Stories 18.1 and 18.3 (AD-19): the Shell signs in against the real service and comes back isolated. The page has the
// headers of the deploy image; the simulated identity provider and the filter in front of the server are another site
// (127.0.0.1).
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {spawn} = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const {errors, reveal, dismiss} = require('./storage.cjs');
const build = process.env.DW1_WEB_BUILD;
const headers = Object.fromEntries([...fs.readFileSync(path.join(__dirname, '../deploy/nginx.conf'), 'utf8')
  .matchAll(/add_header (Cross-Origin-\S+|Content-Security-Policy|Referrer-Policy) ("[^"]+"|\S+) always;/g)].map(m => [m[1], m[2].replace(/"/g, '')]));
const TYPES = {html: 'text/html', js: 'text/javascript', wasm: 'application/wasm', tsv: 'text/plain', txt: 'text/plain', png: 'image/png', webmanifest: 'application/manifest+json'};
const listen = handler => new Promise(done => { const server = http.createServer(handler).listen(0, () => done(server)); });
let provider, site, origin, other, folder, service, port, filter, tamper;
const redirect = (response, location, cookies = []) => response.writeHead(303, {...headers, Location: location, 'Set-Cookie': cookies}).end();

// As the page's nginx: /api/ to the service, 502 without it. rewrite: of the Location header.
function forward(request, response, rewrite = location => location) {
  const upstream = http.request({host: '127.0.0.1', port, path: request.url, method: request.method, headers: request.headers}, answer => {
    const sent = {...answer.headers, ...headers};
    if (sent.location) sent.location = rewrite(sent.location);
    response.writeHead(answer.statusCode, sent);
    answer.pipe(response);
  });
  upstream.on('error', () => response.writeHead(502, headers).end());
  request.pipe(upstream);
}
async function startService() {
  service = spawn(process.execPath, [path.join(__dirname, '../../server/server.mjs')], {stdio: ['ignore', 'pipe', 'inherit'],
    env: {...process.env, DW1_DATA_DIR: folder, DW1_BACKUP_DIR: folder, DW1_API_PORT: String(port ?? 0), DW1_ORIGIN: origin, DW1_PROVIDER: 'fake'}});
  port = await new Promise((done, fail) => {
    let output = '';
    service.once('exit', code => fail(Error('the service stopped: ' + code)));
    service.stdout.on('data', data => { const found = /listening on (\d+)/.exec(output += data); if (found) done(Number(found[1])); });
  });
}
async function stopService() {
  if (service.exitCode !== null) return;
  const gone = new Promise(done => service.once('exit', done));
  service.kill();
  await gone;
}

test.beforeEach(async () => {
  filter = false; tamper = null; port = undefined;
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dw1-login-'));
  provider = await listen((request, response) => {
    if (request.url === '/filter') return redirect(response, `${origin}/filter-ok`);
    // The return to the page, which a test may alter.
    forward(request, response, location => {
      if (!tamper) return location;
      const back = new URL(location);
      tamper(back);
      return back.href;
    });
  });
  other = `http://127.0.0.1:${provider.address().port}`;
  site = await listen((request, response) => {
    const url = new URL(request.url, 'http://x');
    if (url.pathname === '/filter-ok') return redirect(response, '/', ['filter=ok; HttpOnly; Path=/']);
    if (filter && !/(^|; )filter=ok/.test(request.headers.cookie ?? '')) return redirect(response, `${other}/filter`);
    // The provider is another site, as Google is.
    if (url.pathname.startsWith('/api/')) return forward(request, response, location => location.replace(`${origin}/api/fake/`, `${other}/api/fake/`));
    const name = url.pathname === '/' ? 'dw1.html' : url.pathname.slice(1);
    if (!/^[\w-]+\.\w+$/.test(name) || !fs.existsSync(path.join(build, name))) return response.writeHead(404, headers).end();
    response.writeHead(200, {...headers, 'Content-Type': TYPES[name.split('.').pop()]});
    fs.createReadStream(path.join(build, name)).pipe(response);
  });
  origin = `http://localhost:${site.address().port}`;
  await startService();
});
test.afterEach(async () => {
  await stopService();
  for (const server of [provider, site]) { server.closeAllConnections(); server.close(); }
  fs.rmSync(folder, {recursive: true, force: true});
});

// What the Game needs: isolation and a thread that shares the memory of the page.
const isolated = page => page.evaluate(() => new Promise(done => {
  const memory = new WebAssembly.Memory({initial: 1, maximum: 1, shared: true}), words = new Int32Array(memory.buffer);
  const worker = new Worker(URL.createObjectURL(new Blob(['onmessage = e => { Atomics.store(new Int32Array(e.data.buffer), 0, 7); postMessage(0); }'])));
  worker.onmessage = () => done(crossOriginIsolated && Atomics.load(words, 0) === 7);
  worker.onerror = () => done(false);
  worker.postMessage(memory);
}));
const status = page => page.locator('#account-status');
// Every request to /api/ of the context, workers and the service worker included where the browser reports them.
function apiRequests(context) {
  const seen = [];
  context.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) seen.push(request.url()); });
  return seen;
}
const home = async page => {
  await page.goto(origin);
  await expect(page.locator('#launcher')).toBeVisible();
};
const toProvider = async page => {
  await (await reveal(page, '#sign-in')).click();
  await page.waitForURL(url => url.origin === other);
};
const enter = async (page, person = 'ana') => {
  await toProvider(page);
  await page.locator('[name=person]').fill(person);
  await page.locator('button').click();
  await page.waitForURL(url => url.origin === origin);
};
const play = async page => {
  await dismiss(page);
  await page.evaluate(() => boot(['--frames', '100000', '--pattern']));
  await expect.poll(() => page.evaluate(() => window.Module?.frames?.shown ?? 0), {timeout: 30000}).toBeGreaterThan(10);
};

test.use({serviceWorkers: 'allow'});
test('without signing in, opening, browsing the Opciones and playing ask nothing of /api/', async ({page, context}) => {
  const failures = errors(page), seen = apiRequests(context);
  await home(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await home(page);
  await reveal(page, '#sign-in');
  for (const tab of await page.locator('[data-tab]').filter({visible: true}).all()) await tab.click();
  await play(page);
  await reveal(page, '#sign-in');
  await expect(page.locator('#sign-in')).toBeHidden();
  await page.waitForTimeout(500);
  expect(seen).toEqual([]);
  expect(failures).toEqual([]);
});

test('signing in comes back isolated, asks for a nickname, and the account follows to another browser', async ({page, context, browser}) => {
  const failures = errors(page);
  expect(Object.keys(headers).sort()).toEqual(['Content-Security-Policy', 'Cross-Origin-Embedder-Policy', 'Cross-Origin-Opener-Policy', 'Cross-Origin-Resource-Policy', 'Referrer-Policy']);
  await home(page);
  expect(await isolated(page)).toBe(true);
  // Also with the page controlled by its service worker, which answers the return to /.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await home(page);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await enter(page);
  await expect(status(page)).toHaveText('Elegí un apodo.');
  await expect(page.locator('#nickname')).toBeVisible();
  expect(await isolated(page)).toBe(true);
  expect(await page.evaluate(() => document.cookie)).toBe('');
  await page.locator('#nickname').fill('x'.repeat(21));
  await page.locator('#nickname-form button').click();
  await expect(status(page)).toHaveText('Usá de 1 a 20 caracteres visibles.');
  await page.locator('#nickname').fill(' Ana ');
  await page.locator('#nickname-form button').click();
  await expect(status(page)).toHaveText('Apodo guardado.');
  await expect(page.locator('#nickname')).toHaveValue('Ana');
  // Open again: signed in, and nothing pops up.
  await home(page);
  await expect(page.locator('#options')).not.toHaveClass(/open/);
  await expect(await reveal(page, '#nickname')).toHaveValue('Ana');
  // Another browser, the same account.
  const second = await browser.newContext({serviceWorkers: 'block'}), twin = await second.newPage();
  await home(twin);
  await enter(twin);
  await expect(await reveal(twin, '#nickname')).toHaveValue('Ana');
  // Leaving there keeps this one signed in.
  await twin.locator('#sign-out').click();
  await expect(twin.locator('#sign-in')).toBeVisible();
  await second.close();
  await home(page);
  await expect(await reveal(page, '#nickname')).toHaveValue('Ana');
  // During the Game: the nickname, and no button that leaves.
  await play(page);
  await reveal(page, '#nickname-shown');
  await expect(page.locator('#nickname-shown')).toHaveText('Ana');
  for (const id of ['#sign-in', '#sign-out', '#nickname']) await expect(page.locator(id)).toBeHidden();
  expect(failures).toEqual([]);
});

test('a cancelled or altered login comes back without a session', async ({page, context}) => {
  await home(page);
  await toProvider(page);
  await page.getByText('Cancelar').click();
  await page.waitForURL(url => url.origin === origin);
  await expect(status(page)).toHaveText('Ingreso cancelado.');
  expect(page.url()).toBe(origin + '/');
  await expect(page.locator('#sign-in')).toBeVisible();
  // A login that did not finish leaves nothing to ask about.
  const seen = apiRequests(context);
  await home(page);
  await page.waitForTimeout(500);
  expect(seen).toEqual([]);
  for (const [result, text] of [['full', 'No hay lugar para cuentas nuevas.'], ['none', 'Este servidor no tiene cuentas.']]) {
    await page.goto('about:blank');
    await page.goto(`${origin}/#login=${result}`);
    await expect(status(page)).toHaveText(text);
    expect(page.url()).toBe(origin + '/');
  }
  for (const what of ['state', 'code']) {
    tamper = back => back.searchParams.set(what, 'made-up');
    await home(page);
    await enter(page);
    await expect(status(page), what).toHaveText('No se pudo entrar. Probá de nuevo.');
    await expect(page.locator('#sign-in')).toBeVisible();
    expect(await isolated(page)).toBe(true);
  }
  expect((await context.cookies()).map(c => c.name)).toEqual([]);
});

test('a service that is down or a session that ended leave the page working', async ({page, context}) => {
  const failures = errors(page);
  await home(page);
  await enter(page);
  await expect(status(page)).toHaveText('Elegí un apodo.');
  await stopService();
  await (await reveal(page, '#sign-out')).click();
  await expect(status(page)).toHaveText('No se pudo salir. Tu sesión sigue abierta.');
  await home(page);
  await expect(await reveal(page, '#account-status')).toHaveText('Sin conexión con tu cuenta.');
  await expect(page.locator('#signed-in')).toBeVisible();
  await play(page);
  await expect(page.locator('.sheet.open')).toHaveCount(0);
  // The session is still there after a restart.
  await startService();
  await home(page);
  await reveal(page, '#sign-out');
  await expect(status(page)).toHaveText('');
  await context.clearCookies();
  await page.locator('#nickname').fill('Ana');
  await page.locator('#nickname-form button').click();
  await expect(status(page)).toHaveText('Tu sesión venció. Entrá de nuevo.');
  await expect(page.locator('#sign-in')).toBeVisible();
  // The same when the page finds it out on opening.
  await enter(page);
  await expect(status(page)).toHaveText('Elegí un apodo.');
  await context.clearCookies();
  await home(page);
  await expect(await reveal(page, '#account-status')).toHaveText('Tu sesión venció. Entrá de nuevo.');
  await expect(page.locator('#sign-in')).toBeVisible();
  // Forgotten: nothing else is asked.
  const seen = apiRequests(context);
  await home(page);
  await page.waitForTimeout(500);
  expect(seen).toEqual([]);
  // Without the service, «Entrar» stays on the page.
  await stopService();
  await (await reveal(page, '#sign-in')).click();
  await expect(status(page)).toHaveText('No se pudo conectar. Probá de nuevo.');
  expect(failures).toEqual([]);
});

test('a filter in front of the server does not change the account', async ({page, context}) => {
  filter = true;
  await home(page);
  await enter(page);
  await page.locator('#nickname').fill('Ana');
  await page.locator('#nickname-form button').click();
  await expect(status(page)).toHaveText('Apodo guardado.');
  // Its session ends with the page open: the request is redirected to another site, which the CSP blocks.
  await context.clearCookies({name: 'filter'});
  await page.locator('#nickname').fill('Otro');
  await page.locator('#nickname-form button').click();
  await expect(status(page)).toHaveText('No se pudo guardar: sin conexión con tu cuenta.');
  filter = false;
  await home(page);
  await expect(await reveal(page, '#nickname')).toHaveValue('Ana');
});
