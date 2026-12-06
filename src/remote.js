// ═════════ Shiin Remote — estilo AnyDesk (ID + aceitar), conexão direta P2P (WebRTC) ═════════
const PREFIX = 'shiin-v1-';
const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }] };
const CHUNK = 64 * 1024;
const fmtId = id => id.replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3');
const genId = () => String(Math.floor(100000000 + Math.random() * 899999999));

let peer, myId = localStorage.shiinId || genId(), idRetries = 0;
let pendingHost = null;
let pendingPromptCancel = null;
let resumeTok = null; // permite voltar sozinho se a conexão cair (sem pedir Aceitar de novo)
let host = null;    // sessão em que MEU PC está sendo acessado
let view = null;    // sessão em que EU estou acessando outro PC

// ───────── Conexão com o servidor de IDs ─────────
function netState(cls, txt) { const n = $('#netState'); n.className = 'net ' + cls; n.lastChild.textContent = txt; }
function heartbeat() { try { if (ShiinAuth.user && ShiinAuth.friends && peer && peer.open) ShiinAuth.friends.setPc(myId, window.myHost || 'PC').catch(() => {}); } catch {} }
setInterval(heartbeat, 2 * 60 * 1000);
window.connectTo = id => { go('remoto'); $('#remoteId').value = fmtId(id); connect(); };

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
  localStorage.shiinId = myId;
  $('#myId').textContent = fmtId(myId);
  peer = new Peer(PREFIX + myId, { config: ice, debug: 1 });
  peer.on('open', () => { idRetries = 0; localStorage.shiinIdOk = '1'; netState('on', 'Online — pronto para conexões'); heartbeat(); listenRings(); });
  peer.on('disconnected', () => { netState('', 'Reconectando…'); setTimeout(() => !peer.destroyed && peer.reconnect(), 2000); });
  peer.on('error', err => {
    if (err.type === 'unavailable-id') { // o servidor ainda segura o ID da sessão anterior: espera e tenta o MESMO ID
      peer.destroy(); netState('', 'Recuperando seu ID…'); idRetries++;
      if (!localStorage.shiinIdOk && idRetries > 3) { myId = genId(); idRetries = 0; }
      return setTimeout(startPeer, 5000);
    }
    if (err.type === 'peer-unavailable') { $('#connMsg').textContent = 'ID não encontrado ou o PC está offline.'; toast('Esse ID não está online.', 'err'); $('#connectBtn').disabled = false; return; }
    if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) { netState('off', 'Sem internet — tentando de novo…'); setTimeout(() => { if (peer.destroyed || peer.disconnected) { peer.destroy(); startPeer(); } }, 4000); }
    console.warn(err);
  });
  peer.on('connection', c => {
    if (c.metadata && c.metadata.reverse && view && !view.accepted && c.peer === view.conn.peer) {
      const v0 = view, old = v0.conn; v0.conn = c; v0.reverse = true; try { old.close(); } catch {}
      $('#connMsg').textContent = 'O outro PC ligou de volta! Conectando…';
      attachViewer(c, v0);
      if (c.open) c.emit && c.emit('open');
      return;
    }
    onIncoming(c);
  });
  peer.on('call', call => {
    if (host && call.peer === host.conn.peer && call.metadata && call.metadata.screen && !host.call) {
      call.answer(host.stream, { sdpTransform: preferH264 }); host.call = call; { const hh = host; setTimeout(() => checkRelay(hh), 4000); }
      call.on('close', () => host && host.call === call && endHost('Conexão caiu — esperando o outro PC voltar…', true));
      const cur = host; setTimeout(() => { if (host === cur && cur.quality) setQuality(cur.quality.bitrate, cur.quality.scale, cur.quality.fps); }, 1500);
      return;
    }
    if (view && call.peer === view.conn.peer) {
      call.answer();
      const v1 = view; v1.call = call;
      call.on('stream', s => { if (view === v1) { $('#vVideo').srcObject = s; lowLatency(call); } });
      call.on('close', () => { if (view === v1 && v1.call === call && v1.accepted) dropped(v1); });
    } else call.close();
  });
}
ShiinAuth.onReady.push(() => { if (!peer || peer.destroyed) startPeer(); });
ShiinAuth.onLock.push(() => { try { ringUnsub && ringUnsub(); } catch {} ringUnsub = null; if (pendingHost) { if (pendingPromptCancel) pendingPromptCancel(pendingHost); try { pendingHost.close(); } catch {} pendingHost = null; } try { endHost('Sessão encerrada.'); } catch {} try { closeView(); } catch {} try { peer && peer.destroy(); } catch {} netState('off', 'Faça login para usar'); });
$('#copyId').onclick = () => { shiin.copy(myId); toast('ID copiado!', 'ok'); };

