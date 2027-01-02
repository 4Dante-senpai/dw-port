// Story 18.1 (AD-19): a login by redirection comes back to an isolated page. Everything is simulated: the identity provider and
// the filter in front of the server are another site (127.0.0.1); the page has the headers of the deploy image.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const build = process.env.DW1_WEB_BUILD;
const headers = Object.fromEntries([...fs.readFileSync(path.join(__dirname, '../deploy/nginx.conf'), 'utf8')
  .matchAll(/add_header (Cross-Origin-\S+|Content-Security-Policy|Referrer-Policy) ("[^"]+"|\S+) always;/g)].map(m => [m[1], m[2].replace(/"/g, '')]));
const TYPES = {html: 'text/html', js: 'text/javascript', wasm: 'application/wasm', tsv: 'text/plain', txt: 'text/plain', png: 'image/png', webmanifest: 'application/manifest+json'};
const listen = handler => new Promise(done => { const server = http.createServer(handler).listen(0, () => done(server)); });
const hash = text => crypto.createHash('sha256').update(text).digest('base64url');
let provider, site, origin, filter, codes, sessions;
const redirect = (response, location, cookies = []) => response.writeHead(303, {...headers, Location: location, 'Set-Cookie': cookies}).end();
const cookies = request => Object.fromEntries((request.headers.cookie ?? '').split('; ').map(c => c.split('=')));

test.beforeEach(async () => {
  filter = false; codes = new Map(); sessions = new Map();
  provider = await listen((request, response) => {
    const url = new URL(request.url, 'http://x'), ask = url.searchParams;
    if (url.pathname === '/filter') return redirect(response, `${origin}/filter-ok`);
    if (url.pathname === '/accept') codes.set('code1', {challenge: ask.get('code_challenge'), sub: 'person-1'});
    const back = `${ask.get('redirect_uri')}?state=${ask.get('state')}`;
    response.setHeader('Content-Type', 'text/html');
    response.end(`<a id="yes" href="/accept${url.search}">yes</a><a id="go" href="${back}&code=code1">go</a><a id="no" href="${back}&error=access_denied">no</a>`);
  });
  site = await listen((request, response) => {
    const url = new URL(request.url, 'http://x'), sent = cookies(request);
    if (url.pathname === '/filter-ok') return redirect(response, '/', ['filter=ok; HttpOnly; Path=/']);
    if (filter && sent.filter !== 'ok') return redirect(response, `http://127.0.0.1:${provider.address().port}/filter`);
    if (url.pathname === '/api/login') {
      const state = crypto.randomBytes(16).toString('base64url'), verifier = crypto.randomBytes(32).toString('base64url');
      return redirect(response, `http://127.0.0.1:${provider.address().port}/?` + new URLSearchParams({redirect_uri: `${origin}/api/callback`,
        state, code_challenge: hash(verifier), code_challenge_method: 'S256', scope: 'openid', response_type: 'code'}),
      [`__Host-login=${state}.${verifier}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`]);
    }
    if (url.pathname === '/api/callback') {
      const [state, verifier] = (sent['__Host-login'] ?? '').split('.'), code = codes.get(url.searchParams.get('code'));
      const gone = '__Host-login=; HttpOnly; Secure; Path=/; Max-Age=0';
      if (!state || state !== url.searchParams.get('state') || !code || code.challenge !== hash(verifier)) return redirect(response, '/', [gone]);
      const session = crypto.randomBytes(32).toString('base64url');
      sessions.set(hash(session), code.sub);
      return redirect(response, '/', [gone, `__Host-session=${session}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=3600`]);
    }
    if (url.pathname === '/api/me') {
      const sub = sessions.get(hash(sent['__Host-session'] ?? ''));
      return response.writeHead(sub ? 200 : 401, {...headers, 'Content-Type': 'application/json'}).end(JSON.stringify({sub}));
    }
    const name = url.pathname === '/' ? 'dw1.html' : url.pathname.slice(1);
    if (!/^[\w-]+\.\w+$/.test(name) || !fs.existsSync(path.join(build, name))) return response.writeHead(404, headers).end();
    response.writeHead(200, {...headers, 'Content-Type': TYPES[name.split('.').pop()]});
    fs.createReadStream(path.join(build, name)).pipe(response);
  });
  origin = `http://localhost:${site.address().port}`;
});
test.afterEach(() => { for (const server of [provider, site]) { server.closeAllConnections(); server.close(); } });

// What the Game needs: isolation and a thread that shares the memory of the page.
const isolated = page => page.evaluate(() => new Promise(done => {
  const memory = new WebAssembly.Memory({initial: 1, maximum: 1, shared: true}), words = new Int32Array(memory.buffer);
  const worker = new Worker(URL.createObjectURL(new Blob(['onmessage = e => { Atomics.store(new Int32Array(e.data.buffer), 0, 7); postMessage(0); }'])));
  worker.onmessage = () => done(crossOriginIsolated && Atomics.load(words, 0) === 7);
  worker.onerror = () => done(false);
  worker.postMessage(memory);
}));
const me = page => page.evaluate(async () => { const r = await fetch('/api/me'); return r.ok ? (await r.json()).sub : r.status; });
const enter = async page => {
  await page.evaluate(() => { location.href = '/api/login'; });
  await page.locator('#yes').click();
  await page.locator('#go').click();
  await page.waitForURL(origin + '/');
};
test.use({serviceWorkers: 'allow'});
test('the login comes back signed in, isolated, and with a cookie the page cannot read', async ({page}) => {
  expect(Object.keys(headers).sort()).toEqual(['Content-Security-Policy', 'Cross-Origin-Embedder-Policy', 'Cross-Origin-Opener-Policy', 'Cross-Origin-Resource-Policy', 'Referrer-Policy']);
  await page.goto(origin);
  expect(await isolated(page)).toBe(true);
  expect(await me(page)).toBe(401);
  // Also with the page controlled by its service worker, which answers the return to /.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await enter(page);
  expect(await isolated(page)).toBe(true);
  expect(await me(page)).toBe('person-1');
  expect(await page.evaluate(() => document.cookie)).toBe('');
});
test('a cancelled or altered login comes back without a session', async ({page}) => {
  await page.goto(origin);
  await page.evaluate(() => { location.href = '/api/login'; });
  await page.locator('#no').click();
  await page.waitForURL(origin + '/');
  expect(await me(page)).toBe(401);
  // Each on a fresh login, whose cookie is there: another state with a good code, then the right state with someone else's code.
  for (const what of ['state', 'code']) {
    await page.evaluate(() => { location.href = '/api/login'; });
    await page.locator('#yes').click();
    const back = new URL(await page.locator('#go').getAttribute('href'));
    codes.set('stolen', {challenge: hash('other'), sub: 'person-2'});
    back.searchParams.set(what, what === 'state' ? 'made-up' : 'stolen');
    await page.goto(back.href);
    expect(new URL(page.url()).pathname).toBe('/');
    expect(await me(page), what).toBe(401);
    expect(await isolated(page)).toBe(true);
  }
});
test('a filter in front of the server does not change the account', async ({page, context}) => {
  const seen = [];
  for (const on of [true, false]) {
    filter = on;
    await context.clearCookies();
    await page.goto(origin);
    await enter(page);
    expect(await isolated(page)).toBe(true);
    seen.push(await me(page));
  }
  expect(seen).toEqual(['person-1', 'person-1']);
});
