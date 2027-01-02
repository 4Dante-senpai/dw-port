// node --test port/server/test.mjs: the I/O matrices of stories 18.2 and 18.3.
import assert from 'node:assert';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync,
  utimesSync, writeFileSync} from 'node:fs';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {MIGRATIONS, backup, deleteAccount, open, openExisting, restore, stats} from './db.mjs';
import {fakeProvider} from './fake.mjs';
import {oidc} from './oidc.mjs';
import {BODY_LIMIT, LIMITS, configure, createServer, routes} from './server.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const NOW = Date.parse('2027-03-20T12:00:00Z'), DAY = 86400000;

function folders(t) {
  const root = mkdtempSync(join(tmpdir(), 'dw1-server-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const data = join(root, 'data'), backups = join(root, 'backup');
  mkdirSync(data);
  mkdirSync(backups);
  return {root, data, backups};
}
const add = (db, id) => {
  db.prepare("INSERT INTO accounts VALUES (?, 'test', ?, NULL, 0)").run(id, id);
  db.prepare("INSERT INTO sessions VALUES (?, ?, 0)").run('hash-' + id, id);
};
const ids = db => db.prepare('SELECT id FROM accounts ORDER BY id').all().map(row => row.id);
const look = data => {
  const db = openExisting(data);
  try { return {ids: ids(db), sessions: db.prepare('SELECT count(*) AS n FROM sessions').get().n}; } finally { db.close(); }
};

async function serve(t, table) {
  const lines = [], server = createServer(table, line => lines.push(line));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return {url: `http://127.0.0.1:${server.address().port}`, lines};
}

test('status, unknown routes and methods, and what the log keeps', async t => {
  const {data, backups} = folders(t), db = open(data, backups);
  const {url, lines} = await serve(t, routes(db));
  let response = await fetch(url + '/api/status');
  assert.deepStrictEqual([response.status, await response.json(), response.headers.get('cache-control')], [200, {ok: true}, 'no-store']);
  response = await fetch(url + '/api/x?code=secret', {headers: {Cookie: 'session=secret'}});
  assert.deepStrictEqual([response.status, await response.json()], [404, {error: 'not found'}]);
  response = await fetch(url + '/api/status', {method: 'PUT', body: 'secret'});
  assert.deepStrictEqual([response.status, response.headers.get('allow')], [405, 'GET']);
  await response.json();
  db.close();
  response = await fetch(url + '/api/status');
  assert.deepStrictEqual([response.status, await response.json()], [503, {ok: false}]);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.match(lines.join('\n'), /^GET \/api\/x 404 \d+ms\nPUT \/api\/status 405 \d+ms\nGET \/api\/status 503 \d+ms$/);
});

test('a large body is refused without reading it all', async t => {
  const {url} = await serve(t, {});
  for (const headers of [{'Content-Length': 100 * BODY_LIMIT}, {'Transfer-Encoding': 'chunked'}]) {
    const request = http.request(url + '/api/x', {method: 'POST', headers});
    request.on('error', () => {}); // the server cuts the connection
    const responded = once(request, 'response');
    request.write(Buffer.alloc(BODY_LIMIT + 1)); // and never ends: the answer cannot have waited for the rest
    const [response] = await responded;
    assert.strictEqual(response.statusCode, 413);
    response.resume();
    await once(response.socket, 'close');
  }
});

test('first start, then an update keeps the data after a backup; a failed one changes nothing', t => {
  const {data, backups} = folders(t);
  let db = open(data, backups, {now: NOW});
  assert.deepStrictEqual(stats(db), {accounts: 0});
  assert.deepStrictEqual(readdirSync(backups), []);
  add(db, 'a');
  db.close();
  const broken = [...MIGRATIONS, 'CREATE TABLE extra (x); INSERT INTO missing VALUES (1)'];
  assert.throws(() => open(data, backups, {now: NOW, migrations: broken}), /missing/);
  db = openExisting(data);
  assert.strictEqual(db.prepare('PRAGMA user_version').get().user_version, 1);
  assert.strictEqual(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name = 'extra'").get().n, 0);
  db.close();
  db = open(data, backups, {now: NOW, migrations: [...MIGRATIONS, 'CREATE TABLE extra (x)']});
  assert.deepStrictEqual([ids(db), db.prepare('PRAGMA user_version').get().user_version], [['a'], 2]);
  db.close();
  assert.deepStrictEqual(readdirSync(backups), ['dw1-2027-03-20-before-v2.db']);
  // The older service against the newer database: it does not start and does not write.
  const before = readFileSync(join(data, 'dw1.db'));
  assert.throws(() => open(data, backups), /newer than this service/);
  const server = spawnSync(process.execPath, [join(here, 'server.mjs')],
    {env: {...process.env, DW1_DATA_DIR: data, DW1_BACKUP_DIR: backups, DW1_API_PORT: '0'}, encoding: 'utf8', timeout: 10000});
  assert.strictEqual(server.status, 1);
  assert.match(server.stderr, /newer than this service/);
  assert.deepStrictEqual(readFileSync(join(data, 'dw1.db')), before);
});

test('one backup a day, 14 at most', t => {
  const {data, backups} = folders(t), db = open(data, backups);
  t.after(() => db.close());
  for (let i = 0; i < 20; i++) assert.ok(backup(db, backups, {now: NOW + i * DAY}));
  assert.strictEqual(backup(db, backups, {now: NOW + 19 * DAY}), null);
  const names = readdirSync(backups).sort();
  assert.deepStrictEqual([names.length, names[0], names.at(-1)], [14, 'dw1-2027-03-26.db', 'dw1-2027-04-08.db']);
  rmSync(backups, {recursive: true});
  assert.throws(() => backup(db, backups)); // the service logs it and goes on
});

test('old files expire even when the copy fails; the newest backup and recent deletions stay', t => {
  const {data, backups} = folders(t), db = open(data, backups);
  const write = name => writeFileSync(join(backups, name), 'x');
  ['dw1-2027-01-01.db', 'dw1-2027-01-02-before-v2.db', 'dw1-2027-01-03-replaced-120000000.db',
    'dw1-2027-01-03-replaced-120000000.db-wal', 'dw1-2027-02-01.db', 'dw1-2027-03-19-replaced-120000000.db', 'left.tmp'].forEach(write);
  utimesSync(join(backups, 'left.tmp'), new Date(NOW - DAY), new Date(NOW - DAY));
  add(db, 'recent');
  deleteAccount(db, backups, 'recent', {now: NOW - 2 * DAY});
  writeFileSync(join(backups, 'deleted.txt'), 'older 2027-01-01\npartial' + readFileSync(join(backups, 'deleted.txt')));
  db.close(); // today's copy fails
  assert.throws(() => backup(db, backups, {now: NOW}));
  assert.deepStrictEqual(readdirSync(backups).sort(), ['deleted.txt', 'dw1-2027-02-01.db', 'dw1-2027-03-19-replaced-120000000.db']);
  // The list still reaches back to that old backup.
  assert.strictEqual(readFileSync(join(backups, 'deleted.txt'), 'utf8'), 'recent 2027-03-18\n');
});

test('restore keeps what was only in the log, and replaces a damaged database', async t => {
  const {data, backups} = folders(t);
  open(data, backups).close();
  const db = open(data, backups), saved = backup(db, backups, {now: NOW});
  db.close();
  const writer = spawn(process.execPath, ['--input-type=module', '-e', `
    const {open} = await import(${JSON.stringify(new URL('db.mjs', import.meta.url).href)});
    open(${JSON.stringify(data)}, ${JSON.stringify(backups)}).prepare("INSERT INTO accounts VALUES ('w', 'test', 'w', NULL, 0)").run();
    console.log('written');
    setInterval(() => {}, 1000);`], {stdio: ['ignore', 'pipe', 'inherit']});
  t.after(() => writer.kill('SIGKILL'));
  await once(writer.stdout, 'data');
  writer.kill('SIGKILL');
  await once(writer, 'exit');
  assert.ok(statSync(join(data, 'dw1.db-wal')).size > 0);
  const kept = restore(saved, data, backups, {now: NOW});
  assert.deepStrictEqual(look(data).ids, []);
  restore(kept, data, backups, {now: NOW + 1});
  assert.deepStrictEqual(look(data).ids, ['w']);
  writeFileSync(join(data, 'dw1.db'), 'damaged'.repeat(1000));
  restore(kept, data, backups, {now: NOW + 2});
  assert.deepStrictEqual(look(data).ids, ['w']);
});

test('restore applies the deletions, closes the sessions and keeps the replaced database', t => {
  const {data, backups} = folders(t), db = open(data, backups);
  add(db, 'a');
  add(db, 'gone');
  const saved = backup(db, backups, {now: NOW});
  deleteAccount(db, backups, 'gone', {now: NOW});
  add(db, 'later');
  db.close();
  const kept = restore(saved, data, backups, {now: NOW});
  assert.deepStrictEqual(look(data), {ids: ['a'], sessions: 0});
  // The replaced database can be restored too.
  restore(kept, data, backups, {now: NOW + 1});
  assert.deepStrictEqual(look(data).ids, ['a', 'later']);
  // Into an empty volume.
  const other = folders(t);
  assert.strictEqual(restore(saved, other.data, other.backups), null);
  assert.deepStrictEqual(look(other.data).ids, ['a', 'gone']);
  // Old entries leave the deletion list with the backups that had the account.
  const again = open(data, backups);
  backup(again, backups, {now: NOW + 16 * DAY});
  again.close();
  assert.strictEqual(readFileSync(join(backups, 'deleted.txt'), 'utf8'), '');
});

test('a damaged file or a running service leave the database as it was', async t => {
  const {root, data, backups} = folders(t);
  const server = spawn(process.execPath, [join(here, 'server.mjs')],
    {env: {...process.env, DW1_DATA_DIR: data, DW1_BACKUP_DIR: backups, DW1_API_PORT: '0'}, stdio: ['ignore', 'pipe', 'inherit']});
  t.after(() => server.kill('SIGKILL'));
  let output = '';
  while (!output.includes('listening')) output += (await once(server.stdout, 'data'))[0];
  const [saved] = readdirSync(backups); // written at start
  assert.match(saved, /^dw1-\d{4}-\d\d-\d\d\.db$/);
  const cli = (...args) => spawnSync(process.execPath, [join(here, 'cli.mjs'), ...args],
    {env: {...process.env, DW1_DATA_DIR: data, DW1_BACKUP_DIR: backups}, encoding: 'utf8'});
  assert.strictEqual(cli('stats').stdout, `{"accounts":0,"newest_backup":"${saved.slice(4, 14)}"}\n`);
  assert.strictEqual(cli('backup').status, 0);
  assert.match(cli('restore', join(backups, saved)).stderr, /stop the service/);
  server.kill('SIGTERM');
  assert.deepStrictEqual(await once(server, 'exit'), [0, null]);
  const before = readFileSync(join(data, 'dw1.db'));
  for (const [name, content] of [['junk', 'not a database'.repeat(100)], ['cut', readFileSync(join(backups, saved)).subarray(0, 6000)], ['empty', '']]) {
    writeFileSync(join(root, name), content);
    assert.strictEqual(cli('restore', join(root, name)).status, 1, name);
    assert.deepStrictEqual(readFileSync(join(data, 'dw1.db')), before, name);
  }
  assert.strictEqual(cli('restore', join(backups, 'missing.db')).status, 1);
  assert.strictEqual(existsSync(join(data, 'restore.tmp')), false);
  assert.strictEqual(cli('restore', join(backups, saved)).status, 0);
});

// The service with the simulated provider, as it runs in testing. options.claims alters the ID tokens.
async function accounts(t, {claims, data, backups, origin = 'http://dw1.test', now, limits, timeout} = {}) {
  if (!data) ({data, backups} = folders(t));
  const db = open(data, backups), lines = [];
  t.after(() => { if (db.isOpen) db.close(); });
  const fake = fakeProvider(origin, {claims});
  let url;
  const provider = oidc({...fake.config, discovery: () => `${url}/api/fake/.well-known/openid-configuration`});
  const table = {...routes(db, {origin, name: 'fake', provider, log: line => lines.push(line), now, limits, timeout}), ...fake.routes};
  ({url} = await serve(t, table));
  return {db, url, table, lines, data, backups, origin};
}
// A browser: keeps cookies and follows nothing by itself. The public origin is played by the local address.
function browser(service) {
  const jar = new Map(), set = [];
  async function go(path, {method = 'GET', body, headers = {}} = {}) {
    const response = await fetch(new URL(path.replace(service.origin, ''), service.url), {method, body, redirect: 'manual',
      headers: {Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...headers}});
    for (const line of response.headers.getSetCookie()) {
      set.push(line);
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
      if (/Max-Age=0/.test(line)) jar.delete(name); else jar.set(name, value);
    }
    const text = await response.text();
    return {status: response.status, location: response.headers.get('location'), text,
      json: response.headers.get('content-type') === 'application/json' ? JSON.parse(text) : null};
  }
  // Up to the return address of the provider, which the caller may alter before following it.
  async function start(person, extra = `person=${person}`) {
    const login = await go('/api/login');
    return new URL((await go(`${login.location}&${extra}`)).location);
  }
  return {jar, set, go, start,
    enter: async person => (await go((await start(person)).href)).location,
    me: async () => { const r = await go('/api/me'); return r.status === 200 ? r.json.nickname : r.status; },
    rename: (nickname, headers = {Origin: service.origin}) => go('/api/me', {method: 'PUT', body: JSON.stringify({nickname}), headers}),
    logout: (headers = {Origin: service.origin}) => go('/api/logout', {method: 'POST', headers})};
}
const count = (db, table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;

test('first login, then the same account and nickname from another browser; only hashes and no mail are stored', async t => {
  const service = await accounts(t), one = browser(service), two = browser(service);
  assert.strictEqual(await one.me(), 401);
  assert.strictEqual(await one.enter('ana'), '/');
  assert.strictEqual(await one.me(), null); // no nickname yet
  assert.strictEqual((await one.rename('  Ana 🦖 ')).json.nickname, 'Ana 🦖');
  assert.strictEqual(await two.enter('ana'), '/');
  assert.strictEqual(await two.me(), 'Ana 🦖');
  assert.strictEqual(count(service.db, 'accounts'), 1);
  assert.strictEqual(count(service.db, 'sessions'), 2);
  const row = service.db.prepare('SELECT * FROM accounts').get();
  assert.deepStrictEqual(Object.keys(row), ['id', 'provider', 'subject', 'nickname', 'created']);
  assert.deepStrictEqual([row.provider, row.subject], ['fake', 'ana']);
  const token = one.jar.get('dw1_session');
  assert.strictEqual(Buffer.from(token, 'base64url').length, 32);
  assert.strictEqual(service.db.prepare('SELECT count(*) AS n FROM sessions WHERE hash = ?').get(token).n, 0);
  assert.ok(one.set.some(line => /^dw1_session=.+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=7776000$/.test(line)));
  assert.ok(!service.lines.join().includes(token));
  // The session survives a restart of the service.
  service.db.close();
  const again = await accounts(t, {data: service.data, backups: service.backups}), three = browser(again);
  three.jar.set('dw1_session', token);
  assert.strictEqual(await three.me(), 'Ana 🦖');
});

test('the authorization request: openid only, PKCE, state and nonce', async t => {
  const service = await accounts(t), player = browser(service);
  const ask = new URL((await player.go('/api/login')).location).searchParams;
  assert.deepStrictEqual([ask.get('scope'), ask.get('response_type'), ask.get('code_challenge_method'), ask.get('redirect_uri')],
    ['openid', 'code', 'S256', 'http://dw1.test/api/callback']);
  for (const name of ['state', 'nonce', 'code_challenge']) assert.ok(ask.get(name).length >= 43, name);
  assert.match(player.set[0], /^dw1_login=.+; HttpOnly; SameSite=Lax; Max-Age=600$/);
});

test('cancelled, and the same return twice', async t => {
  const service = await accounts(t), player = browser(service);
  const cancel = await player.start('ana', 'cancel=1');
  assert.strictEqual((await player.go(cancel.href)).location, '/#login=cancelled');
  assert.deepStrictEqual([player.jar.size, count(service.db, 'accounts'), count(service.db, 'sessions')], [0, 0, 0]);
  const back = await player.start('ana');
  assert.strictEqual((await player.go(back.href)).location, '/');
  assert.strictEqual((await player.go(back.href)).location, '/');
  assert.strictEqual(count(service.db, 'sessions'), 1);
});

test('an altered login opens nothing', async t => {
  let change = {};
  const service = await accounts(t, {claims: value => ({...value, ...change})});
  const refused = async (what, alter = () => {}, reason = what) => {
    const player = browser(service), back = await player.start('ana');
    alter(back, player);
    assert.strictEqual((await player.go(back.href)).location, '/#login=failed', what);
    assert.deepStrictEqual([count(service.db, 'accounts'), count(service.db, 'sessions'), player.jar.has('dw1_session')], [0, 0, false], what);
    assert.match(service.lines.at(-1), new RegExp(reason), what);
  };
  await refused('state', back => back.searchParams.set('state', 'made-up'), 'wrong state');
  await refused('code', back => back.searchParams.set('code', 'made-up'), 'answered 400');
  await refused('no code', back => back.searchParams.delete('code'));
  await refused('no login cookie', (back, player) => player.jar.clear());
  for (const [claim, value] of [['nonce', 'other'], ['iss', 'http://other'], ['aud', 'other'], ['aud', ['dw1-fake', 'other']], ['exp', 1], ['sub', 5]]) {
    change = {[claim]: value};
    await refused(`wrong ${claim}`);
  }
  change = {};
  // A token changed after it was signed.
  const token = service.table['/api/fake/token'].POST;
  service.table['/api/fake/token'] = {POST: (...args) => {
    const [status, {id_token: signed}] = token(...args), [head, body, signature] = signed.split('.');
    const other = Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(body, 'base64url')), sub: 'eve'})).toString('base64url');
    return [status, {id_token: `${head}.${other}.${signature}`}];
  }};
  await refused('wrong signature');
});

