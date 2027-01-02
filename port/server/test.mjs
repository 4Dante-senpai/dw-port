// node --test port/server/test.mjs: the I/O matrices of stories 18.2, 18.3, 18.4 and 18.6.
import assert from 'node:assert';
import {spawn, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync,
  utimesSync, writeFileSync} from 'node:fs';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {prosperity, validCard} from './card.mjs';
import {MIGRATIONS, PREVIOUS_COPIES, backup, deleteAccount, emptyLog, open, openExisting, restore, stats, writeCard} from './db.mjs';
import {fakeProvider} from './fake.mjs';
import {oidc} from './oidc.mjs';
import {BODY_LIMIT, LIMITS, configure, createServer, routes} from './server.mjs';
import fixture from '../web/tests/card_fixture.cjs';

const {syntheticCard, frame, entry} = fixture;
const EMPTY = {cards: 0, changed_30d: 0, with_game: 0, prosperity: {'0-19': 0, '20-49': 0, '50-79': 0, '80+': 0}};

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
  assert.deepStrictEqual(stats(db), {accounts: 0, ...EMPTY});
  assert.deepStrictEqual(readdirSync(backups), []);
  add(db, 'a');
  db.close();
  const broken = [...MIGRATIONS, 'CREATE TABLE extra (x); INSERT INTO missing VALUES (1)'];
  assert.throws(() => open(data, backups, {now: NOW, migrations: broken}), /missing/);
  db = openExisting(data);
  assert.strictEqual(db.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  assert.strictEqual(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name = 'extra'").get().n, 0);
  db.close();
  db = open(data, backups, {now: NOW, migrations: [...MIGRATIONS, 'CREATE TABLE extra (x)']});
  assert.deepStrictEqual([ids(db), db.prepare('PRAGMA user_version').get().user_version], [['a'], MIGRATIONS.length + 1]);
  db.close();
  assert.deepStrictEqual(readdirSync(backups), [`dw1-2027-03-20-before-v${MIGRATIONS.length + 1}.db`]);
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
  assert.deepStrictEqual(JSON.parse(cli('stats').stdout), {accounts: 0, ...EMPTY, newest_backup: saved.slice(4, 14)});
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
  const table = {...routes(db, {origin, name: 'fake', provider, backups, log: line => lines.push(line), now, limits, timeout}), ...fake.routes};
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
    const bytes = Buffer.from(await response.arrayBuffer()), text = bytes.toString();
    return {status: response.status, bytes, headers: response.headers, location: response.headers.get('location'), text,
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

test('status says where to sign in when there are accounts', async t => {
  const service = await accounts(t);
  assert.deepStrictEqual((await browser(service).go('/api/status')).json, {ok: true, origin: 'http://dw1.test'});
});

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

test('a page that shows another account than the one of the session changes and reads nothing', async t => {
  const service = await accounts(t), player = browser(service);
  await player.enter('ana');
  const shown = (await player.go('/api/me')).json.account;
  await player.enter('beto'); // another tab
  const headers = {Origin: service.origin, 'X-Account': shown};
  for (const [path, method, body] of [['/api/me', 'PUT', '{"nickname":"Ana"}'], ['/api/me', 'DELETE', '{"confirm":"BORRAR"}'],
    ['/api/cards/0', 'PUT', 'x'], ['/api/cards/0/versions', 'POST', 'x'], ['/api/cards', 'GET'], ['/api/export', 'GET']])
    assert.strictEqual((await player.go(path, {method, body, headers})).status, 412, `${method} ${path}`);
  assert.strictEqual(count(service.db, 'accounts'), 2);
  const now = (await player.go('/api/me', {headers})).json.account;
  assert.notStrictEqual(now, shown);
  assert.strictEqual((await player.go('/api/me', {method: 'DELETE', body: '{"confirm":"BORRAR"}', headers: {...headers, 'X-Account': now}})).status, 204);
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
    assert.strictEqual(response.json.nickname, 'Ana');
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

const hash = card => createHash('sha256').update(card).digest('hex');
const put = (player, slot, card, base, headers = {}) => player.go(`/api/cards/${slot}`, {method: 'PUT', body: card,
  headers: {Origin: 'http://dw1.test', 'X-Card-Sha256': hash(card), 'X-Card-Base': base ? hash(base) : 'none', ...headers}});
const cardsOf = async player => (await player.go('/api/cards')).json.cards.map(({slot, sha256}) => [slot, sha256]);

test('a Memory card goes up and down byte for byte, only over the version it starts from, and keeps 5 previous ones', async t => {
  let time = NOW;
  const service = await accounts(t, {now: () => time}), player = browser(service);
  await player.enter('ana');
  assert.deepStrictEqual(await cardsOf(player), []);
  assert.strictEqual((await player.go('/api/cards/0')).status, 404);
  const first = syntheticCard({tag: 1}), second = syntheticCard({tag: 2}), third = syntheticCard({tag: 3});
  assert.deepStrictEqual((await put(player, 0, first)).json, {sha256: hash(first), saved: NOW});
  const down = await player.go('/api/cards/0');
  assert.deepStrictEqual([down.headers.get('content-type'), down.headers.get('cache-control')], ['application/octet-stream', 'no-store']);
  assert.ok(down.bytes.equals(first));
  time += 1000;
  assert.deepStrictEqual((await put(player, 0, first)).json.saved, NOW); // the same content again, whatever the base
  assert.strictEqual((await put(player, 0, third, second)).status, 409); // another one is there
  assert.strictEqual((await put(player, 0, third)).status, 409); // "none" when there is one
  assert.strictEqual((await put(player, 1, second, first)).status, 409); // a base when there is none
  assert.strictEqual((await put(player, 0, second, first)).status, 200);
  assert.deepStrictEqual(await cardsOf(player), [[0, hash(second)]]);
  let last = second;
  for (let tag = 10; tag < 20; tag++) {
    const next = syntheticCard({tag});
    assert.strictEqual((await put(player, 0, next, last)).status, 200);
    last = next;
  }
  assert.strictEqual(count(service.db, 'cards'), PREVIOUS_COPIES + 1);
  assert.strictEqual((await put(player, 1, first)).status, 200);
  assert.strictEqual(count(service.db, 'cards'), PREVIOUS_COPIES + 2);
  assert.ok((await player.go('/api/cards/0')).bytes.equals(last));
  assert.ok((await player.go('/api/cards/1')).bytes.equals(first));
});

test('each account sees and changes only its own cards, and nothing without a session or from another site', async t => {
  const service = await accounts(t), ana = browser(service), beto = browser(service);
  await ana.enter('ana');
  await beto.enter('beto');
  const hers = syntheticCard({tag: 1}), his = syntheticCard({tag: 2});
  await put(ana, 0, hers);
  assert.deepStrictEqual(await cardsOf(beto), []);
  assert.strictEqual((await beto.go('/api/cards/0')).status, 404);
  assert.strictEqual((await put(beto, 0, his, hers)).status, 409);
  assert.strictEqual((await put(beto, 0, his)).status, 200);
  assert.ok((await ana.go('/api/cards/0')).bytes.equals(hers));
  assert.notStrictEqual((await ana.go('/api/cards')).json.account, (await beto.go('/api/cards')).json.account);
  const nobody = browser(service);
  for (const path of ['/api/cards', '/api/cards/0']) assert.strictEqual((await nobody.go(path)).status, 401);
  assert.strictEqual((await put(nobody, 0, his)).status, 401);
  assert.strictEqual((await put(ana, 0, his, hers, {Origin: 'http://evil.test'})).status, 403);
  for (const path of ['/api/cards/2', '/api/cards/0/0']) assert.strictEqual((await ana.go(path)).status, 404);
  assert.strictEqual((await ana.go('/api/cards/0', {method: 'DELETE', headers: {Origin: service.origin}})).status, 405);
  // Deleting the account takes its cards.
  deleteAccount(service.db, service.backups, (await ana.go('/api/cards')).json.account);
  assert.strictEqual(count(service.db, 'cards'), 1);
});

test('a damaged card is refused and the stored one stays', async t => {
  const service = await accounts(t), player = browser(service), good = syntheticCard({tag: 1, prosperity: 30});
  await player.enter('ana');
  assert.strictEqual((await put(player, 0, good)).status, 200);
  const broken = change => { const card = Buffer.from(good); change(card); return card; };
  const chain = (...entries) => broken(card => entries.forEach(([index, ...fields]) => frame(card, index, entry(...fields))));
  const bad = {
    short: good.subarray(0, 131071), long: Buffer.concat([good, Buffer.alloc(1)]),
    magic: broken(card => frame(card, 0, Buffer.from('XX'))), 'header sum': broken(card => { card[127] ^= 1; }),
    'directory sum': broken(card => { card[15 * 128 + 127] ^= 1; }), 'unknown state': chain([2, 0x60]),
    size: chain([1, 0x51, 0xffff, 100]), 'no end': chain([1, 0x51, 1, 8192]), 'ends early': chain([1, 0x51, 0xffff, 16384]),
    'outside': chain([1, 0x51, 15, 16384]), 'free block': chain([1, 0x51, 1, 16384]),
    loop: chain([1, 0x51, 1, 24576], [2, 0x52, 1]), shared: chain([1, 0x51, 2, 16384], [2, 0x51, 2, 16384], [3, 0x53]),
  };
  for (const [what, card] of Object.entries(bad)) assert.strictEqual((await put(player, 0, card, good)).status, 400, what);
  const other = syntheticCard({tag: 2});
  for (const headers of [{'X-Card-Sha256': hash(good)}, {'X-Card-Base': ''}, {'X-Card-Base': 'latest'}])
    assert.strictEqual((await put(player, 0, other, good, headers)).status, 400);
  assert.deepStrictEqual(await cardsOf(player), [[0, hash(good)]]);
  assert.strictEqual(validCard(chain([1, 0x51, 1, 24576], [2, 0x52, 2], [3, 0x53])), true);
  assert.strictEqual(validCard(chain([1, 0xa1, 1, 16384], [2, 0xa3])), true); // a deleted file
});

test('a previous copy is stored without changing the card, once; 5 stay, and the one to restore', async t => {
  const service = await accounts(t), player = browser(service), beto = browser(service);
  await player.enter('ana');
  await beto.enter('beto');
  const card = tag => syntheticCard({tag});
  const store = (who, bytes, headers = {}) => who.go('/api/cards/0/versions', {method: 'POST', body: bytes,
    headers: {Origin: 'http://dw1.test', 'X-Card-Sha256': hash(bytes), ...headers}});
  const versions = async () => (await player.go('/api/cards/0/versions')).json.versions;
  const hashes = async () => (await versions()).map(version => version.sha256);
  assert.strictEqual((await store(player, card(1))).status, 409); // it would be the card of an empty slot
  await put(player, 0, card(0));
  assert.strictEqual((await store(player, card(0))).status, 200); // the current one is already there
  assert.deepStrictEqual(await versions(), []);
  for (const tag of [1, 2, 3, 4, 5, 2]) assert.strictEqual((await store(player, card(tag))).status, 200);
  assert.deepStrictEqual(await cardsOf(player), [[0, hash(card(0))]]);
  assert.deepStrictEqual(await hashes(), [2, 5, 4, 3, 1].map(tag => hash(card(tag))));
  const oldest = (await versions()).at(-1);
  await store(player, card(6)); // the sixth discards the oldest
  assert.deepStrictEqual(await hashes(), [6, 2, 5, 4, 3].map(tag => hash(card(tag))));
  assert.strictEqual((await player.go(`/api/cards/0/versions/${oldest.n}`)).status, 404);
  const keep = (await versions()).at(-1);
  await store(player, card(7), {'X-Card-Keep': String(keep.n)});
  assert.deepStrictEqual(await hashes(), [7, 6, 2, 5, 3].map(tag => hash(card(tag))));
  assert.ok((await player.go(`/api/cards/0/versions/${keep.n}`)).bytes.equals(card(3)));
  assert.ok((await player.go('/api/cards/0')).bytes.equals(card(0)));
  await put(player, 0, card(8), card(0)); // the card that was current is the newest copy
  assert.deepStrictEqual(await hashes(), [0, 7, 6, 2, 5].map(tag => hash(card(tag))));
  // Each account its own; whole cards, from the page, signed in.
  const mine = (await versions())[0].n;
  assert.strictEqual((await beto.go(`/api/cards/0/versions/${mine}`)).status, 404);
  assert.strictEqual((await player.go(`/api/cards/1/versions/${mine}`)).status, 404);
  assert.deepStrictEqual((await beto.go('/api/cards/0/versions')).json, {versions: []});
  const nobody = browser(service);
  for (const path of ['/api/cards/0/versions', `/api/cards/0/versions/${mine}`]) assert.strictEqual((await nobody.go(path)).status, 401);
  assert.strictEqual((await store(nobody, card(9))).status, 401);
  assert.strictEqual((await store(player, card(9), {Origin: 'http://evil.test'})).status, 403);
  assert.strictEqual((await store(player, card(9).subarray(1))).status, 400);
  assert.strictEqual((await store(player, card(9), {'X-Card-Sha256': hash(card(1))})).status, 400);
  for (const path of ['/api/cards/2/versions', '/api/cards/0/versions/x', '/api/cards/0/versions/:n']) assert.strictEqual((await player.go(path)).status, 404);
  assert.deepStrictEqual(await hashes(), [0, 7, 6, 2, 5].map(tag => hash(card(tag))));
});

test('going back and forth between two contents keeps the other previous copies', async t => {
  const service = await accounts(t), player = browser(service), card = tag => syntheticCard({tag});
  await player.enter('ana');
  let last;
  for (const tag of [1, 2, 3, 4, 5, 6, 5, 6, 5, 6]) {
    assert.strictEqual((await put(player, 0, card(tag), last)).status, 200);
    last = card(tag);
  }
  assert.deepStrictEqual((await player.go('/api/cards/0/versions')).json.versions.map(version => version.sha256),
    [5, 4, 3, 2, 1].map(tag => hash(card(tag))));
});

test('the blank card of the port is accepted', () => {
  const card = Buffer.alloc(131072); // card_image_new (port/psyq/card_image.c)
  card.write('MC');
  card[127] = 'M'.charCodeAt(0) ^ 'C'.charCodeAt(0);
  for (let i = 1; i < 16; i++) {
    const sector = card.subarray(i * 128, (i + 1) * 128);
    sector[0] = sector[127] = 0xa0;
    sector[8] = sector[9] = 0xff;
  }
  for (let i = 16; i < 36; i++) {
    const sector = card.subarray(i * 128, (i + 1) * 128);
    sector.fill(0xff, 0, 4);
    sector[8] = sector[9] = 0xff;
  }
  assert.strictEqual(hash(card), '78b6d4ac9ab4d23caf7e5f04f83539bf5d994cccfb0a709d14ac53d05c8e21ef'); // docs/port/memcard.md
  assert.strictEqual(validCard(card), true);
  assert.strictEqual(prosperity(card), null);
});

test('prosperity comes from a Digimon World save with a right checksum', () => {
  assert.strictEqual(validCard(syntheticCard({prosperity: 90})), true);
  assert.strictEqual(prosperity(syntheticCard()), null);
  assert.strictEqual(prosperity(syntheticCard({prosperity: 90})), 90);
  assert.strictEqual(prosperity(syntheticCard({prosperity: 90, name: 'BASLUS-00000OTHER'})), null);
  const damaged = syntheticCard({prosperity: 90});
  damaged[8192 + 0x200 + 0x10] ^= 1;
  assert.strictEqual(prosperity(damaged), 90); // the second copy, as the Game
  damaged[8192 + 0x200 + 0xf00 + 0x10] ^= 1;
  assert.strictEqual(prosperity(damaged), null);
});

test('stats: totals of the current cards', async t => {
  const {data, backups} = folders(t), db = open(data, backups);
  t.after(() => db.close());
  const cards = [[{prosperity: 0}, 0], [{prosperity: 19}, 40], [{prosperity: 20}, 0], [{prosperity: 50}, 0], [{prosperity: 80}, 0], [{}, 0]];
  for (const [i, [options, age]] of cards.entries()) {
    add(db, 'p' + i);
    writeCard(db, 'p' + i, 0, {sha256: 'x', base: 'none', data: syntheticCard(options)}, {now: NOW - age * DAY});
  }
  writeCard(db, 'p0', 0, {sha256: 'y', base: 'x', data: syntheticCard({prosperity: 99})}, {now: NOW}); // only the current one counts
  assert.deepStrictEqual(stats(db, {now: NOW}), {accounts: 6, cards: 6, changed_30d: 5, with_game: 5,
    prosperity: {'0-19': 1, '20-49': 1, '50-79': 1, '80+': 2}});
});

test('60 writes a minute per account, with Retry-After', async t => {
  let time = Math.ceil(Date.now() / 60000) * 60000;
  const service = await accounts(t, {now: () => time}), player = browser(service), card = syntheticCard();
  await player.enter('ana');
  for (let i = 0; i < LIMITS.writes; i++) assert.strictEqual((await put(player, 0, card)).status, 200);
  time += 15000;
  const refused = await put(player, 0, card);
  assert.deepStrictEqual([refused.status, refused.headers.get('retry-after')], [429, '45']);
  time += 45000;
  assert.strictEqual((await put(player, 0, card)).status, 200);
});

const erase = (player, confirm, headers = {Origin: 'http://dw1.test'}) =>
  player.go('/api/me', {method: 'DELETE', body: JSON.stringify({confirm}), headers});

test('the export holds everything kept of the account, and of no other', async t => {
  let time = NOW;
  const service = await accounts(t, {now: () => time}), player = browser(service), beto = browser(service);
  await player.enter('ana');
  await beto.enter('beto');
  await put(beto, 0, syntheticCard({tag: 9}));
  const export_ = async () => (await player.go('/api/export')).json;
  let data = await export_();
  assert.deepStrictEqual([data.provider, data.subject, data.nickname, data.created, data.cards],
    ['fake', 'ana', null, new Date(NOW).toISOString(), []]);
  assert.deepStrictEqual(data.sessions, [{used: new Date(NOW).toISOString(), expires: new Date(NOW + 90 * DAY).toISOString()}]);
  const first = syntheticCard({tag: 1}), second = syntheticCard({tag: 2});
  await put(player, 0, first);
  time += 1000;
  await put(player, 0, second, first);
  await put(player, 1, first);
  data = await export_();
  assert.deepStrictEqual(data.cards.map(({slot, sha256, current}) => [slot, sha256, current]),
    [[0, hash(second), true], [0, hash(first), false], [1, hash(first), true]]);
  assert.ok((await player.go(`/api/cards/0/versions/${data.cards[1].n}`)).bytes.equals(first));
  assert.strictEqual((await browser(service).go('/api/export')).status, 401);
});

test('deleting the account asks for the confirmation and leaves nothing of it in the data folder', async t => {
  const service = await accounts(t), one = browser(service), two = browser(service), beto = browser(service);
  await one.enter('ana-unmistakable');
  await two.enter('ana-unmistakable');
  await beto.enter('beto');
  // Bytes nobody else has, all over the card.
  const marked = tag => { const card = syntheticCard({tag}); card.fill(`secret-of-ana-${tag} `, 16 * 8192 - 60000, 16 * 8192 - 1); return card; };
  const first = marked(1), second = marked(2), his = syntheticCard({tag: 3});
  assert.strictEqual((await put(one, 0, first)).status, 200);
  assert.strictEqual((await put(one, 0, second, first)).status, 200);
  assert.strictEqual((await put(beto, 0, his)).status, 200);
  const held = () => readdirSync(service.data).filter(name => {
    const bytes = readFileSync(join(service.data, name));
    return bytes.includes('ana-unmistakable') || bytes.includes('secret-of-ana');
  });
  assert.notDeepStrictEqual(held(), []);
  const id = (await one.go('/api/cards')).json.account;
  for (const wrong of ['', 'borrar', 'Ana', undefined, 7]) assert.strictEqual((await erase(one, wrong)).status, 400);
  assert.strictEqual((await one.go('/api/me', {method: 'DELETE', headers: {Origin: service.origin}})).status, 400);
  assert.strictEqual((await erase(one, 'BORRAR', {Origin: 'http://evil.test'})).status, 403);
  assert.strictEqual((await erase(browser(service), 'BORRAR')).status, 401);
  await one.rename('Ana');
  assert.strictEqual((await erase(one, 'BORRAR')).status, 400); // with a nickname, that is what is written
  assert.strictEqual(count(service.db, 'accounts'), 2);
  const deleted = await erase(one, ' Ana ');
  assert.deepStrictEqual([deleted.status, deleted.text, one.jar.size], [204, '', 0]);
  assert.deepStrictEqual(held(), []);
  assert.match(readFileSync(join(service.backups, 'deleted.txt'), 'utf8'), new RegExp(`^${id} `, 'm'));
  assert.deepStrictEqual([count(service.db, 'accounts'), count(service.db, 'sessions'), count(service.db, 'cards')], [1, 1, 1]);
  assert.strictEqual((await two.go('/api/cards')).status, 401); // the other device
  assert.ok((await beto.go('/api/cards/0')).bytes.equals(his));
  await one.enter('ana-unmistakable');
  assert.deepStrictEqual([await one.me(), await cardsOf(one)], [null, []]);
  assert.notStrictEqual((await one.go('/api/cards')).json.account, id);
});

test('with another process reading, deleting answers at once and the next pass empties the log', async t => {
  const service = await accounts(t), player = browser(service);
  await player.enter('ana');
  const card = syntheticCard();
  card.fill('secret-of-ana ', 16 * 8192 - 60000, 16 * 8192 - 1);
  assert.strictEqual((await put(player, 0, card)).status, 200);
  const reader = openExisting(service.data);
  reader.exec('BEGIN');
  reader.prepare('SELECT count(*) FROM cards').get();
  const started = Date.now();
  assert.strictEqual((await erase(player, 'BORRAR')).status, 204);
  assert.ok(Date.now() - started < 3000, 'it did not wait for the reader'); // the busy timeout is 5 s
  assert.ok(readFileSync(join(service.data, 'dw1.db-wal')).includes('secret-of-ana'));
  assert.match(service.lines.join('\n'), /could not be emptied/);
  assert.strictEqual(emptyLog(service.db), false);
  reader.exec('COMMIT');
  reader.close();
  assert.strictEqual(emptyLog(service.db), true);
  for (const name of readdirSync(service.data)) assert.ok(!readFileSync(join(service.data, name)).includes('secret-of-ana'), name);
});
