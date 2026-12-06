const clients = new Set(['https://appassets.androidplatform.net', 'null']);
const guide = `Responda em português simples e somente sobre o Shiin. Nunca peça senhas ou códigos privados.
O Shiin oferece acesso remoto autorizado e ferramentas de diagnóstico no Windows. No Windows, abra Acesso Remoto e compartilhe apenas o ID com a pessoa em quem confia. A outra pessoa pede a conexão pelo ID e o dono do PC aceita. Para interromper, use Encerrar.
Para criar conta, solicite ao dono um código individual. Entre com seu e-mail e senha. Atualize o Windows pelo menu de atualização e o Android pelo download oficial no navegador. Se aparecer um aviso do Play Protect, cancele e fale com o dono.
O aplicativo mostra o que o Windows confirma nas otimizações. Peça ajuda pelo botão Chamar o Shiin. Explique quando uma resposta depende do suporte humano.`;

async function readQuestion(request) {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let payload = '', size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2400) { await reader.cancel(); return ''; }
      payload += decoder.decode(value, { stream: true });
    }
    const { question } = JSON.parse(payload + decoder.decode());
    return typeof question === 'string' && question.length <= 500 ? question.trim() : '';
  } catch { return ''; }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin', 'Content-Type': 'application/json' };
    const reply = (status, data) => new Response(data ? JSON.stringify(data) : null, { status, headers });
    if (!clients.has(origin) || new URL(request.url).pathname !== '/help') return reply(404);
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    if (request.method === 'OPTIONS') return reply(204);
    if (request.method !== 'POST') return reply(405);
    const authorization = request.headers.get('Authorization') || '';
    if (!/^Bearer [A-Za-z0-9_.-]{30,4000}$/.test(authorization)) return reply(401);
    const question = await readQuestion(request);
    if (!question) return reply(400);
    if (!env.FIREBASE_API_KEY || !env.GEMINI_API_KEY || !/^[a-zA-Z0-9.-]+$/.test(env.GEMINI_MODEL || '')) return reply(503);

    try {
      const signal = AbortSignal.timeout(10000);
      const source = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (!(await env.EDGE_LIMIT.limit({ key: source })).success) return reply(429);
      const lookup = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(env.FIREBASE_API_KEY), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
        body: JSON.stringify({ idToken: authorization.slice(7) })
      });
      if (!lookup.ok) return reply(401);
      const user = (await lookup.json()).users?.[0];
      if (!user?.localId || user.disabled) return reply(403);
      const profile = await fetch('https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(env.FIREBASE_PROJECT) +
        '/databases/(default)/documents/users/' + encodeURIComponent(user.localId), { headers: { Authorization: authorization }, signal });
      if (!profile.ok || (await profile.json()).fields?.blocked?.booleanValue !== false) return reply(403);
      if (!(await env.USER_LIMIT.limit({ key: user.localId })).success) return reply(429);

      const result = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + env.GEMINI_MODEL + ':generateContent', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY }, signal,
        body: JSON.stringify({ systemInstruction: { parts: [{ text: guide }] }, contents: [{ parts: [{ text: question }] }], generationConfig: { maxOutputTokens: 450 } })
      });
      if (!result.ok) return reply(503);
      const answer = (await result.json()).candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text || '').join('').slice(0, 1800).trim();
      return answer ? reply(200, { answer }) : reply(503);
    } catch { return reply(503); }
  }
};
