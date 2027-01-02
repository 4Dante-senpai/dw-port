// The accounts service (AD-19): it answers only under /api/, behind the nginx of the page.
import {createHash, randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import http from 'node:http';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {validCard} from './card.mjs';
import {SESSION_DAYS, backup, closeSession, deleteAccount, emptyLog, exportAccount, keepCard, listCards, listCopies, open,
  openSession, readCard, readCopy, readable, setNickname, signIn, useSession, writeCard} from './db.mjs';
import {fakeProvider} from './fake.mjs';
import {oidc, sha256} from './oidc.mjs';

export const BODY_LIMIT = 256 * 1024;
export const LIMITS = {accounts: 1000, writes: 60, logins: 120}; // writes: per minute and account; logins: per minute, all

// true while a key has been asked for at most max times in the current minute.
function limiter(max, now) {
  const counts = new Map();
  let minute;
  return (key = '') => {
    const current = Math.floor(now() / 60000);
    if (current !== minute) { counts.clear(); minute = current; }
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts.get(key) <= max;
  };
}

const cookies = request => Object.fromEntries((request.headers.cookie ?? '').split(';').map(pair => {
  const [name, ...value] = pair.trim().split('=');
  return [name, value.join('=')];
}));

// Neither a space, a mark alone nor one of the blank letters and symbols.
const VISIBLE = /[[\p{L}\p{N}\p{P}\p{S}]--[\p{Default_Ignorable_Code_Point}\u2800]]/v;
// The joiner of an emoji made of several.
const JOINER = /(?<=\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]*)\u200D(?=\p{Extended_Pictographic})/gu;

// 1 to 20 visible characters, trimmed; null if it is not a nickname.
export function nickname(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return VISIBLE.test(text) && [...text].length <= 20 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(text.replace(JOINER, '')) ? text : null;
}

// What the environment says about accounts: the public origin and, if there is one, the provider.
export function configure({DW1_ORIGIN: address, DW1_PROVIDER: wanted = '', DW1_SECRETS_DIR: secrets = '/secrets'}, log = console.log) {
  let origin;
  if (address) {
    const url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol) || url.href !== url.origin + '/')
      throw Error('DW1_ORIGIN must be an origin, as https://example.org');
    origin = url.origin;
  }
  if (wanted === 'fake') {
    if (!origin?.startsWith('http://')) throw Error('the simulated provider only exists with an http:// DW1_ORIGIN');
    const fake = fakeProvider(origin);
    return {origin, name: 'fake', routes: fake.routes, provider: local => oidc({...fake.config,
      discovery: () => `${local()}/api/fake/.well-known/openid-configuration`})};
  }
  if (wanted && wanted !== 'google') throw Error('unknown DW1_PROVIDER');
  const read = file => {
    try {
      return readFileSync(join(secrets, file), 'utf8').trim();
    } catch (error) {
      if (error.code !== 'ENOENT') log(`cannot read ${file}: ${error.code}`);
      return '';
    }
  };
  const clientId = read('google-client-id'), clientSecret = read('google-client-secret');
  if (!origin || !clientId || !clientSecret) {
    if (origin || clientId || clientSecret) log('no accounts: DW1_ORIGIN, google-client-id and google-client-secret are needed');
    return {origin};
  }
  const issuer = 'https://accounts.google.com';
  return {origin, name: 'google', provider: () => oidc({issuer, clientId, clientSecret,
    discovery: () => `${issuer}/.well-known/openid-configuration`})};
}

let again;
// Empties the log now, or tries again every minute until whoever is reading is gone.
function clearLog(db, log) {
  clearTimeout(again);
  if (!db.isOpen || emptyLog(db)) return;
  log('the log of the database could not be emptied; trying again in a minute');
  again = setTimeout(clearLog, 60000, db, log).unref();
}