test('a provider that fails or is too slow', async t => {
  const service = await accounts(t, {timeout: 300});
  for (const [handler, reason] of [[() => [500, {}], 'answered 500'], [() => new Promise(() => {}), 'timeout|in time'], [() => [200, 'nonsense'], 'JSON']]) {
    service.table['/api/fake/token'] = {POST: handler};
    const player = browser(service);
    assert.strictEqual(await player.enter('ana'), '/#login=failed');
    assert.match(service.lines.at(-1), new RegExp(reason));
  }
  assert.strictEqual(count(service.db, 'accounts'), 0);
});

test('a session lasts 90 days from its last use, and leaving closes only that one', async t => {
  let time = Date.now();
  const service = await accounts(t, {now: () => time}), one = browser(service), two = browser(service);
  await one.enter('ana');
  await two.enter('ana');
  time += 89 * DAY;
  assert.strictEqual(await one.me(), null);
  time += 89 * DAY;
  assert.strictEqual(await one.me(), null);
  assert.strictEqual(await two.me(), 401);
  const token = one.jar.get('dw1_session');
  await two.enter('ana');
  assert.strictEqual((await one.logout()).status, 200);
  assert.strictEqual(one.jar.size, 0);
  one.jar.set('dw1_session', token);
  assert.strictEqual(await one.me(), 401);
  assert.strictEqual(await two.me(), null);
  assert.strictEqual((await one.logout()).status, 200); // again, without a session
  // Signing in again closes the previous session of that browser.
  const old = two.jar.get('dw1_session');
  await two.enter('ana');
  one.jar.set('dw1_session', old);
  assert.strictEqual(await one.me(), 401);
  assert.strictEqual(await two.me(), null);
  // Expired sessions leave the database with the next login.
  time += 91 * DAY;
  await one.enter('ana');
  assert.strictEqual(count(service.db, 'sessions'), 1);
});

