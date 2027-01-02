// node --test port/server/test.mjs: the I/O matrix of story 18.2.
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
import {BODY_LIMIT, createServer, routes} from './server.mjs';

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