// provider: what oidc() gives, or nothing on a server without accounts.
export function routes(db, {origin, name, provider, backups, log = console.log, now = Date.now, limits = LIMITS, timeout = 8000} = {}) {
  // Without HTTPS (testing) the browser refuses the prefix and Secure.
  const secure = !origin?.startsWith('http://'), prefix = secure ? '__Host-' : '';
  const LOGIN = `${prefix}dw1_login`, SESSION = `${prefix}dw1_session`;
  const cookie = (key, value, age) => `${key}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const sessionCookie = token => cookie(SESSION, token, SESSION_DAYS * 86400);
  const random = () => randomBytes(32).toString('base64url');
  const logins = limiter(limits.logins, now), returns = limiter(limits.logins, now), writes = limiter(limits.writes, now);
  const redirectUri = `${origin}/api/callback`;
  const home = (result, ...set) => [303, '', {Location: result ? `/#login=${result}` : '/', 'Set-Cookie': set}];
  const busy = [429, '<!doctype html><meta charset="utf-8"><p>Demasiados ingresos. Probá en un minuto. <a href="/">Volver</a></p>'];

  const session = request => {
    const token = cookies(request)[SESSION];
    const account = token && useSession(db, sha256(token), {now: now()});
    return account ? {...account, token} : null;
  };
  // For the account the page shows (X-Account): another tab may have signed in with another one since. Only GET /api/me, which
  // tells the page whose the session is, ignores it.
  const signed = handler => (request, body) => {
    const account = session(request), shown = request.headers['x-account'];
    if (!account) return [401, {error: 'signed out'}];
    return shown && shown !== account.id ? [412, {error: 'another account'}] : handler(account, request, body);
  };
  // A request that changes data comes from the page itself.
  const foreign = request => !origin || request.headers.origin !== origin;
  // The header of a 429 over the writes of an account: the seconds left of the current minute.
  const retry = () => ({'Retry-After': String(60 - Math.floor(now() / 1000) % 60)});
  // Story 18.4: always the card of the account of the session; the address names only the slot.
  const bytes = data => data ? [200, Buffer.from(data)] : [404, {error: 'not found'}];
  // A card that arrives: from the page, signed in, within the limit, whole and what its hash says.
  const upload = handler => (request, body) => {
    if (foreign(request)) return [403, {error: 'forbidden'}];
    return signed(account => {
      if (!writes(account.id)) return [429, {error: 'too many writes'}, retry()];
      const sha = createHash('sha256').update(body).digest('hex');
      if (request.headers['x-card-sha256'] !== sha || !validCard(body)) return [400, {error: 'not a Memory card'}];
      return handler(account, sha, request, body);
    })(request, body);
  };
  const card = slot => ({
    GET: signed(account => bytes(readCard(db, account.id, slot))),
    PUT: upload((account, sha, request, body) => {
      const base = request.headers['x-card-base'];
      if (!/^(none|[0-9a-f]{64})$/.test(base)) return [400, {error: 'not a Memory card'}];
      const saved = writeCard(db, account.id, slot, {sha256: sha, base, data: body}, {now: now()});
      return saved === null ? [409, {error: 'conflict'}] : [200, {sha256: sha, saved}];
    }),
  });
  // Story 18.5: the previous copies. A POST adds one without changing the card of the slot.
  const copies = slot => ({
    GET: signed(account => [200, {versions: listCopies(db, account.id, slot)}]),
    POST: upload((account, sha, request, body) =>
      keepCard(db, account.id, slot, {sha256: sha, data: body}, {keep: Number(request.headers['x-card-keep']) || 0, now: now()})
        ? [200, {sha256: sha}] : [409, {error: 'conflict'}]),
  });
  const copy = slot => ({
    GET: signed((account, request) => bytes(readCopy(db, account.id, slot, Number(/\d+(?=$|\?)/.exec(request.url)[0])))),
  });

  return {
    // origin: where signing in works. The page says so when it was opened by another address.
    '/api/status': {GET: () => readable(db) ? [200, {ok: true, ...provider && {origin}}] : [503, {ok: false}]},
    '/api/login': {GET: async () => {
      if (!provider) return home('none');
      if (!logins()) return busy;
      const state = random(), nonce = random(), verifier = random();
      let location;
      try {
        location = await provider.authorize({redirectUri, state, nonce, verifier, signal: AbortSignal.timeout(3000)});
      } catch (error) {
        log(`login failed: ${error.message}`);
        return home('failed');
      }
      // The server keeps nothing until the provider comes back.
      return [303, '', {Location: location, 'Set-Cookie': cookie(LOGIN, `${state}.${nonce}.${verifier}`, 600)}];
    }},
    '/api/callback': {GET: async request => {
      if (!provider) return home('none');
      const ask = new URL(request.url, 'http://x').searchParams;
      const [state, nonce, verifier] = (cookies(request)[LOGIN] ?? '').split('.'), done = cookie(LOGIN, '', 0);
      const failed = reason => {
        log(`login failed: ${reason}`);
        return home('failed', done);
      };
      // The same return again finds the session of the first one and no login under way.
      if (!verifier) return session(request) ? home('') : failed('no login cookie');
      if (ask.get('state') !== state) return failed('wrong state');
      if (ask.get('error') === 'access_denied') return home('cancelled', done);
      if (!ask.get('code')) return failed('no code');
      // Only returns that reach the provider count: anyone can send the others.
      if (!returns()) return busy;
      let subject;
      try {
        subject = await provider.exchange({code: ask.get('code'), redirectUri, verifier, nonce, signal: AbortSignal.timeout(timeout)});
      } catch (error) {
        return failed(error.message);
      }
      try {
        const account = signIn(db, name, subject, {limit: limits.accounts, now: now()});
        if (!account) return home('full', done);
        const old = cookies(request)[SESSION], token = random();
        if (old) closeSession(db, sha256(old));
        openSession(db, sha256(token), account, {now: now()});
        return home('', done, sessionCookie(token));
      } catch (error) { // a full disk, for one
        return failed(error.message);
      }
    }},
    '/api/me': {
      GET: request => {
        const account = session(request);
        // The cookie lasts as long as the session: 90 days from the last use.
        return account ? [200, {nickname: account.nickname, account: account.id}, {'Set-Cookie': sessionCookie(account.token)}] : [401, {error: 'signed out'}];
      },
      PUT: (request, body) => {
        if (foreign(request)) return [403, {error: 'forbidden'}];
        return signed(account => {
          if (!writes(account.id)) return [429, {error: 'Demasiados cambios. Probá en un minuto.'}, retry()];
          let value;
          try { value = nickname(JSON.parse(body.toString()).nickname); } catch { value = null; }
          if (!value) return [400, {error: 'Usá de 1 a 20 caracteres visibles.'}];
          setNickname(db, account.id, value);
          return [200, {nickname: value, account: account.id}];
        })(request, body);
      },
      // Story 18.6. The player writes the nickname, or BORRAR without one. Every session of the account goes with it.
      DELETE: (request, body) => {
        if (foreign(request)) return [403, {error: 'forbidden'}];
        return signed(account => {
          let value;
          try { value = JSON.parse(body.toString()).confirm.trim(); } catch { value = null; }
          if (value?.normalize() !== (account.nickname ?? 'BORRAR').normalize()) return [400, {error: 'wrong confirmation'}];
          if (!deleteAccount(db, backups, account.id, {now: now()})) clearLog(db, log);
          return [204, '', {'Set-Cookie': cookie(SESSION, '', 0)}];
        })(request, body);
      },
    },
    '/api/export': {GET: signed(account => [200, exportAccount(db, account.id)])},
    // The account tells the page whether what it remembers of its cards is about this one.
    '/api/cards': {GET: signed(account => [200, {account: account.id, cards: listCards(db, account.id)}])},
    '/api/cards/0': card(0),
    '/api/cards/1': card(1),
    '/api/cards/0/versions': copies(0),
    '/api/cards/1/versions': copies(1),
    '/api/cards/0/versions/:n': copy(0),
    '/api/cards/1/versions/:n': copy(1),
    '/api/logout': {POST: request => {
      if (foreign(request)) return [403, {error: 'forbidden'}];
      const token = cookies(request)[SESSION];
      if (token) closeSession(db, sha256(token));
      return [200, {}, {'Set-Cookie': cookie(SESSION, '', 0)}];
    }},
  };
}

