// ═════════ Shiin Remote — app Android ═════════
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const PREFIX = 'shiin-v1-';
const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }] };
const CHUNK = 64 * 1024;
const APP_UPDATE_URL = 'https://raw.githubusercontent.com/shiin202/shiin/refs/heads/android/version.json';
const A = window.Android || { getVersion: () => 'web', openUrl: u => open(u), session() {}, setOrientation() {}, fileOpen: () => '', fileChunk: () => true, fileClose: () => '' };
const fmtId = id => id.replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3');
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem(k, JSON.stringify(v)) };

function toast(m, type = '') { const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = m; $('#toasts').appendChild(t); setTimeout(() => t.remove(), 3800); }
function ask(text) { return new Promise(r => { $('#askTxt').textContent = text; $('#ask').hidden = false; $('#askYes').onclick = () => { $('#ask').hidden = true; r(true); }; $('#askNo').onclick = () => { $('#ask').hidden = true; r(false); }; }); }

// ───────── Fundo animado (para durante a sessão) ─────────
(() => {
  const c = $('#bg'), x = c.getContext('2d'); let W, H, pts = [];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let lastFrame = 0;
  const rs = () => { W = c.width = innerWidth; H = c.height = innerHeight; pts = Array.from({ length: 40 }, () => ({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - .5) * .4, vy: (Math.random() - .5) * .4 })); };
  addEventListener('resize', rs); rs();
  function loop(now = performance.now()) {
    if (!$('#session').hidden || document.hidden || reducedMotion.matches) return setTimeout(loop, 500);
    requestAnimationFrame(loop);
    if (now - lastFrame < 32) return;
    lastFrame = now;
    x.clearRect(0, 0, W, H);
    for (const p of pts) { p.x += p.vx; p.y += p.vy; if (p.x < 0 || p.x > W) p.vx *= -1; if (p.y < 0 || p.y > H) p.vy *= -1; x.fillStyle = 'rgba(160,220,255,.6)'; x.fillRect(p.x, p.y, 2, 2); }
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) { const a = pts[i], b = pts[j], d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2; if (d < 12000) { x.strokeStyle = `rgba(140,90,255,${.25 * (1 - d / 12000)})`; x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.stroke(); } }
  }
  requestAnimationFrame(loop);
})();

// ───────── Início ─────────
$('#ver').textContent = 'Shiin Remote v' + A.getVersion();
$('#id').oninput = e => { const v = e.target.value.replace(/\D/g, '').slice(0, 9); e.target.value = fmtId(v).trim(); };
$('#go').onclick = () => connect($('#id').value.replace(/\D/g, ''), $('#pass').value);
window.shiinConnectForHelp = id => connect(id, '');

function drawSaved() {
  const list = store.get('pcs', []);
  $('#savedCard').hidden = !list.length;
  $('#saved').innerHTML = '';
  list.forEach((pc, i) => {
    const el = document.createElement('div'); el.className = 'pc';
    el.innerHTML = `<div class="n"><b></b><small>${fmtId(pc.id)}${pc.pass ? ' • 🔐' : ''}</small></div><button class="c">Conectar</button><button class="x">✕</button>`;
    el.querySelector('b').textContent = pc.name || 'PC';
    el.querySelector('.c').onclick = () => connect(pc.id, pc.pass || '');
    el.querySelector('.x').onclick = async () => { if (await ask(`Remover ${pc.name || fmtId(pc.id)} da lista?`)) { list.splice(i, 1); store.set('pcs', list); drawSaved(); } };
    $('#saved').appendChild(el);
  });
}
drawSaved();
function savePc(id, name, pass) {
  if (!$('#remember').checked) return;
  const list = store.get('pcs', []).filter(p => p.id !== id);
  list.unshift({ id, name, pass: pass || '' }); store.set('pcs', list.slice(0, 10)); drawSaved();
}

// O navegador baixa o APK publicado e o Android cuida da instalação.
function apkUpdateLink(release) {
  if (!release || typeof release.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(release.version)) return null;
  const name = `Shiin-${release.version}.apk`;
  const raw = 'https://raw.githubusercontent.com/shiin202/shiin/android/';
  const legacy = release.apk === raw + 'Shiin.apk' || release.apk === 'https://github.com/shiin202/shiin/raw/android/Shiin.apk';
  if (!legacy && release.apk !== raw + name) return null;
  return { url: raw + (legacy ? 'Shiin.apk' : name), name: legacy ? 'Shiin.apk' : name };
}

function showUpdate(v) {
  const apk = apkUpdateLink(v);
  if (!apk) return;
  $('#updBanner').hidden = false;
  $('#updTxt').textContent = `⟳ Nova versão ${v.version} · ${apk.name}`;
  const go = () => {
    $('#updTxt').textContent = 'Abrindo o download…';
    if (A.installUpdate) A.installUpdate(apk.url); else A.openUrl(apk.url);
  };
  $('#updGo').onclick = go;
}
window.onUpd = (st, x) => {
  if (st === 'browser') $('#updTxt').textContent = `Quando terminar de baixar ${x}, toque no arquivo e em Atualizar.`;
  if (st === 'error') $('#updTxt').textContent = 'O download não abriu. Toque em Atualizar para tentar de novo.';
};
// atualização do app
fetch(APP_UPDATE_URL + '?t=' + Date.now()).then(r => r.ok ? r.json() : null).then(v => {
  if (!apkUpdateLink(v)) return;
  const cur = A.getVersion().split('.').map(Number), nv = String(v.version).split('.').map(Number);
  const newer = nv.some((n, i) => { for (let j = 0; j < i; j++) if (nv[j] !== (cur[j] || 0)) return false; return n > (cur[i] || 0); });
  if (newer) showUpdate(v);
}).catch(() => {});

