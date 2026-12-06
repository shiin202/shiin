const assert = require('node:assert/strict');
const { test } = require('node:test');

test('só concede presença do Cinema ao Discord autorizado no canal escolhido', async t => {
  const { default: worker, CinemaSession } = await import('../cinema-worker/worker.mjs');
  const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('hex');
  const app = '111111111111111111', guild = '222222222222222222', channel = '333333333333333333', id = '444444444444444444', other = '666666666666666666';
  const origin = 'https://cinema-demo.example', flow = 'a'.repeat(64), denied = 'f'.repeat(64);
  const limit = { limit: async () => ({ success: true }) };
  const env = {
    PUBLIC_ORIGIN: origin, DISCORD_APP_ID: app, DISCORD_GUILD_ID: guild, DISCORD_VOICE_ID_SALA_1: channel, DISCORD_VOICE_ID_SALA_2: other, DISCORD_VERIFY_KEY: publicKey,
    DISCORD_BOT_TOKEN: 'test-bot', FIREBASE_API_KEY: 'test-api', FIREBASE_PROJECT: 'demo-shiin',
    CINEMA_ISSUER_UID: 'issuer', CINEMA_ISSUER_EMAIL: 'issuer@example.test', CINEMA_ISSUER_PASSWORD: 'test-value',
    EDGE_LIMIT: limit, START_LIMIT: limit
  };
  const store = new Map();
  const storage = {
    get: async key => structuredClone(store.get(key)), put: async (key, value) => store.set(key, structuredClone(value)),
    setAlarm: async () => {}, transaction: async fn => fn(storage)
  };
  const session = new CinemaSession({ storage }, env);
  const nativeFlow = 'e'.repeat(64), nativeStore = new Map();
  const nativeStorage = { ...storage, get: async key => structuredClone(nativeStore.get(key)), put: async (key, value) => nativeStore.set(key, structuredClone(value)), transaction: async fn => fn(nativeStorage) };
  const native = new CinemaSession({ storage: nativeStorage }, env);
  env.CINEMA_SESSIONS = {
    newUniqueId: () => ({ toString: () => flow }), idFromString: x => x,
    idFromName: () => nativeFlow,
    get: objectId => ({ fetch: (url, options) => (objectId === nativeFlow ? native : session).fetch(new Request(url, options)) })
  };

  let fiat = false, activeVoiceChannel = '555555555555555555', now = Date.now();
  const grants = [];
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (address, opts) => {
    const url = new URL(address);
    if (url.pathname === '/v1/accounts:lookup') return Response.json({ users: [{ localId: 'ana' }] });
    if (url.pathname.endsWith('/users/ana')) return Response.json({ fields: { blocked: { booleanValue: !fiat } } });
    if (url.pathname === '/api/oauth2/token') {
      assert.equal(opts.body.has('client_secret'), false);
      assert.match(opts.body.get('code_verifier'), /^[a-f0-9]{64}$/);
      return Response.json({ access_token: 'discard-after-link' });
    }
    if (url.pathname === '/api/v10/users/@me') return Response.json({ id });
    if (url.pathname === `/api/v10/guilds/${guild}/voice-states/${id}`) {
      assert.equal(opts.headers.Authorization, 'Bot test-bot');
      return Response.json({ user_id: id, channel_id: activeVoiceChannel });
    }
    if (url.pathname === '/v1/accounts:signInWithPassword') return Response.json({ idToken: 'limited-writer-token', localId: 'issuer' });
    assert.match(url.pathname, /demo-shiin.*documents:commit/);
    assert.equal(opts.headers.Authorization, 'Bearer limited-writer-token');
    const [write] = JSON.parse(opts.body).writes;
    grants.push(write.update.fields.room.stringValue);
    assert.deepEqual(write, {
      update: { name: 'projects/demo-shiin/databases/(default)/documents/cinemaPresence/ana', fields: { room: { stringValue: grants.at(-1) } } },
      updateTransforms: [{ fieldPath: 'checkedAt', setToServerValue: 'REQUEST_TIME' }]
    });
    return Response.json({});
  });

  const post = (path, data = {}, headers = {}) => worker.fetch(new Request(origin + '/cinema/' + path, {
    method: 'POST', body: JSON.stringify(data), headers: { Origin: 'null', ...headers }
  }), env);
  const signIn = () => post('start', {}, { Authorization: 'Bearer ' + 'b'.repeat(60) });
  assert.equal((await signIn()).status, 401);
  fiat = true;
  const started = await (await signIn()).json();
  assert.deepEqual(started.voices, { sala1: `https://discord.com/channels/${guild}/${channel}`, sala2: `https://discord.com/channels/${guild}/${other}` });
  const auth = new URL(started.authorize);
  assert.equal(auth.searchParams.get('scope'), 'identify');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.match(auth.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(auth.searchParams.get('redirect_uri'), origin + '/cinema/callback');
  const state = auth.searchParams.get('state');
  const verify = proof => post('verify', { flow, proof });
  assert.equal((await verify(denied)).status, 403);
  assert.deepEqual(await (await verify(started.proof)).json(), { status: 'pending' });
  const callback = parameter => worker.fetch(new Request(`${origin}/cinema/callback?state=${parameter}&code=valid-test-code`), env);
  assert.equal((await callback(flow + '.' + denied)).status, 400);
  assert.equal((await callback(state)).status, 200);
  assert.equal((await callback(state)).status, 400);
  assert.deepEqual(await (await verify(started.proof)).json(), { status: 'voice' });
  assert.deepEqual(grants, []);
  activeVoiceChannel = channel;
  now += 3000;
  assert.deepEqual(await (await verify(started.proof)).json(), { status: 'ok', room: 'sala1' });
  activeVoiceChannel = other;
  now += 3000;
  assert.deepEqual(await (await verify(started.proof)).json(), { status: 'ok', room: 'sala2' });
  activeVoiceChannel = null;
  now += 3000;
  assert.deepEqual(await (await verify(started.proof)).json(), { status: 'voice' });
  assert.deepEqual(grants, ['sala1', 'sala2']);
  assert.equal(JSON.stringify(store.get('flow')).includes('discard-after-link'), false);

  const nativeStart = await (await post('start-link', {}, { Authorization: 'Bearer ' + 'b'.repeat(60) })).json();
  assert.match(nativeStart.code, /^[a-f0-9]{16}$/);
  assert.equal(nativeStart.authorize, undefined);
  const nativeVerify = () => post('verify', { flow: nativeStart.flow, proof: nativeStart.proof });
  assert.equal((await (await nativeVerify()).json()).status, 'pending');
  async function interaction(data, { forged = false, backdate = 0 } = {}) {
    const body = JSON.stringify(data), stamp = String(Math.floor(now / 1000) - backdate);
    const signature = Buffer.from(await crypto.subtle.sign('Ed25519', keys.privateKey, Buffer.from(stamp + body))).toString('hex');
    return worker.fetch(new Request(origin + '/cinema/discord-interactions', { method: 'POST',
      headers: { 'X-Signature-Timestamp': stamp, 'X-Signature-Ed25519': forged ? 'a'.repeat(128) : signature }, body }), env);
  }
  const command = { type: 2, application_id: app, guild_id: guild, id: '777777777777777777', member: { user: { id } },
    data: { name: 'shiin-cinema', options: [{ name: 'codigo', value: nativeStart.code }] } };
  assert.equal((await interaction(command, { forged: true })).status, 401);
  assert.equal((await interaction(command, { backdate: 600 })).status, 401);
  assert.deepEqual(await (await interaction({ type: 1 })).json(), { type: 1 });
  assert.match((await (await interaction({ ...command, guild_id: other })).json()).data.content, /servidor do Shiin/);
  assert.equal((await (await nativeVerify()).json()).status, 'pending');
  const reply = await (await interaction(command)).json();
  assert.equal(reply.data.flags, 64);
  assert.match(reply.data.content, /Discord conectado/);
  assert.match((await (await interaction({ ...command, id: '888888888888888888' })).json()).data.content, /já usado/);
  activeVoiceChannel = channel;
  assert.deepEqual(await (await nativeVerify()).json(), { status: 'ok', room: 'sala1' });
});
