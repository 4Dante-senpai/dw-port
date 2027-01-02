// The accounts database (AD-19, docs/port/accounts.md). All the SQL of the service lives here.
import {appendFileSync, copyFileSync, existsSync, fsyncSync, openSync, closeSync, readFileSync, readdirSync,
  renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {prosperity} from './card.mjs';

// node:sqlite says it is experimental on Node 24. Only that warning is silenced.
const emitWarning = process.emitWarning;
process.emitWarning = (warning, ...rest) => {
  if (!String(warning).startsWith('SQLite is an experimental')) emitWarning.call(process, warning, ...rest);
};
const {DatabaseSync} = await import('node:sqlite');
process.emitWarning = emitWarning;

// One entry per PRAGMA user_version. Never edit a published one: add the next.
export const MIGRATIONS = [
  `CREATE TABLE accounts (id TEXT PRIMARY KEY, provider TEXT NOT NULL, subject TEXT NOT NULL,
     nickname TEXT, created INTEGER NOT NULL, UNIQUE (provider, subject)) STRICT;
   CREATE TABLE sessions (hash TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
     used INTEGER NOT NULL) STRICT;`,
  // The newest row of an account and slot is its Memory card; the older ones are its previous copies.
  `CREATE TABLE cards (copy INTEGER PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
     slot INTEGER NOT NULL CHECK (slot IN (0, 1)), sha256 TEXT NOT NULL, saved INTEGER NOT NULL, data BLOB NOT NULL) STRICT;
   CREATE INDEX cards_slot ON cards (account, slot);`,
];
export const PREVIOUS_COPIES = 5;
const KEEP_DAYS = 14, LIST_DAYS = 15, DAY = 86400000;
const BACKUP_NAME = /^dw1-(\d{4}-\d\d-\d\d)(-[\w-]+)?\.db(-wal)?$/;
const day = time => new Date(time).toISOString().slice(0, 10);
const version = db => db.prepare('PRAGMA user_version').get().user_version;
const databaseFile = dataDir => join(dataDir, 'dw1.db');

function checkVersion(found, known) {
  if (found > known) throw new Error(`database version ${found} is newer than this service (${known}): ` +
    'run the newer service, or restore a backup made before the update');
}

function sync(path) { // a file or a directory
  const handle = openSync(path, 'r');
  try { fsyncSync(handle); } finally { closeSync(handle); }
}

// VACUUM INTO a temporary file, then rename: a backup with its final name is always complete.
function copyInto(db, target) {
  const temporary = `${target}.${process.pid}.tmp`;
  rmSync(temporary, {force: true});
  try {
    db.prepare('VACUUM INTO ?').run(temporary);
    sync(temporary);
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, {force: true}); // a partial copy must not keep a full disk full
  }
}

function migrate(db, migrations) {
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let next = version(db); next < migrations.length; next++) db.exec(migrations[next]);
    db.exec(`PRAGMA user_version = ${migrations.length}`);
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

