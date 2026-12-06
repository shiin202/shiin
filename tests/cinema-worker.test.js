const assert = require('node:assert/strict');
const { test } = require('node:test');

test('só concede presença do Cinema ao Discord autorizado no canal escolhido', async t => {
  const { default: worker, CinemaSession } = await import('../cinema-worker/worker.mjs');
  const app = '111111111111111111', guild = '222222222222222222', channel = '333333333333333333', id = '444444444444444444', other = '666666666666666666';
  const origin = 'https://cinema-demo.example', flow = 'a'.repeat(64), denied = 'f'.repeat(64);
  const limit = { limit: async () => ({ success: true }) };
  const env = {
    PUBLIC_ORIGIN: origin, DISCORD_APP_ID: app, DISCORD_GUILD_ID: guild, DISCORD_VOICE_ID_SALA_1: channel, DISCORD_VOICE_ID_SALA_2: other,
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
  env.CINEMA_SESSIONS = {
    newUniqueId: () => ({ toString: () => flow }), idFromString: x => x,
    get: () => ({ fetch: (url, options) => session.fetch(new Request(url, options)) })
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
});
