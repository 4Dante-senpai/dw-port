// The accounts service (AD-19): it answers only under /api/, behind the nginx of the page.
import http from 'node:http';
import {pathToFileURL} from 'node:url';
import {backup, open, readable} from './db.mjs';

export const BODY_LIMIT = 256 * 1024;

export const routes = db => ({
  '/api/status': {GET: () => readable(db) ? [200, {ok: true}] : [503, {ok: false}]},
});

// routes: {path: {METHOD: (request, body) => [status, json]}}
export function createServer(table, log = console.log) {
  const server = http.createServer({connectionsCheckingInterval: 1000}, (request, response) => {
    const started = Date.now(), path = request.url.split('?')[0];
    // Method, path without its query, status and time. Never cookies, bodies or addresses.
    response.on('close', () => {
      if (path === '/api/status' && response.statusCode === 200) return; // the healthcheck, every few seconds
      log(`${request.method} ${path.slice(0, 200)} ${response.statusCode} ${Date.now() - started}ms`);
    });
    const reply = (status, json, headers = {}) => {
      response.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers});
      response.end(JSON.stringify(json));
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
    request.on('end', () => {
      const route = Object.hasOwn(table, path) && table[path];
      if (!route) return reply(404, {error: 'not found'});
      const handler = route[request.method === 'HEAD' ? 'GET' : request.method];
      if (!handler) return reply(405, {error: 'method not allowed'}, {Allow: Object.keys(route).join(', ')});
      try {
        reply(...handler(request, Buffer.concat(chunks)));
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
  };
  daily();
  setInterval(daily, 3600000).unref();
  const server = createServer(routes(db));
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
