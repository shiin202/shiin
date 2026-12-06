(function () {
  'use strict';
  const D = ShiinSocialData, U = ShiinSocial;
  const { el, row, button, field, notice, notify } = U;
  let connection, starting, pending = [], known = new Set(), stopInbox, call, room;
  let generation = 0;
  let inRemoteWith = '';
  let statusPanel = null;
  const media = el('div', null, 'sx-media');
  const dock = row(button('Voltar à chamada ou sala', () => U.show(room ? 'rooms' : 'calls')),
    button('Encerrar mídia', () => room ? leaveRoom(true) : endCall(true)));
  dock.classList.add('sx-media-dock');
  media.hidden = true;
  dock.hidden = true;
  document.body.append(media, dock);
  const stop = s => s?.getTracks().forEach(t => t.stop());
  const safeId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(id);
  const isFresh = value => D.ms(value) > Date.now() - 75000;
  const error = () => notice('Não foi possível conectar a mídia. Verifique a rede e as permissões.');

  async function getPeer() {
    if (connection?.open && !connection.destroyed && !connection.disconnected) return connection;
    if (starting) return starting;
    const session = generation;
    const open = async () => {
      const config = await (typeof loadIce === 'function' ? loadIce() : undefined);
      if (session !== generation || !ShiinAuth.ready) throw Error('A sessão foi encerrada.');
      connection?.destroy();
      const p = new Peer(crypto.randomUUID(), { config, debug: 0 });
      connection = p;
      p.on('call', incomingMedia);
      p.on('error', () => {});
      p.on('disconnected', () => { if (connection === p && !p.destroyed && ShiinAuth.ready) { try { p.reconnect(); } catch {} } });
      return new Promise((resolve, reject) => {
        const fail = e => { clearTimeout(timer); p.destroy(); reject(e); };
        const timer = setTimeout(() => fail(Error('A rede não abriu a conexão de mídia.')), 10000);
        p.once('open', () => { clearTimeout(timer); p.off('error', fail); resolve(p); });
        p.once('error', fail);
      });
    };
    const attempt = open();
    starting = attempt;
    try { return await attempt; }
    finally { if (starting === attempt) starting = null; }
  }

  function addVideo(key, stream, muted = false) {
    let video = media.querySelector('[data-source="' + CSS.escape(key) + '"]');
    if (!video) {
      video = el('video');
      video.dataset.source = key;
      video.autoplay = true; video.playsInline = true;
      video.muted = muted;
      media.append(video);
    }
    video.srcObject = stream;
    video.classList.toggle('sx-audio-only', !stream.getVideoTracks().length);
    video.play().catch(() => {});
  }

  function closeVideo(key) {
    const video = media.querySelector('[data-source="' + CSS.escape(key) + '"]');
    if (video) { video.srcObject = null; video.remove(); }
  }

  async function renderStatus() {
    media.hidden = !call && !room;
    dock.hidden = media.hidden || U.isCurrent('calls') || U.isCurrent('rooms');
    media.classList.toggle('sx-paused', !!room?.data?.paused);
    media.classList.toggle('sx-cinema', room?.kind === 'cinema');
    const inPanel = U.isCurrent('calls') || U.isCurrent('rooms');
    const parent = inPanel ? U.root.querySelector('.sx-content') : document.body;
    if (media.parentElement !== parent) parent.prepend(media);
    if (!statusPanel || !statusPanel.isConnected) return;
    const target = statusPanel;
    target.replaceChildren();
    if (call) {
      const c = call;
      target.append(el('p', c.status));
      if (c.stream) target.append(row(button('Microfone', b => {
        const track = c.stream.getAudioTracks()[0];
        if (!track) return;
        track.enabled = !track.enabled; b.textContent = track.enabled ? 'Microfone ligado' : 'Microfone mudo';
      }), ...(c.kind === 'video' ? [button('Trocar câmera', () => switchCamera(c))] : []),
      ));
      target.append(button('Desligar', () => endCall(true)));
    }
    if (room) drawRoomControls(target, room);
  }

  async function switchCamera(c) {
    if (call !== c || !c.link) return;
    const nextMode = c.facing === 'environment' ? 'user' : 'environment';
    const camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: nextMode } } });
    const track = camera.getVideoTracks()[0];
    if (call !== c) { stop(camera); return; }
    try {
      const sender = c.link.peerConnection.getSenders().find(x => x.track?.kind === 'video');
      if (!sender) throw Error('A câmera não foi negociada.');
      await sender.replaceTrack(track);
      c.stream.getVideoTracks().forEach(t => { c.stream.removeTrack(t); t.stop(); });
      c.stream.addTrack(track); c.facing = track.getSettings().facingMode || nextMode;
      addVideo('self', c.stream, true);
    } catch (e) { stop(camera); throw e; }
  }

  function wireCall(c, link) {
    c.link = link;
    c.status = 'Conectando mídia…';
    clearTimeout(c.timeout);
    c.timeout = setTimeout(() => { if (call === c) { notice('A mídia não respondeu.'); endCall(true); } }, 25000);
    link.on('stream', stream => {
      if (call !== c || c.link !== link) return;
      clearTimeout(c.timeout);
      c.status = 'Em chamada';
      addVideo('call', stream);
      renderStatus();
    });
    link.on('close', () => { if (call === c && c.link === link) endCall(true); });
    link.on('error', () => { if (call === c) { error(); endCall(true); } });
    renderStatus();
  }

  function endCall(remove) {
    const c = call; call = null;
    if (!c) return;
    clearTimeout(c.timeout);
    c.unsub?.();
    try { c.link?.close(); } catch {}
    stop(c.stream);
    closeVideo('self'); closeVideo('call');
    if (remove) c.ref.delete().catch(() => {});
    renderStatus();
  }

  async function dial(to, kind, nick) {
    if (call || room) throw Error('Encerre a chamada ou sala atual primeiro.');
    const c = { ref: D.docs('calls').doc(), kind, status: 'Preparando chamada…', facing: 'user', outgoing: true };
    call = c; renderStatus();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: kind === 'video' });
      if (call !== c) { stop(stream); return; }
      c.stream = stream;
      const p = await getPeer();
      if (call !== c) { stop(stream); return; }
      c.status = 'Chamando ' + nick + '…';
      c.timeout = setTimeout(() => { if (call === c) { notice('A chamada não foi atendida.'); endCall(true); } }, 46000);
      if (kind === 'video') addVideo('self', stream, true);
      await c.ref.set({ from: D.uid(), to, kind, state: 'ringing', caller: p.id, receiver: '', at: D.stamp() });
      if (call !== c) { await c.ref.delete().catch(() => {}); return; }
      c.unsub = c.ref.onSnapshot(s => {
        if (call !== c) return;
        if (!s.exists && !s.metadata.fromCache) { endCall(false); return; }
        if (s.data()?.state === 'accepted' && !c.link) { c.status = 'Chamada aceita. Conectando…'; renderStatus(); }
      }, error);
      renderStatus();
    } catch (e) { if (call === c) endCall(true); throw e; }
  }

  async function accept(invite) {
    if (call || room) throw Error('Encerre a mídia atual antes de atender.');
    if (Date.now() - D.ms(invite.at) >= 45000) throw Error('Esta chamada expirou.');
    const c = { ref: D.doc('calls/' + invite.id), kind: invite.kind, facing: 'user', status: 'Preparando chamada…' };
    call = c; renderStatus();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: c.kind === 'video' });
      if (call !== c) { stop(stream); return; }
      c.stream = stream;
      const p = await getPeer();
      if (call !== c) { stop(stream); return; }
      await c.ref.update({ state: 'accepted', receiver: p.id });
      if (call !== c) return;
      if (c.kind === 'video') addVideo('self', stream, true);
      c.unsub = c.ref.onSnapshot(s => { if (!s.exists && !s.metadata.fromCache && call === c) endCall(false); }, error);
      const link = p.call(invite.caller, stream, { metadata: { shiinSocial: 'call', id: invite.id } });
      if (!link) throw Error('A conexão não foi aberta.');
      wireCall(c, link);
    } catch (e) { if (call === c) endCall(true); throw e; }
  }

  async function incomingMedia(link) {
    const meta = link.metadata || {};
    if (meta.shiinSocial === 'room') return incomingRoom(link, meta);
    const c = call;
    if (meta.shiinSocial !== 'call' || !c?.outgoing || meta.id !== c.ref.id || c.link) return link.close();
    try {
      const v = (await c.ref.get({ source: 'server' })).data();
      if (call !== c || c.link || v?.state !== 'accepted' || v.from !== D.uid() || v.receiver !== link.peer) return link.close();
      link.answer(c.stream);
      wireCall(c, link);
    } catch { link.close(); }
  }

  async function dialPanel(target) {
    const inbox = el('div');
    const controls = el('div');
    const contacts = el('div');
    target.append(inbox, controls, contacts);
    statusPanel = controls;
    drawInbox(inbox);
    renderStatus();
    const friends = await U.getContacts();
    if (!contacts.isConnected) return;
    if (inRemoteWith) {
      const pcId = inRemoteWith;
      inRemoteWith = '';
      const profiles = D.rows(await D.docs('profiles').where('pcId', '==', pcId).limit(2).get().catch(() => ({ docs: [] })));
      if (!contacts.isConnected) return;
      const friend = profiles.length === 1 && friends.find(f => f.id === profiles[0].id);
      if (friend) contacts.append(row(button('Falar com ' + friend.nick, () => dial(friend.id, 'voice', friend.nick), 'primary')));
    }
    contacts.append(...friends.map(f => row(el('b', f.nick || 'Amigo'), button('Voz', () => dial(f.id, 'voice', f.nick)), button('Vídeo', () => dial(f.id, 'video', f.nick)))));
    if (!friends.length) contacts.append(el('p', 'Adicione amigos para iniciar chamadas.', 'muted'));
  }

  function drawInbox(target = document.querySelector('.sx-inbox')) {
    if (!target) return;
    target.classList.add('sx-inbox');
    target.replaceChildren(...pending.filter(x => Date.now() - D.ms(x.at) < 45000).map(x => {
      const n = el('b', x.kind === 'video' ? 'Chamada de vídeo' : 'Chamada de voz');
      U.name(x.from).then(who => { n.textContent += ' de ' + who; });
      const answer = button('Atender', () => accept(x), 'primary');
      return row(n, answer, button('Recusar', () => D.doc('calls/' + x.id).delete()));
    }));
  }

  function startInbox() {
    stopInbox?.();
    known.clear();
    stopInbox = D.docs('calls').where('to', '==', D.uid()).limit(30).onSnapshot(s => {
      pending = D.rows(s).filter(x => x.state === 'ringing' && safeId(x.caller) && Date.now() - D.ms(x.at) < 45000);
      for (const invite of pending) {
        if (known.has(invite.id)) continue;
        known.add(invite.id);
        if (known.size > 200) known.delete(known.values().next().value);
        notify('Chamada recebida', 'Abra Chamadas para atender');
        if (!call && !room && !document.hidden) { ring(); U.show('calls'); }
      }
      drawInbox();
    }, () => {});
  }

  let ringContext;
  document.addEventListener('pointerdown', () => {
    if (ringContext || !window.AudioContext) return;
    ringContext = new AudioContext();
    ringContext.resume().catch(() => {});
  }, { once: true });

  function ring() {
    if (ringContext?.state !== 'running') return;
    for (const delay of [0, .23, .55, .78]) {
      const oscillator = ringContext.createOscillator(), gain = ringContext.createGain();
      const at = ringContext.currentTime + delay;
      oscillator.frequency.value = 620;
      gain.gain.setValueAtTime(.09, at);
      gain.gain.exponentialRampToValueAtTime(.001, at + .17);
      oscillator.connect(gain).connect(ringContext.destination);
      oscillator.start(at); oscillator.stop(at + .18);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    }
  }

  function placeholder() {
    const canvas = el('canvas'); canvas.width = 160; canvas.height = 90;
    canvas.getContext('2d').fillRect(0, 0, 160, 90);
    const stream = canvas.captureStream(2);
    const context = new AudioContext();
    const dest = context.createMediaStreamDestination();
    const oscillator = context.createOscillator(), zero = context.createGain();
    zero.gain.value = 0; oscillator.connect(zero).connect(dest); oscillator.start();
    stream.addTrack(dest.stream.getAudioTracks()[0]);
    return { stream, dispose: () => { stop(stream); context.close().catch(() => {}); } };
  }

  function memberDoc(r, id = D.uid()) { return r.ref.collection('members').doc(id); }
  const codePattern = /^[a-f0-9]{32}$/;

  async function enterRoom(kind, code) {
    if (room || call) throw Error('Encerre a chamada ou sala atual primeiro.');
    if (code && !codePattern.test(code)) throw Error('Código de sala inválido.');
    const id = code || crypto.randomUUID().replace(/-/g, '');
    const me = D.uid();
    const r = { id, kind, me, ref: D.doc('rooms/' + id), base: placeholder(), members: [], links: new Map(), unsub: [], joined: false };
    room = r;
    try {
      const p = await getPeer();
      if (room !== r) return;
      r.peer = p;
      if (code) await r.ref.update({ members: firebase.firestore.FieldValue.arrayUnion(me) });
      else await r.ref.set({ owner: me, kind, members: [me], at: D.stamp(), closed: false, muted: false, paused: false });
      r.joined = true;
      if (room !== r) { await leaveMembership(r); return; }
      r.data = (await r.ref.get({ source: 'server' })).data();
      if (room !== r) return;
      r.kind = r.data.kind;
      if (r.kind === 'cinema' && window.Android) Android.setOrientation('landscape');
      await memberDoc(r).set({ peer: p.id, hand: false, seen: D.stamp() });
      if (room !== r) { await leaveMembership(r); return; }
      r.unsub.push(r.ref.onSnapshot(s => {
        if (room !== r) return;
        if (!s.exists || s.data().closed || !s.data().members.includes(me)) { leaveRoom(false); return; }
        r.data = s.data();
        applyMedia(r);
        connectRoomPeers(r);
        renderStatus();
      }, () => { if (room === r) { leaveRoom(false); notice('A sala ficou indisponível.'); } }));
      r.unsub.push(r.ref.collection('members').limit(6).onSnapshot(s => {
        if (room !== r) return;
        r.members = D.rows(s); connectRoomPeers(r); renderStatus();
      }, error));
      r.heartbeat = setInterval(() => {
        if (room !== r) return;
        memberDoc(r).update({ seen: D.stamp() }).catch(() => {});
        connectRoomPeers(r);
      }, 25000);
      U.show('rooms');
      renderStatus();
    } catch (e) {
      if (room === r) leaveRoom(true);
      throw e;
    }
  }

  async function leaveMembership(r) {
    if (!r.joined) return;
    await memberDoc(r, r.me).delete().catch(() => {});
    const data = (await r.ref.get({ source: 'server' }).catch(() => null))?.data();
    if (data?.owner === r.me) await r.ref.update({ closed: true }).catch(() => {});
    else await r.ref.update({ members: firebase.firestore.FieldValue.arrayRemove(r.me) }).catch(() => {});
  }

  function leaveRoom(write) {
    const r = room; room = null;
    if (!r) return;
    clearInterval(r.heartbeat);
    for (const fn of r.unsub) fn();
    for (const link of r.links.values()) { try { link.close(); } catch {} }
    for (const s of [r.mic,r.camera,r.screen]) stop(s);
    if (r.kind === 'cinema' && window.Android) Android.setOrientation('auto');
    r.mix?.context.close().catch(() => {});
    r.base.dispose();
    Array.from(media.querySelectorAll('video')).forEach(v => { v.srcObject = null; v.remove(); });
    if (write) leaveMembership(r).catch(() => {});
    if (U.isCurrent('rooms')) U.show('rooms');
    renderStatus();
  }

  function eligible(r, member) {
    if (!r.data || member.id === r.me || !isFresh(member.seen) || !r.data.members.includes(member.id)) return false;
    return r.kind === 'meeting' || r.me === r.data.owner || member.id === r.data.owner;
  }

  function dialFrom(r, member) {
    return r.kind === 'cinema' ? r.me !== r.data.owner : r.me < member.id;
  }

  function outbound(r) {
    const camera = r.screen?.getVideoTracks()[0] || r.camera?.getVideoTracks()[0];
    const mic = r.mix?.output.getAudioTracks()[0] || r.screen?.getAudioTracks()[0] || r.mic?.getAudioTracks()[0];
    return new MediaStream([
      !r.data?.paused && camera || r.base.stream.getVideoTracks()[0],
      !r.data?.paused && mic || r.base.stream.getAudioTracks()[0]
    ]);
  }

  async function applyMedia(r) {
    if (room !== r) return;
    const mic = r.mic?.getAudioTracks()[0];
    if (mic) mic.enabled = !(r.data?.muted && r.me !== r.data.owner);
    const desktopAudio = r.screen?.getAudioTracks()[0];
    if (r.mix && (r.mix.desktopAudio !== desktopAudio || r.mix.mic !== mic)) {
      r.mix.context.close().catch(() => {});
      r.mix = null;
    }
    if (desktopAudio && mic && !r.mix) {
      const context = new AudioContext(), output = context.createMediaStreamDestination();
      for (const track of [desktopAudio, mic]) context.createMediaStreamSource(new MediaStream([track])).connect(output);
      r.mix = { context, output: output.stream, desktopAudio, mic };
      context.resume().catch(() => {});
    }
    const stream = outbound(r);
    for (const link of r.links.values()) {
      for (const sender of link.peerConnection?.getSenders() || []) {
        const t = stream.getTracks().find(track => track.kind === sender.track?.kind);
        if (t && t !== sender.track) sender.replaceTrack(t).catch(error);
      }
    }
    if (r.camera || r.screen) addVideo('self', stream, true);
    else closeVideo('self');
  }

  function connectRoomPeers(r) {
    if (room !== r || !r.data) return;
    for (const [id, link] of r.links) {
      if (!r.members.some(m => m.id === id && m.peer === link.peer && eligible(r, m))) { r.links.delete(id); link.close(); closeVideo(id); }
    }
    for (const m of r.members) {
      if (!eligible(r, m) || !dialFrom(r, m) || r.links.has(m.id) || !safeId(m.peer)) continue;
      const link = r.peer.call(m.peer, outbound(r), { metadata: { shiinSocial: 'room', id: r.id, uid: r.me } });
      if (link) wireRoom(r, m.id, link);
    }
  }

  function incomingRoom(link, metadata) {
    const r = room;
    if (!r || metadata.id !== r.id || r.links.has(metadata.uid)) return link.close();
    const m = r.members.find(m => m.id === metadata.uid && m.peer === link.peer);
    if (!m || !eligible(r, m) || dialFrom(r, m)) return link.close();
    link.answer(outbound(r));
    wireRoom(r, m.id, link);
  }

  function wireRoom(r, id, link) {
    r.links.set(id, link);
    link.on('stream', s => { if (room === r && (r.kind !== 'cinema' || id === r.data.owner)) addVideo(id, s); });
    const clear = () => {
      clearInterval(timer);
      if (r.links.get(id) !== link) return;
      r.links.delete(id); closeVideo(id);
      setTimeout(() => connectRoomPeers(r), 1500);
    };
    const timer = setInterval(() => tune(r, link), 5000);
    link.on('close', clear);
    link.on('error', clear);
    tune(r, link);
  }

  async function tune(r, link) {
    try {
      const conn = link.peerConnection, stats = await conn.getStats();
      if (room !== r) return;
      let selected;
      stats.forEach(s => { if (s.type === 'transport' && s.selectedCandidatePairId) selected = stats.get(s.selectedCandidatePairId); });
      const relay = selected && [selected.localCandidateId, selected.remoteCandidateId].some(id => stats.get(id)?.candidateType === 'relay');
      const group = r.data.members.length > 3;
      for (const sender of conn.getSenders().filter(x => x.track?.kind === 'video')) {
        const p = sender.getParameters();
        if (!p.encodings?.length) continue;
        p.encodings[0].maxBitrate = r.kind === 'cinema' ? (relay ? 2000000 : 5500000) : (group || relay ? 500000 : 1800000);
        p.encodings[0].maxFramerate = r.kind === 'cinema' || !group ? 30 : 15;
        p.encodings[0].scaleResolutionDownBy = group && r.kind === 'meeting' ? 2 : 1;
        await sender.setParameters(p);
      }
    } catch {}
  }

  async function toggleTrack(r, key, constraints) {
    if (r[key]) { stop(r[key]); r[key] = null; await applyMedia(r); renderStatus(); return; }
    const s = await navigator.mediaDevices.getUserMedia(constraints);
    if (room !== r) return stop(s);
    r[key] = s;
    await applyMedia(r);
    renderStatus();
  }

  async function shareScreen(r) {
    if (r.screen) { stop(r.screen); r.screen = null; await applyMedia(r); renderStatus(); return; }
    if (!navigator.mediaDevices?.getDisplayMedia || !window.shiin) throw Error('Inicie o compartilhamento de tela no Shiin para Windows.');
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } }, audio: r.kind === 'cinema' });
    if (room !== r) return stop(stream);
    r.screen = stream;
    stream.getVideoTracks()[0].onended = () => {
      if (room !== r || r.screen !== stream) return;
      stop(stream); r.screen = null; applyMedia(r); renderStatus();
    };
    if (r.kind === 'cinema' && !stream.getAudioTracks().length) notice('O Windows iniciou a transmissão sem áudio do sistema.');
    await applyMedia(r);
    renderStatus();
  }

  function drawRoomControls(target, r) {
    if (!r.data) { target.append(el('p', 'Entrando na sala…')); return; }
    const owner = r.me === r.data.owner;
    const code = field('Código da sala', 32);
    code.value = r.id; code.readOnly = true; code.onfocus = () => code.select();
    target.append(el('p', (r.kind === 'cinema' ? 'Cinema' : 'Reunião') + ' · ' + r.data.members.length + '/6'), code,
      row(button('Copiar código', async () => {
        if (window.shiin?.copy) await shiin.copy(r.id);
        else if (window.Android?.copySocial) Android.copySocial(r.id);
        else await navigator.clipboard.writeText(r.id);
        toast('Código copiado.');
      }), button('Sair da sala', () => leaveRoom(true))));
    const list = el('div');
    target.append(list);
    for (const m of r.members.filter(m => r.data.members.includes(m.id) && isFresh(m.seen))) {
      const label = el('span', m.hand ? '✋ Conta Shiin' : 'Conta Shiin');
      U.name(m.id).then(n => { label.textContent = (m.hand ? '✋ ' : '') + n; });
      list.append(label, document.createTextNode('  '));
    }
    const tools = row(button('Tela cheia', async () => {
      if (window.Android) { Android.setOrientation('landscape'); media.classList.toggle('sx-expanded'); return; }
      if (document.fullscreenElement) await document.exitFullscreen();
      else await media.requestFullscreen();
    }), button('Volume −', () => {
      media.querySelectorAll('video').forEach(v => { if (!v.muted) v.volume = Math.max(0, v.volume - .15); });
    }), button('Volume +', () => {
      media.querySelectorAll('video').forEach(v => { v.volume = Math.min(1, v.volume + .15); });
    }));
    if (r.kind === 'meeting') {
      tools.append(button(r.mic ? 'Desligar microfone' : 'Ligar microfone', () => toggleTrack(r, 'mic', { audio: true })), button(r.camera ? 'Desligar câmera' : 'Ligar câmera', () => toggleTrack(r, 'camera', { video: true })), button('Levantar ou baixar mão', async () => {
        const hand = r.members.find(m => m.id === r.me)?.hand;
        await memberDoc(r).update({ hand: !hand, seen: D.stamp() });
      }));
      if (owner) tools.append(button(r.data.muted ? 'Liberar microfones' : 'Silenciar participantes', () => r.ref.update({ muted: !r.data.muted })));
    }
    if (r.kind === 'meeting' || owner) {
      if (window.shiin) tools.append(button(r.screen ? 'Parar compartilhamento' : 'Compartilhar tela', () => shareScreen(r)));
    }
    if (r.kind === 'cinema') {
      if (owner) {
        tools.append(button(r.data.paused ? 'Retomar transmissão' : 'Pausar transmissão', () => r.ref.update({ paused: !r.data.paused })));
        tools.append(button(r.mic ? 'Desligar voz' : 'Ligar voz', () => toggleTrack(r, 'mic', { audio: true })));
      }
      for (const emoji of U.emojis) tools.append(button(emoji, () => D.sendMessage('rooms/' + r.id + '/msgs', emoji)));
    }
    target.append(tools);
  }

  U.register('calls', 'Chamadas', dialPanel);
  U.register('rooms', 'Salas', target => {
    statusPanel = el('div');
    target.append(statusPanel);
    if (!room) {
      const code = field('Código recebido', 32);
      target.append(row(button('Criar reunião', () => enterRoom('meeting'), 'primary'),
        button('Criar cinema', () => enterRoom('cinema')), code, button('Entrar', () => enterRoom('', code.value.trim().toLowerCase()))));
    } else {
      const path = 'rooms/' + room.id + '/msgs';
      U.timeline(target, { path, react: true, send: text => D.sendMessage(path, text), onNew: message => {
        if (room?.kind !== 'cinema' || !U.emojis.includes(message.text)) return;
        const reaction = el('span', message.text, 'sx-reaction');
        media.append(reaction);
        reaction.addEventListener('animationend', () => reaction.remove(), { once: true });
      } });
    }
    renderStatus();
  });
  ShiinAuth.onReady.push(startInbox);
  ShiinAuth.onLock.push(() => {
    generation++;
    stopInbox?.(); stopInbox = null; pending = [];
    endCall(false); leaveRoom(false);
    connection?.destroy(); connection = null; starting = null;
  });
  window.addEventListener('pagehide', () => { endCall(true); leaveRoom(true); });
  U.root.addEventListener('socialview', renderStatus);
  document.querySelectorAll('[data-shiin-mic]').forEach(b => b.onclick = () => {
    inRemoteWith = (window.shiin ? (typeof view !== 'undefined' && view?.id) : (typeof sess !== 'undefined' && sess?.id)) || '';
    U.show('calls');
  });
  if (ShiinAuth.ready) startInbox();
})();
