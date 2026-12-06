const assert = require('node:assert/strict');
const { test } = require('node:test');

test('assistente exige conta ativa e envia somente a pergunta ao Gemini', async t => {
  const { default: worker } = await import('../support-worker/worker.mjs');
  const allowed = { limit: async () => ({ success: true }) };
  const env = { FIREBASE_PROJECT: 'demo-shiin', FIREBASE_API_KEY: 'demo', GEMINI_API_KEY: 'test-only', GEMINI_MODEL: 'fake-model', EDGE_LIMIT: allowed, USER_LIMIT: allowed };
  const bearer = 'Bearer ' + 'a'.repeat(60);
  const url = 'https://worker.invalid/help';
  const origin = 'https://appassets.androidplatform.net';
  const request = (data, auth = bearer, source = origin) => new Request(url, {
    method: 'POST', headers: { Origin: source, Authorization: auth }, body: JSON.stringify(data)
  });
  let blocked = true;
  let calls = [];
  t.mock.method(globalThis, 'fetch', async (address, opts) => {
    const hostname = new URL(address).hostname;
    calls.push(hostname);
    if (hostname === 'identitytoolkit.googleapis.com') return Response.json({ users: [{ localId: 'ana' }] });
    if (hostname === 'firestore.googleapis.com') return Response.json({ fields: { blocked: { booleanValue: blocked } } });
    assert.equal(hostname, 'generativelanguage.googleapis.com');
    assert.equal(opts.headers.Authorization, undefined);
    assert.equal(opts.headers['x-goog-api-key'], 'test-only');
    assert.deepEqual(JSON.parse(opts.body).contents, [{ parts: [{ text: 'Como atualizo?' }] }]);
    return Response.json({ candidates: [{ content: { parts: [{ text: 'Abra Procurar atualização.' }] } }] });
  });
  assert.equal((await worker.fetch(request({ question: 'Oi' }, ''), env)).status, 401);
  assert.equal((await worker.fetch(request({ question: 'Oi' }, bearer, 'https://outro.invalid'), env)).status, 404);
  assert.equal((await worker.fetch(request({ question: 'A'.repeat(3000) }), env)).status, 400);
  assert.equal((await worker.fetch(request({ question: 'Oi' }), env)).status, 403);
  assert.equal(calls.includes('generativelanguage.googleapis.com'), false);
  blocked = false;
  const reply = await worker.fetch(request({ question: 'Como atualizo?', history: 'não encaminhar' }), env);
  assert.equal(reply.headers.get('Access-Control-Allow-Origin'), origin);
  assert.deepEqual(await reply.json(), { answer: 'Abra Procurar atualização.' });
});