// ───────── Conexão com o servidor de IDs ─────────
let peer, sess = null;
function net(cls, txt) { $('#net').className = 'net ' + cls; $('#net span').textContent = txt; }
// ICE: STUN grátis + TURN (retransmissão) quando configurado
async function loadIce() {
  // STUN grátis + todas as pontes (TURN) grátis configuradas; a lista pode ser trocada
  // online (turn.json no GitHub) sem precisar de atualização.
  const base = ICE.iceServers.slice(), extra = [];
  const get = async (url, ms) => { try { const c = new AbortController(); setTimeout(() => c.abort(), ms); const r = await fetch(url, { signal: c.signal, cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; } };
  let cfg = null;
  try { // lista guardada no Firebase: só contas liberadas conseguem ler
    if (window.firebase && firebase.apps.length && ShiinAuth.user) {
      const snap = await Promise.race([firebase.firestore().doc('config/turn').get(), new Promise((_, j) => setTimeout(() => j(), 5000))]);
      if (snap && snap.exists && snap.data().json) cfg = JSON.parse(snap.data().json);
    }
  } catch {}
  if (!cfg) cfg = await get('https://raw.githubusercontent.com/shiin202/shiin/updates/turn.json?t=' + Date.now(), 4000);
  if (!cfg) cfg = { urls: window.SHIIN_TURN_URLS || (window.SHIIN_TURN_URL ? [window.SHIIN_TURN_URL] : []), servers: window.SHIIN_TURN_STATIC || [] };
  const lists = await Promise.all((cfg.urls || []).map(u => get(u, 5000)));
  lists.forEach(l => { const arr = Array.isArray(l) ? l : (l && l.iceServers) || []; arr.forEach(s => s && s.urls && extra.push(s)); });
  (cfg.servers || []).forEach(s => s && s.urls && extra.push(s));
  // tira STUN repetidos dos provedores (já temos Google/Cloudflare)
  const turn = extra.filter(s => [].concat(s.urls).some(u => /^turns?:/.test(u)));
  return { iceServers: base.concat(turn), iceCandidatePoolSize: 2 };
}
async function startPeer() {
  const ice = await loadIce();
  const myId = store.get('peerId', null) || ('m' + Math.random().toString(36).slice(2, 14));
  store.set('peerId', myId);
  peer = new Peer(PREFIX + myId, { config: ice, debug: 1 });
  peer.on('open', () => net('on', 'Online'));
  peer.on('disconnected', () => { net('', 'Reconectando…'); setTimeout(() => !peer.destroyed && peer.reconnect(), 2000); });
  peer.on('error', err => {
    if (err.type === 'unavailable-id') { store.set('peerId', null); peer.destroy(); return setTimeout(startPeer, 1000); }
    if (err.type === 'peer-unavailable') { $('#msg').textContent = 'Esse PC está desligado, sem internet ou com o Shiin fechado.'; endSession(true); return; }
    if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) { net('off', 'Sem internet — tentando de novo…'); setTimeout(() => { if (peer.destroyed || peer.disconnected) { try { peer.destroy(); } catch {} startPeer(); } }, 4000); }
  });
  peer.on('connection', c => {
    if (!(c.metadata && c.metadata.reverse && sess && !sess.accepted && c.peer === sess.conn.peer)) return c.close();
    const s0 = sess, old = s0.conn; s0.conn = c; s0.reverse = true; try { old.close(); } catch {}
    $('#waitTxt').textContent = 'O PC ligou de volta! Conectando…';
    wireConn(c, s0);
  });
  peer.on('call', call => {
    if (!sess || call.peer !== sess.conn.peer) return call.close();
    call.answer(); sess.call = call;
    call.on('stream', s => { const v = $('#video'); v.srcObject = s; v.onloadedmetadata = () => { $('#wait').hidden = true; layout(); }; });
    { const s1 = sess; call.on('close', () => { if (sess === s1 && s1.call === call && s1.accepted) dropped(s1); }); }
  });
}
ShiinAuth.onReady.push(u => { if (!peer || peer.destroyed) startPeer(); });
document.addEventListener('shiin-auth', e => { $('#nick').textContent = e.detail.nick; });
ShiinAuth.onLock.push(() => { endSession(false); try { peer && peer.destroy(); } catch {} net('off', 'Faça login'); });
$('#logout').onclick = async () => { if (await ask('Sair da sua conta neste celular?')) ShiinAuth.logout(); };

function connect(id, pass) {
  if (id.length !== 9) return toast('O ID tem 9 números.', 'err');
  if (sess) return;
  if (!peer || !peer.open) return toast('Ainda conectando à internet… tente em instantes.', 'err');
  $('#msg').textContent = '';
  const conn = peer.connect(PREFIX + id, { reliable: true });
  sess = { conn, id, pass, control: true, accepted: false, tweaks: [], downs: new Set() };
  openSession();
  $('#waitTxt').textContent = pass ? 'Entrando com a senha…' : 'Esperando alguém no PC tocar em Aceitar…';
  const s0 = sess;
  s0.giveUp = setTimeout(() => { if (sess === s0 && !s0.accepted) endSession(true, s0.conn.open ? 'O PC não respondeu.' : 'Não deu para alcançar o PC: a internet bloqueou nos dois sentidos.'); }, 45000);
  // rede bloqueou este sentido? pede para o PC ligar de volta
  setTimeout(() => { if (sess === s0 && !s0.conn.open) { $('#waitTxt').textContent = 'A rede bloqueou… pedindo para o PC ligar de volta.'; ringHost(id); } }, 6000);
  wireConn(conn, s0);
}

// Prefere H.264 (decodificado pelo hardware do celular; no PC é codificado pela placa de vídeo).
function preferH264(sdp) {
  try {
    const lines = sdp.split('\r\n'), mi = lines.findIndex(l => l.startsWith('m=video '));
    if (mi < 0) return sdp;
    const parts = lines[mi].split(' '), pts = parts.slice(3);
    const rtp = pt => lines.find(l => l.startsWith('a=rtpmap:' + pt + ' ')) || '';
    const fmtp = pt => lines.find(l => l.startsWith('a=fmtp:' + pt + ' ')) || '';
    const h264 = pts.filter(pt => /H264\/90000/i.test(rtp(pt)));
    if (!h264.length) return sdp;
    // primeiro o modo 1 + perfil baseline com restrições (o que todo hardware suporta)
    const rank = pt => (/packetization-mode=1/.test(fmtp(pt)) ? 0 : 2) + (/profile-level-id=42e0/i.test(fmtp(pt)) ? 0 : 1);
    h264.sort((a, b) => rank(a) - rank(b));
    const rtx = pts.filter(pt => h264.some(h => new RegExp('apt=' + h + '(;|$)').test(fmtp(pt))));
    const first = [...h264, ...rtx];
    lines[mi] = [...parts.slice(0, 3), ...first, ...pts.filter(pt => !first.includes(pt))].join(' ');
    return lines.join('\r\n');
  } catch { return sdp; }
}

function wireConn(conn, s0) {
  conn.on('open', () => { if (sess === s0 && s0.conn === conn) conn.send({ t: 'hello', v: 2, name: (ShiinAuth.user && ShiinAuth.user.nick ? ShiinAuth.user.nick + ' (celular)' : 'Celular'), pass: s0.pass || undefined, client: 'android', resume: s0.tok || undefined }); });
  conn.on('data', d => { if (sess === s0 && s0.conn === conn) onData(d, s0.giveUp); });
  conn.on('close', () => { if (sess === s0 && s0.conn === conn) { if (s0.accepted || s0.resuming) dropped(s0); else endSession(true, 'Conexão encerrada.'); } });
  conn.on('error', () => { if (sess === s0 && s0.conn === conn && s0.accepted) endSession(true, 'Falha na conexão.'); });
}

function ringHost(hostId) {
  try {
    if (!ShiinAuth.user || !window.firebase) return;
    const me = store.get('peerId', '');
    firebase.firestore().doc(`rings/${hostId}_${me}`).set({ to: hostId, from: me, fromUid: ShiinAuth.user.uid, nick: (ShiinAuth.user.nick || 'Celular') + ' (celular)', at: firebase.firestore.FieldValue.serverTimestamp() }).catch(() => {});
  } catch {}
}

function onData(d, giveUp) {
  if (!sess) return;
  switch (d.t) {
    case 'accepted':
      clearTimeout(giveUp); { const wasResume = sess.resuming; sess.resuming = false; if (d.tok) sess.tok = d.tok; sess.lastPong = performance.now(); if (wasResume) toast('Reconectado!', 'ok'); }
      sess.accepted = true; sess.control = d.control; sess.name = d.name;
      $('#sName').textContent = d.name; $('#waitTxt').textContent = 'Recebendo a tela…';
      savePc(sess.id, d.name, sess.pass);
      { const sp = sess; clearInterval(sp.pinger); sp.pinger = setInterval(() => { if (sess !== sp) return; if (sp.accepted && performance.now() - sp.lastPong > 9000) return dropped(sp); send({ t: 'ping', ts: performance.now() }); }, 2000); }
      autoQuality();
      if (!sess.reverse) try { // pede o vídeo no mesmo sentido da conexão que funcionou
        const cv = document.createElement('canvas'); cv.width = 2; cv.height = 2; cv.getContext('2d').fillRect(0, 0, 2, 2);
        const s1 = sess, call = peer.call(s1.conn.peer, cv.captureStream(1), { metadata: { screen: true }, sdpTransform: preferH264 });
        s1.call = call;
        call.on('close', () => { if (sess === s1 && s1.call === call && s1.accepted) dropped(s1); });
        call.on('stream', st => { if (sess !== s1) return; const v = $('#video'); v.srcObject = st; try { call.peerConnection.getReceivers().forEach(r => { try { r.playoutDelayHint = 0; } catch {} try { r.jitterBufferTarget = 0; } catch {} }); } catch {} v.onloadedmetadata = () => { $('#wait').hidden = true; layout(); }; });
      } catch {}
      { const s0 = sess; s0.watch = setTimeout(async () => { if (sess === s0 && !(await videoFlowing(s0))) startFallbackView(); }, 7000); }
      break;
    case 'rejected': clearTimeout(giveUp); endSession(true, d.why || 'O PC recusou o acesso.'); break;
    case 'busy': clearTimeout(giveUp); endSession(true, 'Esse PC já está em outra sessão.'); break;
    case 'control': sess.control = d.on; toast(d.on ? 'Controle liberado' : 'O PC deixou só visualização'); break;
    case 'pong': sess.lastPong = performance.now(); $('#ping').textContent = Math.round(performance.now() - d.ts) + ' ms' + (sess.fb ? ' • compatível' : ''); break;
    case 'jf': showJpegFrame(d); break;
    case 'bye': endSession(true, 'O PC encerrou a sessão.'); break;
    case 'tweaks': sess.tweaks = d.list || []; drawTweaks(); break;
    case 'tlog': { const l = $('#optLog'); l.textContent += d.line + '\n'; l.scrollTop = l.scrollHeight; break; }
    case 'tdone': { const t = sess.tweaks.find(x => x.id === d.id); if (t && d.ok) t.applied = d.applied; const pending = sess.waitT; if (pending && pending.id === d.id) { clearTimeout(pending.timer); sess.waitT = null; pending.resolve(!!d.ok); } drawTweaks(); if (!d.ok) toast('Não foi possível concluir a ação.', 'err'); break; }
    default: fileData(d);
  }
}
const send = m => { try { if (sess && sess.conn.open) sess.conn.send(m); } catch {} };
const can = () => sess && sess.accepted && sess.control;

function openSession() {
  $('#home').hidden = true; $('#session').hidden = false; $('#wait').hidden = false;
  $('#tools').hidden = true; $('#keys').hidden = true; $$('.sheet').forEach(s => s.hidden = true);
  view.z = 1; cur.x = .5; cur.y = .5; A.session(true); applyOrient();
}
// Conexão caiu no meio: reconecta sozinho (até 2 minutos), sem pedir Aceitar de novo.
function dropped(s0) {
  if (sess !== s0 || s0.resuming) return;
  if (!s0.tok) return endSession(true, 'Conexão encerrada.');
  s0.resuming = true; s0.accepted = false;
  clearInterval(s0.pinger); clearTimeout(s0.watch);
  try { s0.fconn && s0.fconn.close(); } catch {} s0.fconn = null; s0.fb = false; $('#fbCanvas').hidden = true; $('#video').hidden = false;
  try { s0.call && s0.call.close(); } catch {} s0.call = null;
  const old = s0.conn; s0.conn = { peer: old.peer, open: false, send() {}, close() {} }; try { old.close(); } catch {}
  $('#wait').hidden = false; $('#waitTxt').textContent = 'Conexão caiu… reconectando';
  $('#ping').textContent = 'reconectando…';
  const t0 = Date.now();
  const attempt = () => {
    if (sess !== s0 || !s0.resuming) return;
    if (Date.now() - t0 > 120000) return endSession(true, 'Não deu para reconectar.');
    if (!peer || peer.disconnected || peer.destroyed || !peer.open) return setTimeout(attempt, 2000);
    s0.reverse = false;
    const c = peer.connect(PREFIX + s0.id, { reliable: true }); s0.conn = c; wireConn(c, s0);
    setTimeout(() => { if (sess === s0 && s0.resuming && s0.conn === c && !c.open) ringHost(s0.id); }, 5000);
    setTimeout(() => { if (sess === s0 && s0.resuming && s0.conn === c) { s0.conn = { peer: c.peer, open: false, send() {}, close() {} }; try { c.close(); } catch {} attempt(); } }, 14000);
  };
  setTimeout(attempt, 800);
}

function endSession(silent, msg) {
  if (!sess) return;
  const s = sess; sess = null; s.resuming = false;
  clearInterval(s.pinger); clearTimeout(s.watch); try { s.fconn && s.fconn.close(); } catch {} $('#fbCanvas').hidden = true; $('#video').hidden = false;
  if (s.waitT) { clearTimeout(s.waitT.timer); s.waitT.resolve(false); s.waitT = null; }
  s.downs.forEach(k => { try { s.conn.send({ t: 'k', vk: k, e: 0, up: true }); } catch {} });
  if (!silent) try { s.conn.send({ t: 'bye' }); } catch {}
  setTimeout(() => { try { s.conn.close(); } catch {} try { s.call && s.call.close(); } catch {} }, 300);
  $('#video').srcObject = null; $('#session').hidden = true; $('#home').hidden = false; $('#kb').blur();
  A.session(false); try { A.setOrientation('auto'); } catch {}
  if (msg) { $('#msg').textContent = msg; toast(msg, 'err'); }
}

// O Android pode fechar o processo sem disparar eventos de rede. Aviso é melhor esforço;
// o PC também usa um limite de inatividade caso o aviso não chegue.
// Saiu do app por alguns segundos: "estaciona" a sessão (sem avisar 'bye'), para voltar sem pedir
// Aceitar de novo (o PC guarda a vaga por 2 min). Fechou o app de vez (final=true): encerra e libera o PC.
window.shiinCloseForBackground = final => {
  if (!sess) return;
  const s = sess;
  if (final || !s.accepted || !s.tok) return endSession(false, 'Sessão encerrada ao sair do aplicativo.');
  s.parked = true; s.accepted = false; s.resuming = false;
  clearInterval(s.pinger); clearTimeout(s.watch);
  try { s.fconn && s.fconn.close(); } catch {} s.fconn = null;
  const call = s.call; s.call = null; try { call && call.close(); } catch {}
  const old = s.conn; s.conn = { peer: old.peer, open: false, send() {}, close() {} }; try { old.close(); } catch {}
};
window.shiinForeground = () => { if (sess && sess.parked) { sess.parked = false; dropped(sess); } };
window.addEventListener('pagehide', () => { if (sess) { try { sess.conn.send({ t: 'bye' }); } catch {} } });

// ───────── Imagem: encaixe, zoom e cursor ─────────
const view = { z: 1, ox: 0, oy: 0, s: 1 };
const cur = { x: .5, y: .5 };
const srcEl = () => (sess && sess.fb) ? $('#fbCanvas') : $('#video');
const srcW = () => (sess && sess.fb) ? $('#fbCanvas').width : $('#video').videoWidth;
const srcH = () => (sess && sess.fb) ? $('#fbCanvas').height : $('#video').videoHeight;
// ───────── Modo compatível: tela por imagens quando a rede bloqueia o vídeo direto ─────────
async function videoFlowing(x) {
  try { if (!x.call) return false; const st = await x.call.peerConnection.getStats(); let f = 0;
    st.forEach(r => { if (r.type === 'inbound-rtp' && (r.kind === 'video' || r.mediaType === 'video')) f = r.framesDecoded || 0; }); return f > 0; } catch { return false; }
}
function startFallbackView() {
  if (!sess || sess.fb) return;
  sess.fb = true; $('#wait').hidden = true; $('#video').hidden = true; $('#fbCanvas').hidden = false;
  const s0 = sess;
  try {
    const fc = peer.connect(s0.conn.peer, { reliable: true, metadata: { frames: true } });
    s0.fconn = fc;
    fc.on('data', d => { if (d && d.t === 'jf' && sess === s0) showJpegFrame(d); });
    fc.on('open', () => send({ t: 'fallback' }));
    setTimeout(() => { if (sess === s0 && !fc.open) send({ t: 'fallback' }); }, 4000);
  } catch { send({ t: 'fallback' }); }
  toast('Rede bloqueou o vídeo direto: usando o modo compatível.', 'ok');
}
let fbDrawing = false;
async function showJpegFrame(d) {
  if (!sess) return;
  if (!sess.fb) startFallbackView();
  const ack = () => { try { const c = sess.fconn && sess.fconn.open ? sess.fconn : sess.conn; c.send({ t: 'jack', ts: d.ts }); } catch {} };
  if (fbDrawing) { ack(); return; }
  fbDrawing = true;
  try {
    const bmp = await createImageBitmap(new Blob([d.d], { type: 'image/jpeg' }));
    const c = $('#fbCanvas'), resized = c.width !== bmp.width || c.height !== bmp.height;
    if (resized) { c.width = bmp.width; c.height = bmp.height; }
    c.getContext('2d').drawImage(bmp, 0, 0); bmp.close && bmp.close();
    if (resized) layout();
  } catch {}
  fbDrawing = false; if (sess) ack();
}

function layout() {
  const v = srcEl(), vw = srcW() || 1920, vh = srcH() || 1080, W = innerWidth, H = innerHeight;
  v.style.width = vw + 'px'; v.style.height = vh + 'px';
  const s0 = Math.min(W / vw, H / vh); view.s = s0 * view.z;
  const dw = vw * view.s, dh = vh * view.s;
  if (view.z <= 1) { view.ox = (W - dw) / 2; view.oy = (H - dh) / 2; }
  else { // segue o cursor
    const cx = view.ox + cur.x * dw, cy = view.oy + cur.y * dh, m = 0.25;
    if (cx < W * m) view.ox += W * m - cx; if (cx > W * (1 - m)) view.ox -= cx - W * (1 - m);
    if (cy < H * m) view.oy += H * m - cy; if (cy > H * (1 - m)) view.oy -= cy - H * (1 - m);
    view.ox = Math.min(0, Math.max(W - dw, view.ox)); view.oy = Math.min(0, Math.max(H - dh, view.oy));
  }
  v.style.transform = `translate(${view.ox}px,${view.oy}px) scale(${view.s})`;
  const dot = $('#cursorDot'); dot.style.left = (view.ox + cur.x * dw) + 'px'; dot.style.top = (view.oy + cur.y * dh) + 'px';
}
addEventListener('resize', () => !$('#session').hidden && layout());
function setZoom(z) { view.z = Math.min(4, Math.max(1, z)); layout(); }

// ───────── Orientação da tela na sessão ─────────
const ORIENTS = { landscape: '↔ Deitado', portrait: '↕ Em pé', auto: '🔄 Automático' };
let orient = store.get('orient', 'landscape');
function applyOrient() { try { A.setOrientation && A.setOrientation(orient); } catch {} setTimeout(layout, 400); }
function nextOrient() { orient = orient === 'landscape' ? 'portrait' : orient === 'portrait' ? 'auto' : 'landscape'; store.set('orient', orient); applyOrient(); toast('Tela: ' + ORIENTS[orient]); }

// ───────── Toque: trackpad / toque direto ─────────
let mode = store.get('mode', 'trackpad');
const modeName = () => mode === 'trackpad' ? 'Trackpad' : 'Toque direto';
$('#modeLbl').textContent = modeName();
let lastSend = 0;
let cursorTail = null;
function sendCursor(force) {
  const n = performance.now();
  clearTimeout(cursorTail);
  if (!force && n - lastSend < 12) { cursorTail = setTimeout(() => sendCursor(true), 12 - (n - lastSend)); layout(); return; } // o último ponto sempre chega
  lastSend = n;
  if (can()) send({ t: 'm', x: cur.x, y: cur.y });
  layout();
}
function pointToCursor(px, py) {
  const dw = (srcW() || 1920) * view.s, dh = (srcH() || 1080) * view.s;
  cur.x = Math.min(1, Math.max(0, (px - view.ox) / dw)); cur.y = Math.min(1, Math.max(0, (py - view.oy) / dh));
}
const click = (b = 0) => { if (!can()) return; send({ t: 'm', x: cur.x, y: cur.y }); send({ t: 'md', b }); send({ t: 'mu', b }); flashDot(); };
function flashDot() { const d = $('#cursorDot'); d.classList.add('show'); clearTimeout(flashDot.t); flashDot.t = setTimeout(() => mode === 'touch' && d.classList.remove('show'), 600); }

const g = { n: 0, sx: 0, sy: 0, lx: 0, ly: 0, t: 0, moved: false, drag: false, lp: null, d0: 0, z0: 1, mid: 0, scrollAcc: 0, two: false, pinch: false, scroll: false };
const stage = $('#stage');
const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
stage.addEventListener('touchstart', e => {
  e.preventDefault();
  closePanels();
  const t = e.touches;
  if (t.length === 1) {
    Object.assign(g, { n: 1, sx: t[0].clientX, sy: t[0].clientY, lx: t[0].clientX, ly: t[0].clientY, t: performance.now(), moved: false, two: false, pinch: false, scroll: false });
    clearTimeout(g.lp);
    // toque duplo e segura = arrastar (botão esquerdo pressionado)
    const dbl = performance.now() - (g.lastTap || 0) < 300;
    if (dbl && can()) {
      if (mode === 'touch') pointToCursor(g.sx, g.sy);
      g.drag = true; send({ t: 'm', x: cur.x, y: cur.y }); send({ t: 'md', b: 0 }); navigator.vibrate && navigator.vibrate(20); flashDot();
    }
    // segurar o dedo parado = botão direito
    g.lp = setTimeout(() => {
      if (g.moved || g.drag || !can()) return;
      if (mode === 'touch') pointToCursor(g.sx, g.sy);
      click(2); navigator.vibrate && navigator.vibrate(40); g.moved = true; g.rightDone = true;
    }, 500);
  } else if (t.length === 2) {
    clearTimeout(g.lp);
    Object.assign(g, { n: 2, two: true, d0: dist(t), z0: view.z, mid: (t[0].clientY + t[1].clientY) / 2, scrollAcc: 0, t2: performance.now(), moved: true });
  }
}, { passive: false });
stage.addEventListener('touchmove', e => {
  e.preventDefault();
  const t = e.touches;
  if (t.length === 1 && !g.two) {
    const x = t[0].clientX, y = t[0].clientY, dx = x - g.lx, dy = y - g.ly;
    if (Math.hypot(x - g.sx, y - g.sy) > 8) g.moved = true;
    g.lx = x; g.ly = y;
    if (mode === 'trackpad') {
      if (!g.moved && !g.drag) return;
      const k = 1.6 / view.z, acc = 1 + Math.min(1.5, Math.hypot(dx, dy) / 25);
      cur.x = Math.min(1, Math.max(0, cur.x + dx / innerWidth * k * acc));
      cur.y = Math.min(1, Math.max(0, cur.y + dy / innerHeight * k * acc));
      $('#cursorDot').classList.add('show'); sendCursor();
    } else {
      if (!g.moved) return;
      if (!g.drag && can()) { pointToCursor(g.sx, g.sy); send({ t: 'm', x: cur.x, y: cur.y }); send({ t: 'md', b: 0 }); g.drag = true; }
      pointToCursor(x, y); sendCursor();
    }
  } else if (t.length === 2) {
    const d = dist(t), mid = (t[0].clientY + t[1].clientY) / 2;
    if (!g.scroll && Math.abs(d - g.d0) > 30) g.pinch = true;
    if (g.pinch) { setZoom(g.z0 * d / g.d0); return; }
    const dy = mid - g.mid; g.mid = mid;
    if (Math.abs(dy) > 1) { g.scroll = true; g.scrollAcc += dy; }
    while (Math.abs(g.scrollAcc) >= 35) { const s = Math.sign(g.scrollAcc); if (can()) send({ t: 'w', d: s * 120 }); g.scrollAcc -= s * 35; }
  }
}, { passive: false });
stage.addEventListener('touchend', e => {
  e.preventDefault();
  clearTimeout(g.lp);
  if (g.two) {
    if (e.touches.length === 0) {
      if (!g.pinch && !g.scroll && performance.now() - g.t2 < 300) click(2); // toque com 2 dedos = botão direito
      g.two = false;
    }
    return;
  }
  if (g.drag) { if (can()) send({ t: 'mu', b: 0 }); g.drag = false; return; }
  if (!g.moved && performance.now() - g.t < 350) {
    if (mode === 'touch') pointToCursor(g.sx, g.sy);
    click(0); g.lastTap = performance.now();
  }
}, { passive: false });

// ───────── Teclado ─────────
const kb = $('#kb'); let composing = false; const mods = { ctrl: false, alt: false, shift: false };
const MODVK = { ctrl: 0xA2, alt: 0xA4, shift: 0xA0, win: 91 };
function key(vk, ext = 0) {
  if (!can()) return;
  const act = Object.keys(mods).filter(m => mods[m]);
  act.forEach(m => send({ t: 'k', vk: MODVK[m], e: 0, up: false }));
  send({ t: 'k', vk, e: ext, up: false }); send({ t: 'k', vk, e: ext, up: true });
  act.forEach(m => send({ t: 'k', vk: MODVK[m], e: 0, up: true }));
  clearMods();
}
function clearMods() { Object.keys(mods).forEach(m => mods[m] = false); $$('#keys [data-mod]').forEach(b => b.classList.remove('on')); }
function sendText(s) {
  if (!can() || !s) return;
  if (Object.values(mods).some(Boolean) && s.length === 1) { // Ctrl+letra etc.
    const c = s.toUpperCase().charCodeAt(0);
    if ((c >= 65 && c <= 90) || (c >= 48 && c <= 57)) return key(c);
  }
  send({ t: 'txt', s });
}
const resetKb = () => { kb.value = '··'; kb.setSelectionRange(2, 2); };
kb.addEventListener('compositionstart', () => composing = true);
kb.addEventListener('compositionend', e => { composing = false; if (e.data) sendText(e.data); resetKb(); });
kb.addEventListener('input', e => {
  if (composing || e.isComposing) return;
  if (e.inputType === 'insertText' && e.data) sendText(e.data);
  else if (e.inputType === 'deleteContentBackward') key(8);
  else if (e.inputType === 'insertLineBreak') key(13);
  resetKb();
});
kb.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); key(13); } });
function openKb() { $('#keys').hidden = false; resetKb(); kb.focus(); }
$$('#keys [data-k]').forEach(b => b.onclick = () => { const [vk, ext] = b.dataset.k.split(',').map(Number); key(vk, ext || 0); kb.focus(); });
$$('#keys [data-mod]').forEach(b => b.onclick = () => { mods[b.dataset.mod] = !mods[b.dataset.mod]; b.classList.toggle('on', mods[b.dataset.mod]); kb.focus(); });
$$('#keys [data-combo]').forEach(b => b.onclick = () => {
  const [m, vk] = b.dataset.combo.split('+'); if (!can()) return;
  send({ t: 'k', vk: MODVK[m], e: m === 'win' ? 1 : 0, up: false }); send({ t: 'k', vk: +vk, e: 0, up: false }); send({ t: 'k', vk: +vk, e: 0, up: true }); send({ t: 'k', vk: MODVK[m], e: m === 'win' ? 1 : 0, up: true });
});