test('a change needs the own Origin; nicknames are 1 to 20 visible characters; 60 writes a minute', async t => {
  let time = Math.ceil(Date.now() / 60000) * 60000;
  const service = await accounts(t, {now: () => time}), player = browser(service), other = browser(service);
  await player.enter('ana');
  await other.enter('beto');
  for (const headers of [{}, {Origin: 'http://evil.test'}, {Origin: 'null'}]) {
    assert.strictEqual((await player.rename('x', headers)).status, 403);
    assert.strictEqual((await player.logout(headers)).status, 403);
  }
  assert.strictEqual(await player.me(), null);
  assert.strictEqual((await browser(service).rename('x')).status, 401);
  for (const bad of ['', '   ', 'a'.repeat(21), 'a\nb', 'a\u0000', 'a\u202eb', '\u200b', '\u3164', '\u2800', '\u034f', '\u{1f468}\u200d',
    'a\u200db', 5, null])
    assert.strictEqual((await player.rename(bad)).status, 400, JSON.stringify(bad));
  const junk = await player.go('/api/me', {method: 'PUT', body: 'null', headers: {Origin: service.origin}});
  assert.deepStrictEqual([junk.status, junk.json.error], [400, 'Usá de 1 a 20 caracteres visibles.']);
  assert.strictEqual((await other.rename('\u{1f469}\u{1f3fd}\u200d\u{1f4bb} \u{1f3f3}\ufe0f\u200d\u{1f308}')).status, 200);
  assert.strictEqual((await player.rename('🦖'.repeat(20))).status, 200);
  assert.strictEqual((await other.rename('🦖'.repeat(20))).status, 200); // repeated is fine
  for (let i = 15; i < LIMITS.writes; i++) await player.rename('Ana');
  assert.strictEqual((await player.rename('Ana')).status, 429);
  assert.strictEqual((await other.rename('Beto')).status, 200);
  time += 60000;
  assert.strictEqual((await player.rename('Ana')).status, 200);
});

