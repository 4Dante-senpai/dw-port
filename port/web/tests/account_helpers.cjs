// The real accounts service with the simulated provider, for the suites of the account (login, cloud). The page has the
// headers of the deploy image; the provider and the filter in front of the server are another site (127.0.0.1).
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {spawn} = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const {reveal, dismiss} = require('./storage.cjs');
const build = process.env.DW1_WEB_BUILD;
const headers = Object.fromEntries([...fs.readFileSync(path.join(__dirname, '../deploy/nginx.conf'), 'utf8')
  .matchAll(/add_header (Cross-Origin-\S+|Content-Security-Policy|Referrer-Policy) ("[^"]+"|\S+) always;/g)].map(m => [m[1], m[2].replace(/"/g, '')]));
const TYPES = {html: 'text/html', js: 'text/javascript', wasm: 'application/wasm', tsv: 'text/plain', txt: 'text/plain', png: 'image/png', webmanifest: 'application/manifest+json'};
const listen = handler => new Promise(done => { const server = http.createServer(handler).listen(0, () => done(server)); });
// What a test reads or changes: filter, a login in front of the site; tamper, of the return of the provider.
const env = {origin: '', other: '', folder: '', filter: false, tamper: null};
let provider, site, service, port;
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
    env: {...process.env, DW1_DATA_DIR: env.folder, DW1_BACKUP_DIR: env.folder, DW1_API_PORT: String(port ?? 0), DW1_ORIGIN: env.origin, DW1_PROVIDER: 'fake'}});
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

// Each test of the file that calls it gets the site, the provider and a new service.
function useService() {
test.beforeEach(async () => {
  env.filter = false; env.tamper = null; port = undefined;
  env.folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dw1-login-'));
  provider = await listen((request, response) => {
    if (request.url === '/filter') return redirect(response, `${env.origin}/filter-ok`);
    // The return to the page, which a test may alter.
    forward(request, response, location => {
      if (!env.tamper) return location;
      const back = new URL(location);
      env.tamper(back);
      return back.href;
    });
  });
  env.other = `http://127.0.0.1:${provider.address().port}`;
  site = await listen((request, response) => {
    const url = new URL(request.url, 'http://x');
    if (url.pathname === '/filter-ok') return redirect(response, '/', ['filter=ok; HttpOnly; Path=/']);
    if (env.filter && !/(^|; )filter=ok/.test(request.headers.cookie ?? '')) return redirect(response, `${env.other}/filter`);
    // The provider is another site, as Google is.
    if (url.pathname.startsWith('/api/')) return forward(request, response, location => location.replace(`${env.origin}/api/fake/`, `${env.other}/api/fake/`));
    const name = url.pathname === '/' ? 'dw1.html' : url.pathname.slice(1);
    if (!/^[\w-]+\.\w+$/.test(name) || !fs.existsSync(path.join(build, name))) return response.writeHead(404, headers).end();
    response.writeHead(200, {...headers, 'Content-Type': TYPES[name.split('.').pop()]});
    fs.createReadStream(path.join(build, name)).pipe(response);
  });
  env.origin = `http://localhost:${site.address().port}`;
  await startService();
});
test.afterEach(async () => {
  await stopService();
  for (const server of [provider, site]) { server.closeAllConnections(); server.close(); }
  fs.rmSync(env.folder, {recursive: true, force: true});
});
}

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
  await page.goto(env.origin);
  await expect(page.locator('#launcher')).toBeVisible();
};
const toProvider = async page => {
  await (await reveal(page, '#sign-in')).click();
  await page.waitForURL(url => url.origin === env.other);
};
const enter = async (page, person = 'ana') => {
  await toProvider(page);
  await page.locator('[name=person]').fill(person);
  await page.locator('button').click();
  await page.waitForURL(url => url.origin === env.origin);
};
const play = async page => {
  await dismiss(page);
  await page.evaluate(() => boot(['--frames', '100000', '--pattern']));
  await expect.poll(() => page.evaluate(() => window.Module?.frames?.shown ?? 0), {timeout: 30000}).toBeGreaterThan(10);
};
module.exports = {env, headers, useService, startService, stopService, isolated, status, apiRequests, home, toProvider, enter, play};