// ───────── Ferramentas ─────────
$('#fab').onclick = () => { $('#tools').hidden = !$('#tools').hidden; };
function closePanels() { $('#tools').hidden = true; $$('.sheet').forEach(s => s.hidden = true); }
function openSheet(id) { closePanels(); $(id).hidden = false; }
$$('#tools button').forEach(b => b.onclick = async () => {
  const a = b.dataset.a; $('#tools').hidden = true;
  if (a === 'kb') openKb();
  if (a === 'mode') { mode = mode === 'trackpad' ? 'touch' : 'trackpad'; store.set('mode', mode); $('#modeLbl').textContent = modeName(); toast('Modo: ' + modeName()); $('#cursorDot').classList.toggle('show', mode === 'trackpad'); }
  if (a === 'orient') nextOrient();
  if (a === 'zoomin') setZoom(view.z * 1.5);
  if (a === 'zoomout') setZoom(view.z / 1.5);
  if (a === 'opt') openSheet('#optSheet');
  if (a === 'files') openSheet('#fileSheet');
  if (a === 'q') openSheet('#qSheet');
  if (a === 'end' && await ask('Encerrar a sessão?')) endSession(false);
});
$$('[data-close]').forEach(b => b.onclick = closePanels);
$$('[data-a="kbclose"]').forEach(b => b.onclick = () => { $('#keys').hidden = true; kb.blur(); clearMods(); });

