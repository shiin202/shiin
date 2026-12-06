const discordApi = 'https://discord.com/api/v10';
const origins = new Set(['null', 'https://appassets.androidplatform.net']);
const snowflake = /^\d{16,22}$/;
const flowPattern = /^[a-f0-9]{64}$/;
const secretPattern = /^[a-f0-9]{64}$/;
const linkPattern = /^[a-f0-9]{16}$/;
const signInWindow = 5 * 60 * 1000;
const watchWindow = 4 * 60 * 60 * 1000;

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const randomSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');

async function digest(secret) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
}

async function hashSecret(secret) {
  const bytes = await digest(secret);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

async function codeChallenge(verifier) {
  return btoa(String.fromCharCode(...await digest(verifier))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function sameSecret(a, b) {
  if (!secretPattern.test(a || '') || !secretPattern.test(b || '')) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function ready(env) {
  const inputs = [env.DISCORD_APP_ID, env.DISCORD_GUILD_ID, ...Object.values(voiceChannels(env))];
  return inputs.every(id => snowflake.test(id || '')) && /^https:\/\/[a-z0-9.-]+$/.test(env.PUBLIC_ORIGIN || '')
    && env.DISCORD_VOICE_ID_SALA_1 !== env.DISCORD_VOICE_ID_SALA_2
    && env.DISCORD_BOT_TOKEN && env.FIREBASE_API_KEY && env.FIREBASE_PROJECT
    && /^[A-Za-z0-9_-]{1,128}$/.test(env.CINEMA_ISSUER_UID || '') && env.CINEMA_ISSUER_EMAIL && env.CINEMA_ISSUER_PASSWORD;
}

const callbackUri = env => env.PUBLIC_ORIGIN + '/cinema/callback';
const voiceChannels = env => ({ sala1: env.DISCORD_VOICE_ID_SALA_1, sala2: env.DISCORD_VOICE_ID_SALA_2 });
const voiceLinks = env => Object.fromEntries(Object.entries(voiceChannels(env)).map(([room, id]) => [room, `https://discord.com/channels/${env.DISCORD_GUILD_ID}/${id}`]));
const documentRoot = env => `projects/${encodeURIComponent(env.FIREBASE_PROJECT)}/databases/(default)/documents`;
const firestoreRoot = 'https://firestore.googleapis.com/v1/';

function fetchShort(url, opts = {}) {
  // Keep credentials on the original origin. Callers reject every non-2xx response.
  return fetch(url, { ...opts, redirect: 'manual', signal: AbortSignal.timeout(5500) });
}

async function validAccount(request, env) {
  const bearer = request.headers.get('Authorization') || '';
  if (!/^Bearer [A-Za-z0-9_.-]{30,4000}$/.test(bearer)) return '';
  const result = await fetchShort('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(env.FIREBASE_API_KEY), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: bearer.slice(7) })
  });
  if (!result.ok) return '';
  const user = (await result.json()).users?.[0];
  if (user?.disabled || !/^[A-Za-z0-9_-]{1,128}$/.test(user?.localId || '')) return '';
  const status = await fetchShort(firestoreRoot + documentRoot(env) + '/users/' + user.localId, { headers: { Authorization: bearer } });
  return status.ok && (await status.json()).fields?.blocked?.booleanValue === false ? user.localId : '';
}

async function currentRoom(env, discordId) {
  const result = await fetchShort(`${discordApi}/guilds/${env.DISCORD_GUILD_ID}/voice-states/${discordId}`, {
    headers: { Authorization: 'Bot ' + env.DISCORD_BOT_TOKEN }
  });
  if (result.status === 404) return null;
  if (!result.ok) throw Error('Voice state unavailable');
  const voice = await result.json();
  if (voice.user_id !== discordId) return null;
  return Object.entries(voiceChannels(env)).find(([, channel]) => channel === voice.channel_id)?.[0] || null;
}

let issuerAuth;
async function tokenForIssuer(env) {
  if (issuerAuth?.email === env.CINEMA_ISSUER_EMAIL && issuerAuth.expires > Date.now()) return issuerAuth.token;
  const login = await fetchShort('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + encodeURIComponent(env.FIREBASE_API_KEY), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: env.CINEMA_ISSUER_EMAIL, password: env.CINEMA_ISSUER_PASSWORD, returnSecureToken: true })
  });
  if (!login.ok) throw Error('Cinema issuer is unavailable');
  const data = await login.json();
  if (typeof data.idToken !== 'string' || data.localId !== env.CINEMA_ISSUER_UID) throw Error('Unexpected Cinema issuer');
  issuerAuth = { email: env.CINEMA_ISSUER_EMAIL, token: data.idToken, expires: Date.now() + 50 * 60000 };
  return issuerAuth.token;
}

async function grantPresence(env, uid, room) {
  const root = documentRoot(env);
  const result = await fetchShort(firestoreRoot + root + ':commit', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await tokenForIssuer(env) },
    body: JSON.stringify({ writes: [{
      update: { name: root + '/cinemaPresence/' + uid, fields: { room: { stringValue: room } } },
      updateTransforms: [{ fieldPath: 'checkedAt', setToServerValue: 'REQUEST_TIME' }]
    }] })
  });
  if (!result.ok) throw Error('Could not record Cinema presence');
}