// The service's connection: creates or updates the database.
export function open(dataDir, backupDir, {migrations = MIGRATIONS, now = Date.now()} = {}) {
  const file = databaseFile(dataDir);
  let found = 0;
  if (existsSync(file)) { // read-only first: a newer database must not be touched
    const probe = new DatabaseSync(file, {readOnly: true, timeout: 5000});
    try { found = version(probe); } finally { probe.close(); }
  }
  checkVersion(found, migrations.length);
  const db = new DatabaseSync(file, {timeout: 5000});
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON');
    if (found > 0 && found < migrations.length) copyInto(db, join(backupDir, `dw1-${day(now)}-before-v${migrations.length}.db`));
    if (found < migrations.length) migrate(db, migrations);
    db.exec('PRAGMA journal_mode = WAL');
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

// For the command line: an existing database, as it is.
export function openExisting(dataDir) {
  const db = new DatabaseSync(databaseFile(dataDir), {readOnly: true, timeout: 5000});
  try { checkVersion(version(db), MIGRATIONS.length); } catch (error) { db.close(); throw error; }
  return db;
}

export function readable(db) {
  try {
    db.prepare('SELECT 1 FROM accounts LIMIT 1').get();
    return true;
  } catch {
    return false;
  }
}

const accountCount = db => db.prepare('SELECT count(*) AS n FROM accounts').get().n;

// Totals only, computed when asked: nothing of this is stored, and no row is per account.
export function stats(db, {now = Date.now()} = {}) {
  const totals = {accounts: accountCount(db), cards: 0, changed_30d: 0, with_game: 0,
    prosperity: {'0-19': 0, '20-49': 0, '50-79': 0, '80+': 0}};
  for (const {saved, data} of db.prepare('SELECT saved, data FROM cards WHERE copy IN (SELECT max(copy) FROM cards GROUP BY account, slot)').iterate()) {
    totals.cards++;
    if (saved > now - 30 * DAY) totals.changed_30d++;
    const city = prosperity(Buffer.from(data));
    if (city === null) continue;
    totals.with_game++;
    totals.prosperity[city < 20 ? '0-19' : city < 50 ? '20-49' : city < 80 ? '50-79' : '80+']++;
  }
  return totals;
}

const current = (db, account, slot, columns) =>
  db.prepare(`SELECT ${columns} FROM cards WHERE account = ? AND slot = ? ORDER BY copy DESC LIMIT 1`).get(account, slot);

export const listCards = (db, account) => [0, 1].flatMap(slot => {
  const card = current(db, account, slot, 'sha256, saved');
  return card ? [{slot, ...card}] : [];
});
export const readCard = (db, account, slot) => current(db, account, slot, 'data')?.data ?? null;

// Compare and change in one transaction. base: the hash the upload starts from, or "none". Gives when the card was
// saved, or null if the current one is not the base. The same content again changes nothing.
export function writeCard(db, account, slot, {sha256, base, data}, {now = Date.now()} = {}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const card = current(db, account, slot, 'sha256, saved');
    let saved = card?.sha256 === sha256 ? card.saved : null;
    if (saved === null && (card?.sha256 ?? 'none') === base) {
      const {lastInsertRowid} = db.prepare('INSERT INTO cards (account, slot, sha256, saved, data) VALUES (?, ?, ?, ?, ?)')
        .run(account, slot, sha256, now, data);
      // Going back to a content must not use up a second place: its older rows go.
      db.prepare('DELETE FROM cards WHERE account = ? AND slot = ? AND sha256 = ? AND copy <> ?').run(account, slot, sha256, lastInsertRowid);
      db.prepare(`DELETE FROM cards WHERE account = ?1 AND slot = ?2 AND copy NOT IN
        (SELECT copy FROM cards WHERE account = ?1 AND slot = ?2 ORDER BY copy DESC LIMIT ${PREVIOUS_COPIES + 1})`).run(account, slot);
      saved = now;
    }
    db.exec('COMMIT');
    return saved;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

// Story 18.5: the previous copies of a slot, newest first, and one of them.
export const listCopies = (db, account, slot) => db.prepare(
  'SELECT copy AS n, sha256, saved FROM cards WHERE account = ? AND slot = ? ORDER BY copy DESC LIMIT -1 OFFSET 1').all(account, slot);
export const readCopy = (db, account, slot, copy) =>
  db.prepare('SELECT data FROM cards WHERE account = ? AND slot = ? AND copy = ?').get(account, slot, copy)?.data ?? null;

// Stores a card as the newest previous copy. The current one is the newest row, so it is moved on top in the same
// transaction. The same content is not stored twice. keep: a copy that is not the one to discard. False without a card.
export function keepCard(db, account, slot, {sha256, data}, {keep = 0, now = Date.now()} = {}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const card = current(db, account, slot, 'copy, sha256');
    if (card && card.sha256 !== sha256) {
      db.prepare('DELETE FROM cards WHERE account = ? AND slot = ? AND sha256 = ?').run(account, slot, sha256);
      db.prepare('INSERT INTO cards (account, slot, sha256, saved, data) VALUES (?, ?, ?, ?, ?)').run(account, slot, sha256, now, data);
      db.prepare('UPDATE cards SET copy = (SELECT max(copy) + 1 FROM cards) WHERE copy = ?').run(card.copy);
      db.prepare(`DELETE FROM cards WHERE account = ?1 AND slot = ?2 AND copy NOT IN (SELECT copy FROM cards
        WHERE account = ?1 AND slot = ?2 ORDER BY copy = ?3 DESC, copy DESC LIMIT ${PREVIOUS_COPIES + 1})`).run(account, slot, keep);
    }
    db.exec('COMMIT');
    return !!card;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export const SESSION_DAYS = 90;

// The account of (provider, subject), created if there is room for one more: null if there is not.
export function signIn(db, provider, subject, {limit, now = Date.now()}) {
  const found = db.prepare('SELECT id FROM accounts WHERE provider = ? AND subject = ?').get(provider, subject);
  if (found) return found.id;
  if (accountCount(db) >= limit) return null;
  const id = randomUUID();
  db.prepare('INSERT INTO accounts VALUES (?, ?, ?, NULL, ?)').run(id, provider, subject, now);
  return id;
}

// hash: of the value in the cookie, which is never stored.
export function openSession(db, hash, account, {now = Date.now()} = {}) {
  db.prepare('DELETE FROM sessions WHERE used <= ?').run(now - SESSION_DAYS * DAY);
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash, account, now);
}

// The account of a session used in the last 90 days; using it starts them again.
export function useSession(db, hash, {now = Date.now()} = {}) {
  const used = db.prepare('UPDATE sessions SET used = ? WHERE hash = ? AND used > ? RETURNING account')
    .get(now, hash, now - SESSION_DAYS * DAY);
  return used ? db.prepare('SELECT id, nickname FROM accounts WHERE id = ?').get(used.account) : null;
}

export const closeSession = (db, hash) => { db.prepare('DELETE FROM sessions WHERE hash = ?').run(hash); };
export const setNickname = (db, id, nickname) => { db.prepare('UPDATE accounts SET nickname = ? WHERE id = ?').run(nickname, id); };

// Dated backups of the current data (not the replaced databases), oldest first.
function backups(backupDir) {
  return readdirSync(backupDir).map(name => BACKUP_NAME.exec(name))
    .filter(found => found && !found[3] && !found[2]?.startsWith('-replaced-'))
    .sort((a, b) => a[0] < b[0] ? -1 : 1);
}

export const newestBackup = backupDir => backups(backupDir).at(-1)?.[1] ?? null;

// Writes today's (UTC) backup if it is missing, or again with force. With expire, also drops the old files,
// even when the copy fails. Only the service expires: it is the one that appends to the deletion list.
export function backup(db, backupDir, {now = Date.now(), force = false, expire = true} = {}) {
  const target = join(backupDir, `dw1-${day(now)}.db`);
  try {
    if (!force && existsSync(target)) return null;
    copyInto(db, target);
    return target;
  } finally {
    if (expire) prune(backupDir, now);
  }
}

function prune(backupDir, now) {
  const oldest = day(now - (KEEP_DAYS - 1) * DAY), newest = backups(backupDir).at(-1);
  for (const name of readdirSync(backupDir)) {
    const path = join(backupDir, name), dated = BACKUP_NAME.exec(name);
    // A temporary file that old was left by a process that died. The newest backup stays, however old.
    if (dated ? dated[1] < oldest && name !== newest?.[0] : name.endsWith('.tmp') && now - statSync(path).mtimeMs > 3600000)
      rmSync(path, {force: true});
  }
  // The list goes back at least as far as the oldest backup that can still be restored.
  let since = day(now - LIST_DAYS * DAY);
  if (newest && newest[1] < since) since = newest[1];
  const lines = deletedList(backupDir), kept = lines.filter(([, date]) => date >= since);
  if (kept.length < lines.length) {
    const list = join(backupDir, 'deleted.txt');
    writeFileSync(list + '.new', kept.map(line => line.join(' ') + '\n').join(''), {flush: true});
    renameSync(list + '.new', list);
  }
}

function deletedList(backupDir) {
  const list = join(backupDir, 'deleted.txt');
  return existsSync(list) ? readFileSync(list, 'utf8').split('\n').filter(Boolean).map(line => line.split(' ')) : [];
}

// Story 18.6: everything kept of an account. The cards themselves are downloaded one by one.
export function exportAccount(db, id) {
  const iso = time => new Date(time).toISOString(), slots = new Set();
  const account = db.prepare('SELECT id, provider, subject, nickname, created FROM accounts WHERE id = ?').get(id);
  const sessions = db.prepare('SELECT used FROM sessions WHERE account = ? ORDER BY used DESC').all(id)
    .map(({used}) => ({used: iso(used), expires: iso(used + SESSION_DAYS * DAY)}));
  // The first row of a slot is its current card, the others its previous copies.
  const cards = db.prepare('SELECT slot, copy AS n, sha256, saved FROM cards WHERE account = ? ORDER BY slot, copy DESC').all(id)
    .map(card => {
      const current = !slots.has(card.slot);
      slots.add(card.slot);
      return {...card, saved: iso(card.saved), current};
    });
  return {account: account.id, provider: account.provider, subject: account.subject, nickname: account.nickname,
    created: iso(account.created), sessions, cards};
}

// secure_delete zeroes the database, but the log keeps the old pages until it is emptied. Never waits for a reader,
// which would hold the whole service, and never throws: false if the log could not be emptied.
export function emptyLog(db) {
  try {
    db.exec('PRAGMA busy_timeout = 0');
    return !db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy;
  } catch {
    return false;
  } finally {
    db.exec('PRAGMA busy_timeout = 5000');
  }
}

// The list is written first, so that a restore cannot bring the account back.
export function deleteAccount(db, backupDir, id, {now = Date.now()} = {}) {
  // The leading newline keeps an id off a line that an interrupted append left unfinished.
  appendFileSync(join(backupDir, 'deleted.txt'), `\n${id} ${day(now)}\n`, {flush: true});
  db.prepare('DELETE FROM accounts WHERE id = ?').run(id); // one statement: sessions and cards go with it, or nothing
  return emptyLog(db); // false: the account is gone, but its bytes are still in the log
}

// Throws while another process has the database open. A damaged one does not stop a restore.
function requireStopped(file) {
  let db;
  try {
    db = new DatabaseSync(file, {timeout: 0});
    db.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT');
  } catch (error) {
    if ([5, 6].includes(error.errcode & 0xff)) throw new Error('the database is in use: stop the service first');
  } finally {
    db?.close();
  }
}

// Replaces the database with a backup. Everything is prepared on a copy: on any failure the current one stays.
export function restore(source, dataDir, backupDir, {now = Date.now()} = {}) {
  const file = databaseFile(dataDir), staged = join(dataDir, 'restore.tmp');
  const drop = path => ['', '-wal', '-shm', '-journal'].forEach(suffix => rmSync(path + suffix, {force: true}));
  if (existsSync(file)) requireStopped(file);
  drop(staged);
  try {
    copyFileSync(source, staged);
    if (existsSync(source + '-wal')) copyFileSync(source + '-wal', staged + '-wal'); // a replaced database kept aside
    const db = new DatabaseSync(staged);
    try {
      const check = db.prepare('PRAGMA integrity_check').all().map(row => row.integrity_check);
      if (check.join() !== 'ok') throw new Error('the backup is damaged');
      const found = version(db);
      if (found < 1) throw new Error('not a backup of this service');
      checkVersion(found, MIGRATIONS.length);
      db.exec('PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; BEGIN');
      const remove = db.prepare('DELETE FROM accounts WHERE id = ?');
      for (const [id] of deletedList(backupDir)) remove.run(id);
      db.exec('DELETE FROM sessions; COMMIT');
    } finally {
      db.close();
    }
    let kept = null;
    if (existsSync(file)) {
      const stamp = new Date(now).toISOString();
      kept = join(backupDir, `dw1-${day(now)}-replaced-${stamp.slice(11, 23).replace(/\D/g, '')}.db`);
      // The log first: a database with its final name has everything beside it.
      for (const suffix of ['-wal', '']) {
        if (!existsSync(file + suffix)) continue;
        copyFileSync(file + suffix, kept + suffix + '.tmp');
        sync(kept + suffix + '.tmp');
        renameSync(kept + suffix + '.tmp', kept + suffix);
      }
      sync(backupDir);
    }
    // A log of the replaced database must not be applied to the restored one.
    for (const suffix of ['-wal', '-shm', '-journal']) rmSync(file + suffix, {force: true});
    sync(staged);
    renameSync(staged, file);
    sync(dataDir);
    return kept;
  } finally {
    drop(staged);
  }
}
