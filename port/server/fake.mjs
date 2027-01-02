// A simulated OpenID Connect provider under /api/fake/, for the tests and the testing host: anyone can be anyone.
// The service only accepts it with an http:// origin.
import {generateKeyPairSync, randomBytes, sign} from 'node:crypto';
import {sha256} from './oidc.mjs';

const CLIENT = 'dw1-fake';
const escape = text => text.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

// claims: lets a test alter the ID token.
export function fakeProvider(origin, {claims = value => value} = {}) {
  const issuer = `${origin}/api/fake`, secret = randomBytes(16).toString('base64url');
  const {publicKey, privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
  const codes = new Map();
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const redirect = (url, params) => [303, '', {Location: `${url}?${new URLSearchParams(params)}`}];

  const routes = {
    // The service asks for these itself, by the address it was reached at.
    '/api/fake/.well-known/openid-configuration': {GET: request => {
      const local = `http://127.0.0.1:${request.socket.localPort}/api/fake`;
      return [200, {issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${local}/token`, jwks_uri: `${local}/keys`}];
    }},
    '/api/fake/keys': {GET: () => [200, {keys: [{...publicKey.export({format: 'jwk'}), kid: 'fake', alg: 'RS256', use: 'sig'}]}]},
    '/api/fake/authorize': {GET: request => {
      const ask = new URL(request.url, 'http://x').searchParams;
      const back = ask.get('redirect_uri'), state = ask.get('state'), person = ask.get('person');
      if (back !== `${origin}/api/callback` || ask.get('client_id') !== CLIENT) return [400, {error: 'unknown client'}];
      if (ask.get('cancel')) return redirect(back, {error: 'access_denied', state});
      if (person) {
        for (const [code, grant] of codes) if (grant.expires < Date.now()) codes.delete(code);
        const code = randomBytes(16).toString('base64url');
        codes.set(code, {person, nonce: ask.get('nonce'), challenge: ask.get('code_challenge'), expires: Date.now() + 600000});
        return redirect(back, {code, state});
      }
      const hidden = [...ask].filter(([name]) => name !== 'person' && name !== 'cancel')
        .map(([name, value]) => `<input type="hidden" name="${escape(name)}" value="${escape(value)}">`).join('');
      return [200, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Ingreso simulado</title>
<h1>Ingreso simulado</h1><p>Este servidor es de prueba: elegí quién sos.</p>
<form>${hidden}<label>Persona <input name="person" value="ana" required maxlength="40"></label> <button>Aceptar</button></form>
<p><a href="?${escape(ask.toString())}&amp;cancel=1">Cancelar</a></p>`];
    }},
    '/api/fake/token': {POST: (request, body) => {
      const ask = new URLSearchParams(body.toString()), grant = codes.get(ask.get('code'));
      codes.delete(ask.get('code')); // one use
      if (!grant || grant.expires < Date.now() || grant.challenge !== sha256(ask.get('code_verifier') ?? '') ||
          ask.get('client_id') !== CLIENT || ask.get('client_secret') !== secret) return [400, {error: 'invalid_grant'}];
      const now = Math.floor(Date.now() / 1000);
      const signed = `${encode({alg: 'RS256', kid: 'fake'})}.${encode(claims(
        {iss: issuer, aud: CLIENT, sub: grant.person, nonce: grant.nonce, iat: now, exp: now + 300}))}`;
      return [200, {id_token: `${signed}.${sign('sha256', Buffer.from(signed), privateKey).toString('base64url')}`}];
    }},
  };
  return {routes, config: {issuer, clientId: CLIENT, clientSecret: secret}};
}