// ═════════ LADO DE QUEM É ACESSADO (host) ═════════
function onIncoming(conn) {
  // canal só de imagens (modo compatível): aceito apenas de quem já está na sessão
  if (conn.metadata && conn.metadata.frames) {
    conn.on('open', () => { if (host && host.conn.peer === conn.peer) { host.fconn = conn; } else conn.close(); });
    conn.on('data', d => { if (d && d.t === 'jack' && host && host.fconn === conn && host.fb) { host.fb.inFlight = Math.max(0, host.fb.inFlight - 1); host.fb.rtt = performance.now() - (d.ts || host.fb.sentAt); } });
    conn.on('close', () => { if (host && host.fconn === conn) host.fconn = null; });
    return;
  }
  const who = fmtId(String(conn.peer).replace(PREFIX, ''));
  log(`📡 Pedido de conexão chegando de ${who}…`);
  toast(`📡 Alguém está tentando conectar no seu PC…`);
  const openTimer = setTimeout(() => { if (!conn.open) { log(`⚠️ A conexão de ${who} não completou: a internet de um dos lados bloqueou.`); toast('A conexão não completou: a rede bloqueou.', 'err'); } }, 15000);
  conn.on('open', () => clearTimeout(openTimer));
  conn.on('data', d => {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'hello') {
      conn.shiinV = +d.v || 1;
      const nm = String(d.name || 'Alguém').slice(0, 40);
      if (d.resume) {
        if (host && host.tok === d.resume && host.conn.peer === conn.peer) endHost(null, true, true); // sessão antiga ainda pendurada
        if (resumeTok && resumeTok.tok === d.resume && resumeTok.peer === conn.peer && Date.now() < resumeTok.until && !host && !pendingHost) {
          const tok = resumeTok.tok; resumeTok = null; pendingHost = conn;
          log(`🔄 ${nm} reconectou automaticamente.`);
          return acceptHost(conn, nm, false, tok);
        }
      }
      // O mesmo aparelho voltou (ex.: fechou e abriu o app): troca a sessão velha pela nova em vez de dizer "ocupado".
      if (host && host.conn !== conn && host.conn.peer === conn.peer) endHost(null, false, true);
      if (pendingHost && pendingHost !== conn && pendingHost.peer === conn.peer) { try { pendingHost.close(); } catch {} pendingHost = null; $('#reqModal').hidden = true; }
      if (host || pendingHost || $('#reqModal').hidden === false) { conn.send({ t: 'busy' }); return setTimeout(() => conn.close(), 500); }
      pendingHost = conn;
      const name = String(d.name || 'Alguém').slice(0, 40);
      if (d.pass) {
        shiin.unattCheck(String(d.pass)).then(r => {
          if (pendingHost !== conn || !conn.open) return;
          if (r.ok) return acceptHost(conn, name, true);
          pendingHost = null;
          conn.send({ t: 'rejected', why: r.why === 'bloqueado' ? 'Muitas tentativas. Espere 5 minutos.' : r.why === 'desligado' ? 'Acesso sem supervisão está desligado nesse PC.' : 'Senha incorreta.' });
          setTimeout(() => conn.close(), 500);
        });
      } else askPermission(conn, name);
    } else if (host && host.conn === conn) { host.lastSeen = performance.now(); hostData(d); }
  });
  conn.on('close', () => { if (pendingHost === conn) { pendingHost = null; if (pendingPromptCancel) pendingPromptCancel(conn); } if (host && host.conn === conn) endHost('Conexão caiu — esperando o outro PC voltar…', true); });
}

function askPermission(conn, name) {
  $('#reqName').textContent = name; $('#reqId').textContent = fmtId(conn.peer.replace(PREFIX, ''));
  $('#reqModal').hidden = false; go('remoto');
  try { shiin.remoteRequest(name); } catch {}
  const bar = $('#reqBar'); bar.style.transition = 'none'; bar.style.width = '100%';
  requestAnimationFrame(() => { bar.style.transition = 'width 30s linear'; bar.style.width = '0%'; });
  try { new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAABErAAABAAgAZGF0YQAAAAA=').play(); } catch {}
  let settled = false;
  const timeout = setTimeout(() => decide(false), 30000);
  const decide = (ok, closed = false) => {
    if (settled) return;
    settled = true; clearTimeout(timeout); $('#reqModal').hidden = true;
    $('#reqYes').onclick = $('#reqNo').onclick = null;
    pendingPromptCancel = null;
    if (ok && pendingHost === conn && conn.open) acceptHost(conn, name);
    else { if (pendingHost === conn) pendingHost = null; if (!closed) { try { conn.send({ t: 'rejected' }); } catch {} setTimeout(() => conn.close(), 500); } }
  };
  pendingPromptCancel = candidate => { if (candidate === conn) decide(false, true); };
  $('#reqYes').onclick = () => decide(true);
  $('#reqNo').onclick = () => decide(false);
}

async function acceptHost(conn, name, unattended, resumeWith) {
  try {
    if (pendingHost !== conn || !conn.open) return;
    const src = await shiin.screenSource();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: src.id, minWidth: src.width, minHeight: src.height, maxWidth: src.width, maxHeight: src.height, maxFrameRate: 60 } } });
    if (pendingHost !== conn || !conn.open) { stream.getTracks().forEach(t => t.stop()); return; }
    pendingHost = null;
    stream.getVideoTracks()[0].contentHint = 'detail';
    host = { conn, name, stream, call: null, tok: resumeWith || (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()) };
    host.lastSeen = performance.now();
    beginHostWatchdog(host);
    const startCall = () => { if (!host || host.conn !== conn || host.call) return; const c = peer.call(conn.peer, stream, { sdpTransform: preferH264 }); host.call = c; { const hh = host; setTimeout(() => checkRelay(hh), 4000); } c.on('close', () => host && host.call === c && endHost('Conexão caiu — esperando o outro PC voltar…', true)); };
    if (conn.reverse) startCall();
    else if ((conn.shiinV || 1) >= 2) setTimeout(startCall, 6000); // visualizador novo chama; se não chamar em 6 s, chama daqui
    else startCall();
    // Reaplica a preferência recebida se o transmissor ainda estiver iniciando.
    host.quality = { bitrate: 25_000_000, scale: 1, fps: 60 }; // padrão: resolução real da tela, alta qualidade
    const current = host;
    setTimeout(() => { if (host === current) setQuality(current.quality.bitrate, current.quality.scale, current.quality.fps); }, 1500);
    conn.send({ t: 'accepted', name: window.myHost || 'PC', control: $('#allowCtl').checked, w: src.width, h: src.height, tok: host.tok });
    shiin.tweaks().then(list => { if (host && host.conn === conn && conn.open) conn.send({ t: 'tweaks', list }); }).catch(() => { if (host && host.conn === conn && conn.open) conn.send({ t: 'tweaks', list: [] }); });
    if (unattended) log(`🔐 Acesso sem supervisão: ${name} entrou com a senha`);
    shiin.overlay({ name });
    $('#hostPanel').hidden = false; $('#hostWho').textContent = name;
    $('#tbStatus').textContent = `${name} conectado`;
    toast(resumeWith ? `${name} reconectou` : `${name} está conectado ao seu PC`, 'ok');
  } catch (e) {
    if (pendingHost === conn) pendingHost = null;
    toast('Não foi possível capturar a tela: ' + e.message, 'err');
    conn.send({ t: 'rejected', why: 'erro de captura' }); conn.close();
  }
}