test('limits: accounts and logins', async t => {
  assert.deepStrictEqual(LIMITS, {accounts: 1000, writes: 60, logins: 120});
  let time = Math.ceil(Date.now() / 60000) * 60000;
  const service = await accounts(t, {now: () => time, limits: {accounts: 2, writes: 60, logins: 5}});
  assert.strictEqual(await browser(service).enter('ana'), '/');
  assert.strictEqual(await browser(service).enter('beto'), '/');
  assert.strictEqual(await browser(service).enter('carla'), '/#login=full');
  assert.strictEqual(await browser(service).enter('ana'), '/'); // an account that exists still enters
  assert.strictEqual(count(service.db, 'accounts'), 2);
  assert.strictEqual((await browser(service).go('/api/login')).status, 303);
  assert.strictEqual((await browser(service).go('/api/login')).status, 429);
  // Returns without a login under way do not count against those with one.
  time += 60000;
  for (let i = 0; i < 6; i++) assert.strictEqual((await browser(service).go('/api/callback?code=x')).location, '/#login=failed');
  assert.strictEqual(await browser(service).enter('ana'), '/');
  // A database that cannot be written ends on the page, not on an error.
  service.db.exec('PRAGMA query_only = ON');
  assert.strictEqual(await browser(service).enter('ana'), '/#login=failed');
  service.db.exec('PRAGMA query_only = OFF');
  time += 60000;
  assert.strictEqual((await browser(service).go('/api/login')).status, 303);
});