// routes: {path: {METHOD: (request, body) => [status, json, HTML text or bytes, headers]}}
export function createServer(table, log = console.log) {
  const server = http.createServer({connectionsCheckingInterval: 1000}, (request, response) => {
    const started = Date.now(), path = request.url.split('?')[0];
    // Method, path without its query, status and time. Never cookies, bodies or addresses.
    response.on('close', () => {
      if (path === '/api/status' && response.statusCode === 200) return; // the healthcheck, every few seconds
      log(`${request.method} ${path.slice(0, 200)} ${response.statusCode} ${Date.now() - started}ms`);
    });
    const reply = (status, body, headers = {}) => {
      const text = typeof body === 'string', bytes = Buffer.isBuffer(body);
      response.writeHead(status, {'Content-Type': text ? 'text/html; charset=utf-8' : bytes ? 'application/octet-stream' : 'application/json',
        'Cache-Control': 'no-store', ...headers});
      response.end(text || bytes ? body : JSON.stringify(body));
    };
    const tooLarge = () => {
      response.on('finish', () => request.destroy());
      reply(413, {error: 'too large'}, {Connection: 'close'});
    };
    if (Number(request.headers['content-length']) > BODY_LIMIT) return tooLarge();
    const chunks = [];
    let size = 0;
    request.on('data', chunk => {
      if ((size += chunk.length) <= BODY_LIMIT) return chunks.push(chunk);
      request.removeAllListeners('data').removeAllListeners('end').pause();
      tooLarge();
    });
    request.on('end', async () => {
      const name = Object.hasOwn(table, path) ? path : path.replace(/\/\d{1,15}$/, '/:n');
      const route = !path.includes('/:') && Object.hasOwn(table, name) && table[name]; // ":n" is not an address
      if (!route) return reply(404, {error: 'not found'});
      const handler = route[request.method === 'HEAD' ? 'GET' : request.method];
      if (!handler) return reply(405, {error: 'method not allowed'}, {Allow: Object.keys(route).join(', ')});
      try {
        reply(...await handler(request, Buffer.concat(chunks)));
      } catch (error) {
        log(`error: ${error.message}`);
        reply(500, {error: 'internal error'});
      }
    });
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 5000;
  server.keepAliveTimeout = 5000;
  return server;
}

function main() {
  const {DW1_DATA_DIR: data = '/data', DW1_BACKUP_DIR: backups = '/backup', DW1_API_PORT: port = '8080'} = process.env;
  let accounts;
  try {
    accounts = configure(process.env);
  } catch (error) {
    console.error(`wrong configuration: ${error.message}`);
    process.exit(1);
  }
  let db;
  try {
    db = open(data, backups);
  } catch (error) {
    console.error(`cannot open the database: ${error.message}`);
    process.exit(1);
  }
  const daily = () => {
    try {
      if (backup(db, backups)) console.log('backup written');
    } catch (error) {
      console.error(`backup failed: ${error.message}`);
    }
    clearLog(db, console.log); // also of a deletion cut short by a stop
  };
  daily();
  setInterval(daily, 3600000).unref();
  const provider = accounts.provider?.(() => `http://127.0.0.1:${server.address().port}`);
  const server = createServer({...routes(db, {...accounts, provider, backups}), ...accounts.routes});
  server.listen(Number(port), () => console.log(`listening on ${server.address().port}`));
  const stop = () => {
    server.close(() => { db.close(); process.exit(0); });
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), 5000).unref();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