$('#allowCtl').onchange = () => host && host.conn.send({ t: 'control', on: $('#allowCtl').checked });

function hostData(d) {
  switch (d.t) {
    case 'm': if ($('#allowCtl').checked) shiin.input(`M ${d.x.toFixed(5)} ${d.y.toFixed(5)}`); break;
    case 'md': if ($('#allowCtl').checked) shiin.input(`D ${d.b}`); break;
    case 'mu': if ($('#allowCtl').checked) shiin.input(`U ${d.b}`); break;
    case 'w': if ($('#allowCtl').checked) shiin.input(`W ${d.d}`); break;
    case 'k': if ($('#allowCtl').checked) shiin.input(`K ${d.vk} ${d.up ? 'u' : 'd'} ${d.e ? 'e' : 'n'}`); break;
    case 'txt': if ($('#allowCtl').checked && d.s) shiin.input('T ' + btoa(unescape(encodeURIComponent(String(d.s).slice(0, 64))))); break;
    case 'rm': if ($('#allowCtl').checked) shiin.input(`R ${Math.round(d.dx)} ${Math.round(d.dy)}`); break;
    case 'q': setQuality(d.bitrate, d.scale, d.fps); break;
    case 'tweak': if ($('#allowCtl').checked && typeof runTweak === 'function') remoteTweak(d.id, d.mode); break;
    case 'fallback': startFallback(); break;
    case 'jack': if (host && host.fb) { host.fb.inFlight = Math.max(0, host.fb.inFlight - 1); host.fb.rtt = performance.now() - (d.ts || host.fb.sentAt); } break;
    case 'ping': host.conn.send({ t: 'pong', ts: d.ts }); break;
    case 'bye': endHost('A sessão foi encerrada.'); break;
    default: fileData(d);
  }
}

// Prefere H.264 no vídeo: no Windows ele é codificado pela placa de vídeo (bem mais rápido e leve que o VP8
// feito pelo processador). Se o outro lado não tiver H.264, continua no codec que tinha.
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

// Se a imagem estiver passando por uma ponte (TURN), limita a 8 Mbps para a cota grátis durar.
async function checkRelay(h) {
  if (host !== h || !h.call) return;
  try {
    const st = await h.call.peerConnection.getStats(); let pair = null; const cands = {};
    st.forEach(r => { if (r.type === 'local-candidate' || r.type === 'remote-candidate') cands[r.id] = r.candidateType; if (r.type === 'transport' && r.selectedCandidatePairId) pair = st.get(r.selectedCandidatePairId); });
    if (!pair) st.forEach(r => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r; });
    const relay = !!pair && (cands[pair.localCandidateId] === 'relay' || cands[pair.remoteCandidateId] === 'relay');
    if (relay !== !!h.relay) { h.relay = relay; if (h.quality) setQuality(h.quality.bitrate, h.quality.scale, h.quality.fps); if (relay) log('🌉 Conexão passando pela ponte (rede bloqueou o caminho direto).'); }
  } catch {}
  setTimeout(() => checkRelay(h), 10000);
}
function setQuality(bitrate, scale, fps) {
  if (!host) return;
  host.quality = { bitrate, scale, fps };
  try { host.call.peerConnection.getSenders().forEach(s => { if (s.track && s.track.kind === 'video') { const p = s.getParameters(); p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
    p.encodings[0].maxBitrate = Math.min(host.relay ? 8e6 : 40e6, Math.max(3e5, +bitrate || 25e6)); p.encodings[0].scaleResolutionDownBy = Math.min(4, Math.max(1, +scale || 1)); p.encodings[0].maxFramerate = Math.min(60, Math.max(10, +fps || 60)); p.encodings[0].priority = 'high'; p.encodings[0].networkPriority = 'high'; p.degradationPreference = 'balanced'; s.setParameters(p).catch(() => {}); } }); } catch {}
}
async function remoteTweak(id, mode) {
  const h = host; if (!h) return;
  let r;
  try { r = await runTweak(id, mode === 'undo' ? 'undo' : 'apply'); } catch { r = { ok: false }; }
  const t = TW.find(x => x.id === id);
  try { h.conn.send({ t: 'tdone', id, ok: r && r.ok, applied: t ? t.applied : false }); } catch {}
}
shiin.onLog(d => { if (host && host.conn.open) try { host.conn.send({ t: 'tlog', line: d.line }); } catch {} });