function statusPage(success) {
  const title = success ? 'Discord conectado ao Shiin' : 'Autorização do Discord indisponível';
  const text = success ? 'Volte ao Shiin depois de entrar na chamada da Sala 1 ou da Sala 2. O Cinema abre a sala da sua chamada.' : 'Volte ao Shiin e inicie a entrada pelo Discord novamente.';
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>${title}</title><h1>${title}</h1><p>${text}</p></html>`, {
    status: success ? 200 : 400,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" }
  });
}

export class CinemaSession {
  constructor(context, env) {
    this.storage = context.storage;
    this.env = env;
    this.refreshing = null;
  }

  async alarm() { await this.storage.deleteAll(); }

  async start(uid, flow) {
    const state = randomSecret(), proof = randomSecret(), verifier = randomSecret();
    const expiry = Date.now() + signInWindow;
    await this.storage.put('flow', { uid, state, verifier, proofHash: await hashSecret(proof), expiry });
    await this.storage.setAlarm(expiry);
    const query = new URLSearchParams({ client_id: this.env.DISCORD_APP_ID, redirect_uri: callbackUri(this.env), response_type: 'code', scope: 'identify', state: flow + '.' + state,
      code_challenge: await codeChallenge(verifier), code_challenge_method: 'S256' });
    return json({ flow, proof, authorize: 'https://discord.com/oauth2/authorize?' + query, voices: voiceLinks(this.env) });
  }

  async startLink(uid, flow) {
    const proof = randomSecret();
    const value = { uid, proofHash: await hashSecret(proof), expiry: Date.now() + signInWindow, native: true };
    const saved = await this.storage.transaction(async tx => {
      if (await tx.get('flow')) return false;
      await tx.put('flow', value);
      return true;
    });
    if (!saved) return json({}, 409);
    await this.storage.setAlarm(value.expiry);
    return json({ flow, proof });
  }

  async link(discordId, interactionId) {
    const expiry = await this.storage.transaction(async tx => {
      const value = await tx.get('flow');
      if (!value?.native || value.expiry <= Date.now()) return 0;
      if (value.discordId) return value.interactionId === interactionId ? value.expiry : 0;
      const expiry = Date.now() + watchWindow;
      await tx.put('flow', { ...value, expiry, discordId, interactionId });
      return expiry;
    });
    if (!expiry) return json({}, 404);
    await this.storage.setAlarm(expiry);
    return json({});
  }

  async authorize(state, code) {
    const claim = await this.storage.transaction(async tx => {
      const value = await tx.get('flow');
      if (!value || value.expiry < Date.now() || !sameSecret(value.state, state)) return null;
      const { state: ignored, verifier, ...session } = value;
      await tx.put('flow', session);
      return { session, verifier };
    });
    if (!claim) return json({}, 403);
    const { session, verifier } = claim;
    const env = this.env;
    const result = await fetchShort('https://discord.com/api/oauth2/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: env.DISCORD_APP_ID, code_verifier: verifier,
        code, redirect_uri: callbackUri(env), grant_type: 'authorization_code' })
    });
    if (!result.ok) return json({}, 403);
    const { access_token: token } = await result.json();
    if (typeof token !== 'string') return json({}, 403);
    const identity = await fetchShort(discordApi + '/users/@me', { headers: { Authorization: 'Bearer ' + token } });
    if (!identity.ok) return json({}, 403);
    const { id } = await identity.json();
    if (!snowflake.test(id || '')) return json({}, 403);
    const expiry = Date.now() + watchWindow;
    await this.storage.put('flow', { ...session, discordId: id, expiry });
    await this.storage.setAlarm(expiry);
    return json({});
  }

  async verify(proof) {
    const s = await this.storage.get('flow');
    if (!s || s.expiry < Date.now()) return json({ status: 'expired' });
    if (!sameSecret(s.proofHash, await hashSecret(proof))) return json({}, 403);
    if (!s.discordId) return json({ status: 'pending' });
    if (this.refreshing) return json({}, 429);
    this.refreshing = true;
    try {
      const now = Date.now();
      if (s.checked && now - s.checked < 2500) return json(s.result);
      const room = await currentRoom(this.env, s.discordId);
      if (room) await grantPresence(this.env, s.uid, room);
      const result = room ? { status: 'ok', room } : { status: 'voice' };
      await this.storage.put('flow', { ...s, checked: now, result });
      return json(result);
    } finally { this.refreshing = false; }
  }

  async fetch(request) {
    const action = new URL(request.url).pathname;
    const data = await request.json();
    if (action === '/start') return this.start(data.uid, data.flow);
    if (action === '/start-link') return this.startLink(data.uid, data.flow);
    if (action === '/link') return this.link(data.discordId, data.interactionId);
    if (action === '/callback') return this.authorize(data.state, data.code);
    if (action === '/verify') return this.verify(data.proof);
    return json({}, 404);
  }
}

const linkId = (env, code) => env.CINEMA_SESSIONS.idFromName('discord-link:' + code).toString();
const hexBytes = value => Uint8Array.from(value.match(/../g), byte => parseInt(byte, 16));

async function discordInteraction(request, env) {
  const signature = request.headers.get('X-Signature-Ed25519') || '';
  const time = request.headers.get('X-Signature-Timestamp') || '';
  if (request.method !== 'POST' || !/^[a-f0-9]{128}$/i.test(signature) || !/^\d{10}$/.test(time)
      || Math.abs(Date.now() - Number(time) * 1000) > signInWindow || !secretPattern.test(env.DISCORD_VERIFY_KEY || '')) return json({}, 401);
  try {
    const bytes = await readBody(request, 32768);
    if (!bytes) return json({}, 401);
    const timestamp = new TextEncoder().encode(time);
    const signed = new Uint8Array(timestamp.length + bytes.length);
    signed.set(timestamp); signed.set(bytes, timestamp.length);
    const key = await crypto.subtle.importKey('raw', hexBytes(env.DISCORD_VERIFY_KEY), 'Ed25519', false, ['verify']);
    if (!await crypto.subtle.verify('Ed25519', key, hexBytes(signature), signed)) return json({}, 401);
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (data.type === 1) return json({ type: 1 });
    const reply = content => json({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });
    const discordId = data.member?.user?.id;
    if (data.type !== 2 || data.application_id !== env.DISCORD_APP_ID || data.guild_id !== env.DISCORD_GUILD_ID
        || data.data?.name !== 'shiin-cinema' || !snowflake.test(discordId || '') || !snowflake.test(data.id || '')) {
      return reply('Use o comando /shiin-cinema no servidor do Shiin.');
    }
    const code = data.data.options?.find(option => option.name === 'codigo')?.value;
    if (typeof code !== 'string' || !linkPattern.test(code.toLowerCase())) return reply('Cole o código que o Shiin mostrou no campo codigo.');
    const linked = await objectCall(env, linkId(env, code.toLowerCase()), 'link', { discordId, interactionId: data.id });
    return reply(linked.ok ? 'Discord conectado. Entre em Sala 1 ou Sala 2 e volte ao Shiin.' : 'Código vencido ou já usado. Gere outro no Shiin.');
  } catch { return json({}, 503); }
}

function objectCall(env, id, path, data) {
  return env.CINEMA_SESSIONS.get(env.CINEMA_SESSIONS.idFromString(id)).fetch('https://cinema.invalid/' + path, {
    method: 'POST', body: JSON.stringify(data)
  });
}

async function readBody(request, limit) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.byteLength > limit) { await reader.cancel(); return null; }
      bytes.set(value, size);
      size += value.byteLength;
    }
    return bytes.subarray(0, size);
  } catch { return null; }
}

async function readProof(request) {
  const bytes = await readBody(request, 350);
  try {
    const { flow, proof } = JSON.parse(new TextDecoder().decode(bytes || undefined));
    return flowPattern.test(flow || '') && secretPattern.test(proof || '') ? { flow, proof } : null;
  } catch { return null; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/cinema/discord-interactions') return discordInteraction(request, env);
    if (url.pathname === '/cinema/callback' && request.method === 'GET') {
      const [flow, state, extra] = (url.searchParams.get('state') || '').split('.');
      const code = url.searchParams.get('code') || '';
      if (!ready(env) || extra !== undefined || !flowPattern.test(flow) || !secretPattern.test(state || '') || !/^[A-Za-z0-9_-]{5,350}$/.test(code)) return statusPage(false);
      try { return statusPage((await objectCall(env, flow, 'callback', { state, code })).ok); }
      catch { return statusPage(false); }
    }

    const origin = request.headers.get('Origin');
    if (!origins.has(origin)) return json({}, 403);
    const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization', Vary: 'Origin', 'Cache-Control': 'no-store' };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const respond = (status, body = {}) => Response.json(body, { status, headers });
    if (request.method !== 'POST' || !ready(env)) return respond(503);
    try {
      const source = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (!(await env.EDGE_LIMIT.limit({ key: source })).success) return respond(429);
      let result;
      if (url.pathname === '/cinema/start' || url.pathname === '/cinema/start-link') {
        const uid = await validAccount(request, env);
        if (!uid) return respond(401);
        if (!(await env.START_LIMIT.limit({ key: uid })).success) return respond(429);
        if (url.pathname === '/cinema/start-link') {
          if (!secretPattern.test(env.DISCORD_VERIFY_KEY || '')) return respond(503);
          const code = randomSecret().slice(0, 16);
          const flow = linkId(env, code);
          result = await objectCall(env, flow, 'start-link', { uid, flow });
          return respond(result.status, result.ok ? { ...await result.json(), code } : {});
        }
        const flow = env.CINEMA_SESSIONS.newUniqueId().toString();
        result = await objectCall(env, flow, 'start', { uid, flow });
      } else if (url.pathname === '/cinema/verify') {
        const credentials = await readProof(request);
        if (!credentials) return respond(400);
        result = await objectCall(env, credentials.flow, 'verify', { proof: credentials.proof });
      } else return respond(404);
      return respond(result.status, await result.json());
    } catch { return respond(503); }
  }
};