// qualidade
function setQ(str) { const [bitrate, scale, fps] = str.split(',').map(Number); send({ t: 'q', bitrate, scale, fps }); store.set('q2', str); $$('.opt').forEach(o => o.classList.toggle('on', o.dataset.q === str)); }
$$('.opt').forEach(o => o.onclick = () => { setQ(o.dataset.q); toast('Qualidade: ' + o.textContent); });
function autoQuality() {
  const saved = store.get('q2', null);
  const cell = navigator.connection && /cellular/.test(navigator.connection.type || '');
  setTimeout(() => setQ(saved || (cell ? '700000,2,20' : '8000000,1,30')), 1500);
}

// otimizações remotas
const CATS = { limpeza: 'Limpeza', discos: 'Discos', desempenho: 'Desempenho', input: 'Input Lag', rede: 'Rede & Ping', seguranca: 'Segurança', diagnostico: 'Diagnóstico', gpu: 'Placa de vídeo' };
function drawTweaks() {
  const box = $('#optList'); box.innerHTML = '';
  if (!sess || !sess.tweaks.length) { box.innerHTML = '<p class="hint">Atualize o Shiin do PC para a versão 1.2.0 para usar as otimizações pelo celular.</p>'; return; }
  [...new Set([...Object.keys(CATS), ...sess.tweaks.map(t => t.cat)])].forEach(cat => {
    const items = sess.tweaks.filter(t => t.cat === cat); if (!items.length) return;
    const h = document.createElement('div'); h.className = 'cat'; h.textContent = CATS[cat] || cat || 'Outras'; box.appendChild(h);
    items.forEach(t => {
      const el = document.createElement('div'); el.className = 'tw'; el.dataset.id = t.id;
      el.innerHTML = `<b></b><p></p><div class="r"><button class="ap">${t.hasUndo ? 'Aplicar' : 'Executar'}</button>${t.hasUndo ? `<button class="un" ${t.applied ? '' : 'disabled style="opacity:.4"'}>Desfazer</button>` : ''}${t.applied ? '<span class="bd">ATIVO</span>' : ''}</div>`;
      el.querySelector('b').textContent = t.title; el.querySelector('p').textContent = t.desc;
      el.querySelector('.ap').onclick = async () => { if (t.confirm && !await ask('Iniciar verificação rápida? O Defender do PC pode colocar ameaças em quarentena.')) return; await runRemote(t.id, 'apply'); };
      const u = el.querySelector('.un'); if (u) u.onclick = () => runRemote(t.id, 'undo');
      box.appendChild(el);
    });
  });
}
function runRemote(id, m) {
  if (!can()) { toast('O PC deixou só visualização.', 'err'); return Promise.resolve(false); }
  if (sess.waitT) { toast('Aguarde a ação atual terminar.', 'err'); return Promise.resolve(false); }
  const current = sess;
  const el = $(`.tw[data-id="${id}"]`); el && el.classList.add('run');
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      if (current.waitT && current.waitT.id === id) current.waitT = null;
      el && el.classList.remove('run');
      toast('O PC não confirmou a ação a tempo.', 'err'); resolve(false);
    }, 15 * 60 * 1000);
    current.waitT = { id, resolve, timer };
    send({ t: 'tweak', id, mode: m });
  });
}
$('#optAll').onclick = async () => {
  if (!sess || !sess.tweaks.length) return;
  if (!await ask('Executar a verificação de saúde dos discos no PC? Continue apenas com autorização do dono.')) return;
  const current = sess;
  for (const t of current.tweaks.filter(x => x.safe)) {
    if (sess !== current || !await runRemote(t.id, 'apply')) { toast('Otimização interrompida. Confira o resultado de cada ação.', 'err'); return; }
  }
  toast('Verificação concluída. Confira o resultado no registro.');
};