// Modo compatível: quando o vídeo direto não passa (redes que bloqueiam), manda a tela
// como imagens JPEG pelo canal de dados, que já está funcionando.
async function startFallback() {
  if (!host || host.fb) return;
  const h = host, v = document.createElement('video'), c = document.createElement('canvas'), ctx = c.getContext('2d');
  v.muted = true; v.srcObject = h.stream;
  try { await v.play(); } catch {}
  h.fb = { inFlight: 0, sentAt: 0, rtt: 100, q: 0.55, scale: 0.7, stop: false };
  log('🛰️ Modo compatível ligado: a tela vai por outro caminho porque a rede bloqueou o vídeo direto.');
  while (host === h && !h.fb.stop) {
    const fb = h.fb, out = h.fconn && h.fconn.open ? h.fconn : h.conn, ch = out.dataChannel;
    if (!h.conn.open) break;
    if (fb.inFlight >= 3 && performance.now() - fb.sentAt < 1500) { await new Promise(r => setTimeout(r, 5)); continue; }
    if (fb.inFlight >= 3) fb.inFlight = 0;
    if (ch && ch.bufferedAmount > 600 * 1024) { await new Promise(r => setTimeout(r, 10)); continue; }
    // ajusta qualidade conforme a velocidade da rede
    if (fb.rtt > 300) { fb.scale = Math.max(0.45, fb.scale - 0.08); fb.q = Math.max(0.4, fb.q - 0.04); }
    else if (fb.rtt < 110) { fb.scale = Math.min(1, fb.scale + 0.03); fb.q = Math.min(0.8, fb.q + 0.02); }
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!vw) { await new Promise(r => setTimeout(r, 100)); continue; }
    const max = Math.min(1, 1920 / vw) * fb.scale;
    c.width = Math.round(vw * max); c.height = Math.round(vh * max);
    ctx.drawImage(v, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', fb.q));
    if (!blob || host !== h) break;
    const buf = await blob.arrayBuffer();
    fb.inFlight++; fb.sentAt = performance.now();
    try { out.send({ t: 'jf', d: buf, w: c.width, h: c.height, ts: fb.sentAt }); } catch { break; }
  }
  try { v.srcObject = null; } catch {}
}

// Encerra sessão que ficou sem mensagens; somente token válido permite retomada.
function beginHostWatchdog(h) {
  h.watchdog = setInterval(() => {
    if (host !== h) { clearInterval(h.watchdog); return; }
    if (performance.now() - h.lastSeen > 8000) endHost('Conexão interrompida — aguardando reconexão.', true);
  }, 1000);
}

function endHost(msg, resumable, quiet) {
  if (!host) return;
  const h = host; host = null;
  clearInterval(h.watchdog);
  resumeTok = resumable ? { tok: h.tok, peer: h.conn.peer, name: h.name, until: Date.now() + 120000 } : null;
  if (h.fb) h.fb.stop = true;
  try { h.fconn && h.fconn.close(); } catch {}
  if (!resumable) try { h.conn.send({ t: 'bye' }); } catch {}
  setTimeout(() => { try { h.conn.close(); } catch {} }, 300);
  try { h.call.close(); } catch {}
  h.stream.getTracks().forEach(t => t.stop());
  shiin.overlay(null); shiin.stopInput();
  $('#hostPanel').hidden = true; $('#tbStatus').textContent = 'Sistema pronto';
  if (!quiet) toast(msg || 'Sessão encerrada.');
}
$('#remoteClear').onclick = () => {
  resumeTok = null;
  if (pendingHost) { const pending = pendingHost; pendingHost = null; if (pendingPromptCancel) pendingPromptCancel(pending); try { pending.close(); } catch {} }
  if (host) endHost('Você encerrou o acesso ao seu PC.');
  else toast('Pedidos e sessões presas foram limpos.');
};
$('#hostEnd').onclick = () => endHost('Você encerrou a sessão.');
shiin.onForceEnd(() => endHost('Você encerrou a sessão.'));
$('#hostSend').onclick = () => host && sendFiles(host.conn);

// ═════════ LADO DE QUEM ACESSA (viewer) ═════════
const recent = () => JSON.parse(localStorage.shiinRecent || '[]');
function drawRecent() { $('#recent').innerHTML = recent().map(r => `<button data-id="${r}">${fmtId(r)}</button>`).join(''); $$('#recent button').forEach(b => b.onclick = () => { $('#remoteId').value = fmtId(b.dataset.id); connect(); }); }
drawRecent();
$('#remoteId').oninput = e => { const v = e.target.value.replace(/\D/g, '').slice(0, 9); e.target.value = fmtId(v).trim(); };
$('#remoteId').onkeydown = e => { if (e.key === 'Enter') connect(); };
$('#connectBtn').onclick = connect;

