// OpenID Connect, authorization code with PKCE (AD-19): discovery, keys, exchange and verification of the ID token.
import {createHash, createPublicKey, verify} from 'node:crypto';

export const sha256 = text => createHash('sha256').update(text).digest('base64url');
const GOOGLE = 'https://accounts.google.com';

// The messages never carry what the provider sent: they end up in the log.
async function json(url, options) {
  const response = await fetch(url, {redirect: 'error', ...options});
  if (!response.ok) {
    await response.body?.cancel();
    throw Error(`the provider answered ${response.status}`);
  }
  try { return await response.json(); } catch { throw Error('the provider did not answer JSON in time'); }
}

// discovery: a function, the address of the discovery document.
export function oidc({issuer, discovery, clientId, clientSecret, now = Date.now}) {
  let document, keys = new Map(), keysAt = -Infinity, loading; // kept in memory
  async function discover(signal) {
    if (document) return document;
    const found = await json(discovery(), {signal});
    if (found.issuer !== issuer) throw Error('wrong issuer in the discovery document');
    if (!['authorization_endpoint', 'token_endpoint', 'jwks_uri'].every(name => typeof found[name] === 'string'))
      throw Error('the discovery document lacks an endpoint');
    return document = found;
  }
  async function load(signal) {
    const {keys: list} = await json((await discover(signal)).jwks_uri, {signal});
    keys = new Map(list.filter(jwk => jwk.kty === 'RSA').map(jwk => [jwk.kid, createPublicKey({key: jwk, format: 'jwk'})]));
  }
  // An unknown key asks for them again, once a minute at most, also after a failure. Logins meanwhile wait for the same answer.
  async function key(id, signal) {
    if (!keys.has(id)) {
      if (now() - keysAt >= 60000) {
        keysAt = now();
        loading = load(signal);
      }
      await loading;
    }
    if (!keys.has(id)) throw Error('unknown signing key');
    return keys.get(id);
  }
  async function subject(token, nonce, signal) {
    const parts = String(token).split('.');
    const decode = part => {
      try { return Object(JSON.parse(Buffer.from(part, 'base64url'))); } catch { throw Error('unreadable ID token'); }
    };
    if (parts.length !== 3) throw Error('unreadable ID token');
    const header = decode(parts[0]), claims = decode(parts[1]);
    if (header.alg !== 'RS256') throw Error('unexpected signature algorithm');
    if (!verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), await key(header.kid, signal), Buffer.from(parts[2], 'base64url')))
      throw Error('wrong signature');
    // Google documents both spellings of its issuer.
    if (claims.iss !== issuer && !(issuer === GOOGLE && claims.iss === 'accounts.google.com')) throw Error('wrong iss');
    const audience = [claims.aud].flat();
    if (!audience.includes(clientId) || (claims.azp ?? (audience.length > 1 ? undefined : clientId)) !== clientId) throw Error('wrong aud');
    if (!(claims.exp * 1000 > now())) throw Error('wrong exp');
    if (claims.nonce !== nonce) throw Error('wrong nonce');
    if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) throw Error('wrong sub');
    return claims.sub;
  }
  return {
    // Where the browser goes to sign in.
    async authorize({redirectUri, state, nonce, verifier, signal}) {
      const url = new URL((await discover(signal)).authorization_endpoint);
      for (const [name, value] of Object.entries({response_type: 'code', scope: 'openid', client_id: clientId, redirect_uri: redirectUri,
        state, nonce, code_challenge: sha256(verifier), code_challenge_method: 'S256'})) url.searchParams.set(name, value);
      return url.href;
    },
    // The code for the subject of a verified ID token.
    async exchange({code, redirectUri, verifier, nonce, signal}) {
      const {token_endpoint: endpoint} = await discover(signal);
      const {id_token: token} = await json(endpoint, {method: 'POST', signal, body: new URLSearchParams({grant_type: 'authorization_code',
        code, redirect_uri: redirectUri, code_verifier: verifier, client_id: clientId, client_secret: clientSecret})});
      return subject(token, nonce, signal);
    },
  };
}