// ───────── Arquivos ─────────
const xfer = {};
function xRow(id, name, dir) {
  const r = document.createElement('div'); r.className = 'x';
  r.innerHTML = `<span>${dir === 'up' ? '📤' : '📥'}</span><span class="n"></span><div class="bar"><i></i></div><span class="p">0%</span>`;
  r.querySelector('.n').textContent = name; $('#xfers').prepend(r); xfer[id] = r;
}
function xProg(id, p) { const r = xfer[id]; if (!r) return; r.querySelector('i').style.width = p + '%'; r.querySelector('.p').textContent = p + '%'; }
$('#filePick').onchange = async e => {
  const files = [...e.target.files]; e.target.value = '';
  for (const f of files) {
    if (!sess) break;
    const id = Math.random().toString(36).slice(2); xRow(id, f.name, 'up');
    send({ t: 'fstart', id, name: f.name, size: f.size });
    for (let pos = 0; pos < f.size; pos += CHUNK) {
      const buf = await f.slice(pos, pos + CHUNK).arrayBuffer();
      while (sess && sess.conn.dataChannel && sess.conn.dataChannel.bufferedAmount > 4 * 1024 * 1024) await new Promise(r => setTimeout(r, 30));
      send({ t: 'fchunk', id, data: buf }); xProg(id, Math.round((pos + buf.byteLength) / f.size * 100));
    }
    send({ t: 'fend', id }); xProg(id, 100); toast('Enviado: ' + f.name, 'ok');
  }
};
const recv = {};
function b64(buf) { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
function fileData(d) {
  if (d.t === 'fstart') { xRow(d.id, d.name, 'down'); recv[d.id] = { size: d.size, got: 0, name: d.name }; A.fileOpen(d.id, d.name); toast('Recebendo ' + d.name + '…'); }
  else if (d.t === 'fchunk' && recv[d.id]) { const r = recv[d.id]; r.got += d.data.byteLength; A.fileChunk(d.id, b64(d.data)); xProg(d.id, r.size ? Math.round(r.got / r.size * 100) : 100); }
  else if (d.t === 'fend' && recv[d.id]) { const where = A.fileClose(d.id); xProg(d.id, 100); toast('📥 Salvo em ' + (where || 'Download/Shiin'), 'ok'); delete recv[d.id]; }
}

// ───────── Voltar do Android ─────────
window.onBack = () => {
  if (window.ShiinCinema?.exitFullscreen()) return true;
  if (window.ShiinSocial?.isOpen()) { window.ShiinSocial.hide(); return true; }
  if (!$('#authGate')?.hidden) return false;
  if (!$('#ask').hidden) { $('#ask').hidden = true; return true; }
  if (!$('#adminPage').hidden) { $('#adminPage').hidden = true; return true; }
  if ($$('.sheet').some(s => !s.hidden) || !$('#tools').hidden) { closePanels(); return true; }
  if (!$('#keys').hidden) { $('#keys').hidden = true; kb.blur(); return true; }
  if (sess) { ask('Encerrar a sessão?').then(ok => ok && endSession(false)); return true; }
  return false;
};

// ═════════ Amigos ═════════
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const avatar = (n, on) => `<div class="av">${esc(String(n || '?')[0].toUpperCase())}${on === undefined ? '' : `<i class="${on ? 'on' : ''}"></i>`}</div>`;
let fs = { friends: [], incoming: [], outgoing: [] }, unF = null;
function drawFriends() {
  const { friends, incoming, outgoing } = fs;
  $('#reqBadge').hidden = !incoming.length; $('#reqBadge').textContent = incoming.length;
  $('#fIn').innerHTML = incoming.length ? '<h4>Pedidos de amizade</h4>' + incoming.map(r => `<div class="fr">${avatar(r.fromNick)}<div class="nm"><b>${esc(r.fromNick)}</b><small>quer ser seu amigo</small></div><button class="p" data-acc="${esc(r.from)}">Aceitar</button><button class="r" data-dec="${esc(r.from)}">✕</button></div>`).join('') : '';
  $('#fOut').innerHTML = outgoing.length ? '<h4>Pedidos enviados</h4>' + outgoing.map(r => `<div class="fr">${avatar(r.toNick)}<div class="nm"><b>${esc(r.toNick)}</b><small>aguardando</small></div><button data-can="${esc(r.to)}">Cancelar</button></div>`).join('') : '';
  $('#fList').innerHTML = friends.length ? '<h4>Meus amigos</h4>' + [...friends].sort((a, b) => (b.online - a.online) || a.nick.localeCompare(b.nick)).map(f => `<div class="fr">${avatar(f.nick, !!f.online)}
    <div class="nm"><b>${esc(f.nick)}</b><small>${f.online ? '🟢 Online' : '⚫ Offline'}${f.pcId ? ' • ' + esc(fmtId(f.pcId)) : ''}</small></div>
    ${f.pcId ? `<button class="p" data-con="${esc(f.pcId)}">Conectar</button>` : ''}<button class="r" data-rem="${esc(f.uid)}">✕</button></div>`).join('') : '<p class="hint">Nenhum amigo ainda. Procure pelo nick.</p>';
  $$('[data-acc]').forEach(b => b.onclick = () => ShiinAuth.friends.accept(incoming.find(r => r.from === b.dataset.acc)).then(() => toast('Agora vocês são amigos!', 'ok')).catch(e => toast(e.message, 'err')));
  $$('[data-dec]').forEach(b => b.onclick = () => ShiinAuth.friends.drop(incoming.find(r => r.from === b.dataset.dec)));
  $$('[data-can]').forEach(b => b.onclick = () => ShiinAuth.friends.drop(outgoing.find(r => r.to === b.dataset.can)));
  $$('[data-con]').forEach(b => b.onclick = () => { const saved = store.get('pcs', []).find(p => p.id === b.dataset.con); connect(b.dataset.con, saved ? saved.pass : ''); });
  $$('[data-rem]').forEach(b => b.onclick = async () => { const f = friends.find(x => x.uid === b.dataset.rem); if (await ask(`Remover ${f.nick} dos amigos?`)) ShiinAuth.friends.remove(f.uid); });
}
async function searchFriends() {
  const q = $('#fSearch').value; if (q.trim().length < 2) return toast('Digite pelo menos 2 letras.', 'err');
  $('#fResults').innerHTML = '<p class="hint">Procurando…</p>';
  try {
    const list = await ShiinAuth.friends.search(q);
    const st = uid => fs.friends.some(f => f.uid === uid) ? 'Já é amigo' : fs.outgoing.some(r => r.to === uid) ? 'Pedido enviado' : fs.incoming.some(r => r.from === uid) ? 'Te mandou pedido' : '';
    $('#fResults').innerHTML = list.length ? '<h4>Resultado</h4>' + list.map(u => `<div class="fr">${avatar(u.nick)}<div class="nm"><b>${esc(u.nick)}</b><small>usa o Shiin</small></div>${st(u.uid) ? `<span class="tag">${st(u.uid)}</span>` : `<button class="p" data-add="${esc(u.uid)}" data-nick="${esc(u.nick)}">Adicionar</button>`}</div>`).join('') : '<p class="hint">Ninguém encontrado.</p>';
    $$('[data-add]').forEach(b => b.onclick = () => ShiinAuth.friends.request(b.dataset.add, b.dataset.nick).then(() => { b.outerHTML = '<span class="tag">Pedido enviado</span>'; toast('Pedido enviado!', 'ok'); }).catch(e => toast(e.message, 'err')));
  } catch (e) { $('#fResults').innerHTML = `<p class="hint">Erro: ${esc(e.message)}</p>`; }
}
$('#fSearchBtn').onclick = searchFriends;
$('#fSearch').onkeydown = e => { if (e.key === 'Enter') searchFriends(); };

// ═════════ Painel do Dono (só conta de dono) ═════════
let adm = { users: [], codes: [], on: false };
const when = t => t && t.toDate ? t.toDate().toLocaleDateString('pt-BR') : '—';
function drawAdmin() {
  const { users, codes } = adm;
  $('#stUsers').textContent = users.length; $('#stBlocked').textContent = users.filter(u => u.blocked).length; $('#stFree').textContent = codes.filter(c => !c.usedBy).length;
  const me = ShiinAuth.user && ShiinAuth.user.uid;
  $('#userList').innerHTML = users.length ? [...users].sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)).map(u => `<div class="fr">${avatar(u.nick)}
    <div class="nm"><b>${esc(u.nick)}${u.role === 'admin' ? ' 👑' : ''}</b><small>${esc(u.email)} • <span class="${u.blocked ? 'bad' : 'good'}">${u.blocked ? 'Bloqueado' : 'Liberado'}</span></small></div>
    ${u.uid === me ? '' : `<button class="${u.blocked ? 'p' : 'r'}" data-blk="${esc(u.uid)}" data-b="${u.blocked ? 0 : 1}">${u.blocked ? 'Liberar' : 'Bloquear'}</button>`}</div>`).join('') : '<p class="hint">Nenhuma conta.</p>';
  $('#codeList').innerHTML = codes.length ? [...codes].sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)).map(c => { const u = c.usedBy && users.find(x => x.uid === c.usedBy);
    return `<div class="fr"><div class="nm"><b style="font-family:monospace">${esc(c.id)}</b><small>${esc(c.note || '—')} • ${when(c.createdAt)} • ${c.usedBy ? 'usado por ' + esc(u ? u.nick : c.usedEmail || 'alguém') : '<span class="good">livre</span>'}</small></div>
    ${c.usedBy ? '' : `<button class="p" data-sh="${esc(c.id)}">Enviar</button><button class="r" data-del="${esc(c.id)}">✕</button>`}</div>`; }).join('') : '<p class="hint">Nenhum código ainda.</p>';
  $$('[data-blk]').forEach(b => b.onclick = async () => { const u = users.find(x => x.uid === b.dataset.blk), block = b.dataset.b === '1';
    if (block && !await ask(`Bloquear ${u.nick}? Ele perde o acesso na hora.`)) return;
    ShiinAuth.admin.setBlocked(u.uid, block).then(() => toast(`${u.nick} ${block ? 'bloqueado' : 'liberado'}.`, 'ok')).catch(e => toast(e.message, 'err')); });
  $$('[data-sh]').forEach(b => b.onclick = () => shareCode(b.dataset.sh));
  $$('[data-del]').forEach(b => b.onclick = async () => { if (await ask(`Apagar o código ${b.dataset.del}?`)) ShiinAuth.admin.deleteCode(b.dataset.del).catch(e => toast(e.message, 'err')); });
}
function shareCode(code) {
  const text = `Seu código de acesso do Shiin: ${code}\nPC: https://github.com/shiin202/shiin/raw/updates/Shiin-Instalador.exe\nCelular: https://github.com/shiin202/shiin/raw/android/Shiin.apk`;
  if (navigator.share) navigator.share({ text }).catch(() => {}); else { navigator.clipboard && navigator.clipboard.writeText(text); toast('Copiado!', 'ok'); }
}
$('#openAdmin').onclick = () => {
  $('#adminPage').hidden = false;
  if (!adm.on) { adm.on = true;
    ShiinAuth.admin.watchUsers(l => { if (l) { adm.users = l; drawAdmin(); } });
    ShiinAuth.admin.watchCodes(l => { if (l) { adm.codes = l; drawAdmin(); } }); }
};
$('#closeAdmin').onclick = () => { $('#adminPage').hidden = true; };
$('#newCode').onclick = async () => {
  $('#newCode').disabled = true;
  try { const code = await ShiinAuth.admin.newCode($('#codeNote').value.trim()); $('#newCodeTxt').textContent = code; $('#newCodeBox').hidden = false; $('#codeNote').value = ''; toast('Código criado!', 'ok'); }
  catch (e) { toast('Erro: ' + e.message, 'err'); }
  $('#newCode').disabled = false;
};
$('#shareCode').onclick = () => shareCode($('#newCodeTxt').textContent);

ShiinAuth.onReady.push(() => { if (unF) unF(); unF = ShiinAuth.friends.watch(s => { const b = fs.incoming.length; fs = s; drawFriends(); if (s.incoming.length > b) toast(`👥 Pedido de amizade de ${s.incoming[s.incoming.length - 1].fromNick}`, 'ok'); }); });
document.addEventListener('shiin-auth', e => { $('#adminCard').hidden = e.detail.role !== 'admin'; });
ShiinAuth.onLock.push(() => { if (unF) unF(); unF = null; $('#adminCard').hidden = true; $('#adminPage').hidden = true; });