function connect() {
  const id = $('#remoteId').value.replace(/\D/g, '');
  if (id.length !== 9) return toast('O ID tem 9 números.', 'err');
  if (id === myId) return toast('Esse é o seu próprio ID 😅', 'err');
  if (view) return;
  $('#connectBtn').disabled = true; $('#connMsg').textContent = 'Chamando… aguardando o outro PC aceitar.';
  const conn = peer.connect(PREFIX + id, { reliable: true });
  view = { conn, id, control: true, pass: $('#remotePass').value || undefined };
  const v0 = view;
  v0.giveUp = setTimeout(() => { if (view === v0 && !v0.accepted) { const opened = v0.conn.open; closeView(); $('#connMsg').textContent = opened ? 'O outro PC não respondeu (ninguém aceitou).' : 'Não deu para alcançar o outro PC: a internet bloqueou nos dois sentidos.'; } }, 45000);
  // se a conexão não abrir, pede para o outro PC ligar de volta (sentido que a rede deixa passar)
  setTimeout(() => { if (view === v0 && !v0.conn.open) { $('#connMsg').textContent = 'A rede bloqueou este sentido… pedindo para o outro PC ligar de volta.'; ringHost(id); } }, 6000);
  attachViewer(conn, v0);
}

// Liga os eventos de visualizador numa conexão (normal ou de "ligar de volta").
function attachViewer(conn, v0) {
  const id = v0.id;
  conn.on('open', () => {
    if (view !== v0 || v0.conn !== conn) return;
    $('#connMsg').textContent = 'Conectado! Aguardando o outro PC aceitar…';
    conn.send({ t: 'hello', v: 2, name: (ShiinAuth.user && ShiinAuth.user.nick) || window.myHost || 'PC', pass: v0.pass, client: 'pc', resume: v0.tok || undefined });
  });
  conn.on('data', d => {
    if (view !== v0 || v0.conn !== conn || !d) return;
    if (d.t === 'accepted') { clearTimeout(v0.giveUp); const wasResume = v0.resuming; v0.resuming = false; v0.lastPong = performance.now(); if (d.tok) v0.tok = d.tok; view.accepted = true; view.control = d.control; openViewer(d.name); if (wasResume) toast('Reconectado!', 'ok'); if (!v0.reverse) requestScreen(view); localStorage.shiinRecent = JSON.stringify([id, ...recent().filter(x => x !== id)].slice(0, 5)); drawRecent(); }
    else if (d.t === 'rejected') { clearTimeout(v0.giveUp); toast(d.why || 'O outro PC recusou o acesso.', 'err'); $('#connMsg').textContent = d.why || 'Acesso recusado.'; closeView(true); }
    else if (d.t === 'tweaks' || d.t === 'tlog' || d.t === 'tdone') { /* usado pelo app do celular */ }
    else if (d.t === 'busy') { clearTimeout(v0.giveUp); toast('Esse PC já está em outra sessão.', 'err'); closeView(true); }
    else if (d.t === 'control') { view.control = d.on; toast(d.on ? 'Controle liberado' : 'O outro PC deixou só visualização'); }
    else if (d.t === 'pong') v0.lastPong = performance.now(), $('#vPing').textContent = `${Math.round(performance.now() - d.ts)} ms${view.fb ? ' • modo compatível' : ''}`;
    else if (d.t === 'jf') showJpegFrame(d);
    else if (d.t === 'bye') { toast('O outro PC encerrou a sessão.'); closeView(true); }
    else fileData(d);
  });
  conn.on('close', () => { if (view === v0 && v0.conn === conn) { if (v0.accepted || v0.resuming) dropped(v0); else closeView(true); } });
  conn.on('error', () => { if (view === v0 && v0.conn === conn && v0.accepted) { toast('Falha na conexão.', 'err'); closeView(true); } });
}

// ───── "Ligar de volta": quando a rede bloqueia um sentido ─────
function ringHost(hostId) {
  try {
    if (!ShiinAuth.user || !window.firebase) return;
    firebase.firestore().doc(`rings/${hostId}_${myId}`).set({ to: hostId, from: myId, fromUid: ShiinAuth.user.uid, nick: ShiinAuth.user.nick, at: firebase.firestore.FieldValue.serverTimestamp() }).catch(e => console.warn('ring', e));
  } catch {}
}
// O host escuta pedidos de "ligar de volta" para o próprio ID.
let ringUnsub = null;
function listenRings() {
  try {
    if (ringUnsub || !ShiinAuth.user || !window.firebase) return;
    ringUnsub = firebase.firestore().collection('rings').where('to', '==', myId).onSnapshot(snap => {
      snap.docChanges().forEach(ch => {
        if (ch.type !== 'added') return;
        const r = ch.doc.data(); ch.doc.ref.delete().catch(() => {});
        const at = r.at && r.at.toMillis ? r.at.toMillis() : Date.now();
        if (Date.now() - at > 60000 || !/^[a-z0-9]{6,20}$/i.test(String(r.from || ''))) return;
        log(`🔁 ${r.nick || 'Alguém'} não conseguiu chegar até aqui; ligando de volta…`);
        const c = peer.connect(PREFIX + r.from, { reliable: true, metadata: { reverse: true } });
        c.reverse = true; onIncoming(c);
      });
    }, () => { ringUnsub = null; });
  } catch {}
}