test('the cookies and headers of a filter in front change nothing', async t => {
  const service = await accounts(t), player = browser(service);
  await player.enter('ana');
  await player.rename('Ana');
  for (const value of ['one', 'two', null]) {
    if (value) player.jar.set('CF_Authorization', value);
    else player.jar.delete('CF_Authorization');
    const response = await player.go('/api/me', {headers: value ? {'Cf-Access-Authenticated-User-Email': value, 'Cf-Access-Jwt-Assertion': value} : {}});
    assert.deepStrictEqual(response.json, {nickname: 'Ana'});
  }
});

test('over HTTPS the cookies are __Host- and Secure', async t => {
  const {data, backups} = folders(t), db = open(data, backups);
  t.after(() => db.close());
  const provider = {authorize: async () => 'https://provider.test/', exchange: async () => 'ana'};
  const {url} = await serve(t, routes(db, {origin: 'https://dw1.test', name: 'google', provider}));
  const login = await fetch(url + '/api/login', {redirect: 'manual'});
  const [set] = login.headers.getSetCookie();
  assert.match(set, /^__Host-dw1_login=.+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
  const [, state] = /=([^.]+)\./.exec(set);
  const back = await fetch(`${url}/api/callback?code=c&state=${state}`, {redirect: 'manual', headers: {Cookie: set.split(';')[0]}});
  assert.match(back.headers.getSetCookie()[1], /^__Host-dw1_session=.+; Max-Age=7776000; Secure$/);
});

test('configuration: the simulated provider only over http; without keys there are no accounts', async t => {
  const {root, data, backups} = folders(t), log = () => {};
  assert.throws(() => configure({DW1_ORIGIN: 'https://dw1.test', DW1_PROVIDER: 'fake'}, log), /http:/);
  assert.throws(() => configure({DW1_PROVIDER: 'fake'}, log), /http:/);
  assert.throws(() => configure({DW1_ORIGIN: 'https://dw1.test/app'}, log), /origin/);
  assert.throws(() => configure({DW1_PROVIDER: 'other'}, log), /unknown/);
  assert.strictEqual(configure({DW1_ORIGIN: 'http://dw1.test:80/', DW1_PROVIDER: 'fake'}, log).origin, 'http://dw1.test');
  const env = {DW1_ORIGIN: 'https://dw1.test', DW1_SECRETS_DIR: join(root, 'secrets')};
  assert.strictEqual(configure(env, log).provider, undefined);
  mkdirSync(env.DW1_SECRETS_DIR);
  writeFileSync(join(env.DW1_SECRETS_DIR, 'google-client-id'), 'id\n');
  assert.strictEqual(configure(env, log).provider, undefined);
  writeFileSync(join(env.DW1_SECRETS_DIR, 'google-client-secret'), 'secret\n');
  assert.strictEqual(configure(env, log).name, 'google');
  // The process: refuses https with the simulated provider, and starts without any provider.
  const base = {...process.env, DW1_DATA_DIR: data, DW1_BACKUP_DIR: backups, DW1_API_PORT: '0', DW1_SECRETS_DIR: join(root, 'none')};
  const refused = spawnSync(process.execPath, [join(here, 'server.mjs')],
    {env: {...base, DW1_ORIGIN: 'https://dw1.test', DW1_PROVIDER: 'fake'}, encoding: 'utf8', timeout: 10000});
  assert.strictEqual(refused.status, 1);
  assert.match(refused.stderr, /simulated provider/);
  const server = spawn(process.execPath, [join(here, 'server.mjs')], {env: base, stdio: ['ignore', 'pipe', 'inherit']});
  t.after(() => server.kill('SIGKILL'));
  let output = '';
  while (!output.includes('listening')) output += (await once(server.stdout, 'data'))[0];
  const url = `http://127.0.0.1:${/listening on (\d+)/.exec(output)[1]}`;
  const login = await fetch(url + '/api/login', {redirect: 'manual'});
  assert.deepStrictEqual([login.status, login.headers.get('location')], [303, '/#login=none']);
  assert.strictEqual((await fetch(url + '/api/logout', {method: 'POST'})).status, 403);
  assert.strictEqual((await fetch(url + '/api/fake/keys')).status, 404);
});

test('only Google may spell its issuer without https://', async t => {
  let iss;
  const origin = 'http://dw1.test', fake = fakeProvider(origin, {claims: value => ({...value, iss})});
  const {url} = await serve(t, fake.routes);
  const discovery = '/api/fake/.well-known/openid-configuration', own = fake.routes[discovery].GET;
  const exchange = async issuer => {
    fake.routes[discovery] = {GET: request => [200, {...own(request)[1], issuer}]};
    const provider = oidc({...fake.config, issuer, discovery: () => url + discovery});
    const redirectUri = `${origin}/api/callback`, verifier = 'v', nonce = 'n';
    const ask = await provider.authorize({redirectUri, state: 's', nonce, verifier});
    const back = await fetch(`${ask.replace(origin, url)}&person=ana`, {redirect: 'manual'});
    return provider.exchange({code: new URL(back.headers.get('location')).searchParams.get('code'), redirectUri, verifier, nonce});
  };
  iss = 'accounts.google.com';
  assert.strictEqual(await exchange('https://accounts.google.com'), 'ana');
  await assert.rejects(exchange('https://other.test'), /wrong iss/);
  iss = 'other.test';
  await assert.rejects(exchange('https://other.test'), /wrong iss/);
});

test('unknown signing keys are asked for once a minute at most', async t => {
  let time = 0, asked = 0, kid = 'gone';
  const service = await accounts(t), fake = fakeProvider('http://dw1.test');
  const provider = oidc({...fake.config, now: () => Date.now() + time, discovery: () => `${service.url}/api/fake/.well-known/openid-configuration`});
  Object.assign(service.table, fake.routes, {'/api/fake/keys': {GET: () => { asked++; return fake.routes['/api/fake/keys'].GET(); }},
    '/api/fake/token': {POST: () => [200, {id_token: [{alg: 'RS256', kid}, {}].map(v => Buffer.from(JSON.stringify(v)).toString('base64url')).join('.') + '.x'}]}});
  const exchange = () => assert.rejects(provider.exchange({code: 'c', redirectUri: 'r', verifier: 'v', nonce: 'n'}), /unknown signing key/);
  await exchange();
  await exchange();
  assert.strictEqual(asked, 1);
  time = 61000;
  await exchange();
  assert.strictEqual(asked, 2);
  // A fetch that fails counts too.
  service.table['/api/fake/keys'] = {GET: () => { asked++; return [500, {}]; }};
  time = 122000;
  for (let i = 0; i < 2; i++) await assert.rejects(provider.exchange({code: 'c', redirectUri: 'r', verifier: 'v', nonce: 'n'}), /answered 500/);
  assert.strictEqual(asked, 3);
});