function openViewer(name) {
  $('#viewer').hidden = false; $('#vWait').hidden = false;
  $('#vInfo').textContent = `${name} • ${fmtId(view.id)}`;
  $('#connMsg').textContent = ''; $('#connectBtn').disabled = false;
  const v0 = view;
  v0.lastPong = performance.now();
  v0.pinger = setInterval(() => {
    if (view !== v0) return;
    if (v0.accepted && performance.now() - v0.lastPong > 9000) return dropped(v0); // travou: reconecta
    if (v0.conn.open) v0.conn.send({ t: 'ping', ts: performance.now() });
  }, 2000);
  // se em 7 s nenhum quadro de vídeo chegar, liga o modo compatível
  v0.watch = setTimeout(async () => { if (view === v0 && !(await videoFlowing(v0))) startViewerFallback(); }, 7000);
  const vv = $('#vVideo'); vv.onplaying = () => { if (view === v0 && !v0.fb) $('#vWait').hidden = true; };
}

// Latência mínima: sem buffer de espera no vídeo recebido.
function lowLatency(call) {
  try { call.peerConnection.getReceivers().forEach(r => { try { r.playoutDelayHint = 0; } catch {} try { r.jitterBufferTarget = 0; } catch {} }); } catch {}
}
// Pede o vídeo no mesmo sentido da conexão que já funcionou (evita bloqueio de rede).
function requestScreen(v) {
  try {
    const c = document.createElement('canvas'); c.width = 2; c.height = 2; c.getContext('2d').fillRect(0, 0, 2, 2);
    const dummy = c.captureStream(1);
    const call = peer.call(v.conn.peer, dummy, { metadata: { screen: true }, sdpTransform: preferH264 });
    v.call = call;
    call.on('stream', s => { if (view === v) { $('#vVideo').srcObject = s; lowLatency(call); } });
    call.on('close', () => { if (view === v && v.call === call && v.accepted) dropped(v); });
  } catch {}
}

async function videoFlowing(v) {
  try {
    if (!v.call) return false;
    const st = await v.call.peerConnection.getStats(); let f = 0;
    st.forEach(r => { if (r.type === 'inbound-rtp' && (r.kind === 'video' || r.mediaType === 'video')) f = r.framesDecoded || 0; });
    return f > 0;
  } catch { return false; }
}
function startViewerFallback() {
  if (!view || view.fb) return;
  view.fb = true;
  $('#vWait').hidden = true; $('#vCanvas').hidden = false;
  const v0 = view;
  try {
    const fc = peer.connect(v0.conn.peer, { reliable: true, metadata: { frames: true } });
    v0.fconn = fc;
    fc.on('data', d => { if (d && d.t === 'jf' && view === v0) showJpegFrame(d); });
    fc.on('open', () => v0.conn.send({ t: 'fallback' }));
    setTimeout(() => { if (view === v0 && !fc.open) v0.conn.send({ t: 'fallback' }); }, 4000); // se o canal extra falhar, usa o principal
  } catch { v0.conn.send({ t: 'fallback' }); }
  toast('Rede bloqueou o vídeo direto: usando o modo compatível.', 'ok');
}
let drawing = false;
async function showJpegFrame(d) {
  if (!view) return;
  if (!view.fb) startViewerFallback();
  const ack = () => { try { const c = view.fconn && view.fconn.open ? view.fconn : view.conn; c.send({ t: 'jack', ts: d.ts }); } catch {} };
  if (drawing) { ack(); return; }
  drawing = true;
  try {
    const bmp = await createImageBitmap(new Blob([d.d], { type: 'image/jpeg' }));
    const c = $('#vCanvas'); if (c.width !== bmp.width || c.height !== bmp.height) { c.width = bmp.width; c.height = bmp.height; }
    c.getContext('2d').drawImage(bmp, 0, 0); bmp.close && bmp.close();
  } catch {}
  drawing = false;
  if (view) ack();
}

// Conexão caiu no meio: reconecta sozinho (até 2 minutos), sem pedir Aceitar de novo.
function dropped(v0) {
  if (view !== v0 || v0.resuming) return;
  if (!v0.tok) return closeView(true);
  v0.resuming = true; v0.accepted = false; releaseAll();
  clearInterval(v0.pinger); clearTimeout(v0.watch);
  try { v0.fconn && v0.fconn.close(); } catch {} v0.fconn = null; v0.fb = false; $('#vCanvas').hidden = true;
  try { v0.call && v0.call.close(); } catch {} v0.call = null;
  const old = v0.conn; v0.conn = { peer: old.peer, open: false, send() {}, close() {} }; try { old.close(); } catch {}
  $('#vWait').hidden = false; $('#vWait').lastChild.textContent = 'Conexão caiu… reconectando';
  $('#vPing').textContent = 'reconectando…';
  const t0 = Date.now();
  const attempt = () => {
    if (view !== v0 || !v0.resuming) return;
    if (Date.now() - t0 > 120000) { closeView(true); toast('Não deu para reconectar.', 'err'); return; }
    if (!peer || peer.disconnected || peer.destroyed || !peer.open) return setTimeout(attempt, 2000);
    v0.reverse = false;
    const c = peer.connect(PREFIX + v0.id, { reliable: true }); v0.conn = c; attachViewer(c, v0);
    setTimeout(() => { if (view === v0 && v0.resuming && v0.conn === c && !c.open) ringHost(v0.id); }, 5000);
    setTimeout(() => { if (view === v0 && v0.resuming && v0.conn === c) { v0.conn = { peer: c.peer, open: false, send() {}, close() {} }; try { c.close(); } catch {} attempt(); } }, 14000);
  };
  setTimeout(attempt, 800);
}

function closeView(silent) {
  if (!view) return;
  releaseAll();
  const v = view; view = null;
  v.resuming = false; clearInterval(v.pinger); clearTimeout(v.watch); clearTimeout(v.giveUp); try { v.fconn && v.fconn.close(); } catch {}
  $('#vCanvas').hidden = true;
  if (!silent) try { v.conn.send({ t: 'bye' }); } catch {}
  setTimeout(() => { try { v.conn.close(); } catch {} try { v.call && v.call.close(); } catch {} }, 300);
  $('#vVideo').srcObject = null; $('#viewer').hidden = true; $('#vWait').lastChild.textContent = 'Recebendo a tela…';
  $('#connectBtn').disabled = false;
  if (document.fullscreenElement) document.exitFullscreen();
}
$('#vEnd').onclick = () => { closeView(); toast('Sessão encerrada.'); };
$('#vFull').onclick = () => document.fullscreenElement ? document.exitFullscreen() : $('#viewer').requestFullscreen();
$('#vSend').onclick = () => view && sendFiles(view.conn);

// captura de mouse/teclado no visualizador
const vid = $('#vVideo');
function norm(e) {
  const fb = view && view.fb, el = fb ? $('#vCanvas') : vid;
  const r = el.getBoundingClientRect(), vw = (fb ? el.width : vid.videoWidth) || 16, vh = (fb ? el.height : vid.videoHeight) || 9;
  const s = Math.min(r.width / vw, r.height / vh), w = vw * s, h = vh * s, ox = r.left + (r.width - w) / 2, oy = r.top + (r.height - h) / 2;
  return { x: Math.min(1, Math.max(0, (e.clientX - ox) / w)), y: Math.min(1, Math.max(0, (e.clientY - oy) / h)) };
}
const can = () => view && view.accepted && view.control && view.conn.open;
let lastMove = 0;
// Movimento do mouse: no máximo 1 envio a cada ~8 ms, mas o ÚLTIMO ponto sempre chega (o cursor não para antes do lugar).
let moveTail = null;
vid.addEventListener('mousemove', e => {
  if (!can()) return;
  const p = norm(e), n = performance.now();
  clearTimeout(moveTail);
  if (n - lastMove >= 8) { lastMove = n; view.conn.send({ t: 'm', x: p.x, y: p.y }); }
  else moveTail = setTimeout(() => { if (can()) { lastMove = performance.now(); view.conn.send({ t: 'm', x: p.x, y: p.y }); } }, 8 - (n - lastMove));
});
vid.addEventListener('mousedown', e => { if (!can()) return; vid.focus(); const p = norm(e); view.conn.send({ t: 'm', x: p.x, y: p.y }); view.conn.send({ t: 'md', b: e.button }); e.preventDefault(); });
vid.addEventListener('mouseup', e => { if (can()) view.conn.send({ t: 'mu', b: e.button }); e.preventDefault(); });
vid.addEventListener('contextmenu', e => e.preventDefault());
vid.addEventListener('wheel', e => { if (can()) view.conn.send({ t: 'w', d: -Math.sign(e.deltaY) * 120 }); e.preventDefault(); }, { passive: false });

const VK = { Backspace: 8, Tab: 9, Enter: 13, ShiftLeft: 0xA0, ShiftRight: 0xA1, ControlLeft: 0xA2, ControlRight: [0xA3, 1], AltLeft: 0xA4, AltRight: [0xA5, 1], Pause: 19, CapsLock: 20, Escape: 27, Space: 32,
  PageUp: [33, 1], PageDown: [34, 1], End: [35, 1], Home: [36, 1], ArrowLeft: [37, 1], ArrowUp: [38, 1], ArrowRight: [39, 1], ArrowDown: [40, 1], PrintScreen: 44, Insert: [45, 1], Delete: [46, 1],
  MetaLeft: [91, 1], MetaRight: [92, 1], ContextMenu: [93, 1], NumpadMultiply: 106, NumpadAdd: 107, NumpadSubtract: 109, NumpadDecimal: 110, NumpadDivide: [111, 1], NumpadEnter: [13, 1], NumpadComma: 0xC2,
  NumLock: 144, ScrollLock: 145, Semicolon: 0xBA, Equal: 0xBB, Comma: 0xBC, Minus: 0xBD, Period: 0xBE, Slash: 0xBF, Backquote: 0xC0, BracketLeft: 0xDB, Backslash: 0xDC, BracketRight: 0xDD, Quote: 0xDE, IntlBackslash: 0xE2, IntlRo: 0xC1 };
function vkOf(code) {
  let m;
  if ((m = code.match(/^Key([A-Z])$/))) return [m[1].charCodeAt(0), 0];
  if ((m = code.match(/^Digit(\d)$/))) return [48 + +m[1], 0];
  if ((m = code.match(/^Numpad(\d)$/))) return [96 + +m[1], 0];
  if ((m = code.match(/^F(\d{1,2})$/))) return [111 + +m[1], 0];
  const v = VK[code]; if (v == null) return null;
  return Array.isArray(v) ? v : [v, 0];
}
const keysDown = new Map(); // code -> [vk, ext]
const plainChar = e => e.key && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey;
function key(e, up) {
  if ($('#viewer').hidden || !can()) return;
  e.preventDefault(); e.stopPropagation();
  if (up) { // solta só o que foi apertado como tecla
    const k = keysDown.get(e.code); if (k) { keysDown.delete(e.code); view.conn.send({ t: 'k', vk: k[0], e: k[1], up: true }); }
    return;
  }
  if (e.key === 'Dead' || e.key === 'Process') return;            // acento: o caractere vem na próxima tecla
  if (plainChar(e)) { view.conn.send({ t: 'txt', s: e.key }); return; } // letras, números, ç, á, símbolos
  const v = vkOf(e.code); if (!v) return;
  keysDown.set(e.code, v);
  view.conn.send({ t: 'k', vk: v[0], e: v[1], up: false });
}
function releaseAll() { if (!view || !view.conn.open) return keysDown.clear(); keysDown.forEach(v => view.conn.send({ t: 'k', vk: v[0], e: v[1], up: true })); keysDown.clear(); }
addEventListener('keydown', e => key(e, false), true);
addEventListener('keyup', e => key(e, true), true);
addEventListener('blur', releaseAll);

// ═════════ Transferência de arquivos (nos dois sentidos) ═════════
const xferEls = {};
function xferRow(id, name, dir) {
  const box = $('#xfers'); if (box.querySelector('.muted')) box.innerHTML = '';
  const r = document.createElement('div'); r.className = 'x';
  r.innerHTML = `<span>${dir === 'up' ? '📤' : '📥'}</span><span class="n"></span><div class="bar"><i></i></div><span class="pc">0%</span>`;
  r.querySelector('.n').textContent = name; box.prepend(r); xferEls[id] = r; return r;
}
function xferProg(id, p) { const r = xferEls[id]; if (!r) return; r.querySelector('i').style.width = p + '%'; r.querySelector('.pc').textContent = p + '%'; }

async function sendFiles(conn) {
  const files = await shiin.pickFiles();
  for (const f of files) {
    const id = Math.random().toString(36).slice(2);
    xferRow(id, f.name, 'up'); toast(`Enviando ${f.name}…`);
    conn.send({ t: 'fstart', id, name: f.name, size: f.size });
    for (let pos = 0; pos < f.size; pos += CHUNK) {
      const buf = await shiin.readFile(f.path, pos, Math.min(CHUNK, f.size - pos));
      while (conn.dataChannel && conn.dataChannel.bufferedAmount > 8 * 1024 * 1024) await new Promise(r => setTimeout(r, 30));
      conn.send({ t: 'fchunk', id, data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) });
      xferProg(id, Math.round((pos + buf.byteLength) / f.size * 100));
    }
    conn.send({ t: 'fend', id });
    if (f.size === 0) xferProg(id, 100);
  }
}

const recv = {};
function fileData(d) {
  if (d.t === 'fstart') { xferRow(d.id, d.name, 'down'); recv[d.id] = { size: d.size, got: 0, name: d.name, p: shiin.fileOpen(d.id, d.name) }; }
  else if (d.t === 'fchunk' && recv[d.id]) {
    const r = recv[d.id], data = d.data; r.got += data.byteLength;
    r.p = r.p.then(() => shiin.fileChunk(d.id, data));
    xferProg(d.id, r.size ? Math.round(r.got / r.size * 100) : 100);
  } else if (d.t === 'fend' && recv[d.id]) {
    const r = recv[d.id]; delete recv[d.id];
    r.p.then(() => shiin.fileClose(d.id)).then(() => { xferProg(d.id, 100); toast(`📥 Recebido: ${r.name}`, 'ok'); });
  }
}


// ═════════ Configuração: acesso sem supervisão ═════════
(async () => {
  const st = await shiin.unattGet();
  $('#unattOn').checked = st.enabled; $('#autoOn').checked = st.autostart;
  $('#unattPassInfo').textContent = st.hasPass ? 'Senha criada ✔' : 'Nenhuma senha criada ainda';
  $('#unattSave').onclick = async () => {
    const p = $('#unattPass').value;
    if (!p) return toast('Digite a nova senha.', 'err');
    const r = await shiin.unattSet($('#unattOn').checked, p);
    if (!r.ok) return toast(r.msg, 'err');
    $('#unattPass').value = ''; $('#unattPassInfo').textContent = 'Senha criada ✔'; toast('Senha salva!', 'ok');
  };
  $('#unattOn').onchange = async e => {
    const r = await shiin.unattSet(e.target.checked);
    if (!r.ok) { e.target.checked = false; return toast(r.msg, 'err'); }
    toast(e.target.checked ? 'Acesso sem supervisão LIGADO. Fechar a janela agora deixa o Shiin na bandeja.' : 'Acesso sem supervisão desligado.', e.target.checked ? 'ok' : '');
    if (e.target.checked && !$('#autoOn').checked) toast('Dica: ligue também "Iniciar com o Windows".');
  };
  $('#autoOn').onchange = async e => {
    const r = await shiin.autostartSet(e.target.checked);
    if (!r.ok) {
      e.target.checked = !e.target.checked;
      if (r.needsAdmin) await shiin.openAdmin();
      else toast('Não deu: ' + r.msg, 'err');
    } else toast(e.target.checked ? 'O Shiin vai abrir escondido quando o Windows ligar.' : 'Não inicia mais com o Windows.', 'ok');
  };
})();
