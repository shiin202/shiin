(function () {
  'use strict';
  const D = ShiinSocialData, U = ShiinSocial, Cinema = ShiinCinema;
  const { el, row, button, field, notice, notify } = U;
  let connection, starting, pending = [], known = new Set(), stopInbox, call, room;
  let generation = 0;
  let inRemoteWith = '';
  let statusPanel = null;
  const media = el('div', null, 'sx-media');
  const roomPage = r => r.kind === 'cinema' ? 'cinema' : 'rooms';
  const canPrepare = () => !!window.shiin && ShiinAuth.user?.role === 'admin';
  const canPresent = r => canPrepare() && r.data?.owner === r.me;
  const dock = row(button('Voltar à chamada ou sala', () => U.show(room ? roomPage(room) : 'calls')),
    button('Encerrar mídia', () => room ? exitRoom() : endCall(true)));
  dock.classList.add('sx-media-dock');
  media.hidden = true;
  dock.hidden = true;
  document.body.append(media, dock);
  const stop = s => { s?.getTracks().forEach(t => t.stop()); s?.shiinStopAudio?.(); };

  // Som do PC sem o Discord (shiin-audio.exe): quem está na mesma chamada não ouve a própria voz.
  async function discordFreeAudio() {
    if (!window.shiin?.systemAudioStart) return null;
    const context = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    let off = null;
    try {
      await context.audioWorklet.addModule('pcm-worklet.js');
      const node = new AudioWorkletNode(context, 'shiin-pcm', { numberOfInputs: 0, outputChannelCount: [2] });
      const output = context.createMediaStreamDestination();
      node.connect(output);
      off = shiin.onSystemAudio(chunk => node.port.postMessage(chunk));
      const result = await shiin.systemAudioStart();
      if (!result?.ok) throw Error('sem captura');
      await context.resume();
      let stopped = false;
      return {
        track: output.stream.getAudioTracks()[0],
        stop: () => { if (stopped) return; stopped = true; off(); shiin.systemAudioStop(); context.close().catch(() => {}); }
      };
    } catch {
      off?.(); shiin.systemAudioStop(); context.close().catch(() => {});
      return null;
    }
  }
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
    const inPanel = room ? U.isCurrent(roomPage(room)) : U.isCurrent('calls');
    dock.hidden = media.hidden || inPanel;
    media.classList.toggle('sx-paused', !!room?.data?.paused);
    media.classList.toggle('sx-cinema', room?.kind === 'cinema');
    const parent = inPanel ? U.root.querySelector('.sx-content') : document.body;
    if (room?.kind === 'cinema' && room.data && inPanel) {
      const live = room.members.filter(m => isFresh(m.seen) && D.ms(m.voiceAt) > Date.now() - 70000).map(m => m.id);
      const current = room;
      Cinema.showStage(parent, media, current, new Set([current.me, ...live]), seat => sitCinema(current, seat), statusPanel);
    } else {
      if (media.parentElement !== parent) parent.prepend(media);
      Cinema.clearStage();
    }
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
    if (room && inPanel) drawRoomControls(target, room);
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

  const cinemaLifetime = 4 * 60 * 60 * 1000;
  let deferCinemaEntry = false;
  function exitRoom() {
    if (room?.kind === 'cinema') deferCinemaEntry = true;
    return leaveRoom(true);
  }
  async function cinemaVoiceAt(uid, slot) {
    const snapshot = await D.doc('cinemaPresence/' + uid).get({ source: 'server' });
    const proof = snapshot.data();
    if (proof?.room !== slot || D.ms(proof.checkedAt) <= Date.now() - 65000) throw Error('Confirme que você está na chamada de voz desta sala.');
    return proof.checkedAt;
  }

  async function refreshCinema(r) {
    if (r.refreshing) return;
    r.refreshing = true;
    try {
      const result = await Cinema.checkDiscord();
      if (room !== r) return;
      if (result.status !== 'ok') throw Error('Você saiu da chamada de voz do Cinema no Discord.');
      if (result.room !== r.id) { await leaveRoom(true, true); if (!room && ShiinAuth.ready) await enterRoom('cinema', result.room); return; }
      const voiceAt = await cinemaVoiceAt(r.me, r.id);
      if (room !== r) return;
      await memberDoc(r).update({ seen: D.stamp(), voiceAt, show: r.show });
    } catch (e) {
      if (room === r) { leaveRoom(true); notice(e.message); }
    } finally { r.refreshing = false; }
  }

  async function joinCinema(r, voiceAt) {
    const show = crypto.randomUUID().replace(/-/g, '');
    const record = (tx, showing) => {
      tx.set(memberDoc(r), { peer: r.peer.id, hand: false, seen: D.stamp(), voiceAt, show: showing });
      return showing;
    };
    const join = () => D.db().runTransaction(async transaction => {
      const snapshot = await transaction.get(r.ref);
      const current = snapshot.data();
      if (!current || current.closed || D.ms(current.at) <= Date.now() - cinemaLifetime) {
        transaction.set(r.ref, { kind: 'cinema', slot: r.id, show, owner: '', members: [r.me], seats: {}, at: D.stamp(), closed: false, muted: false, paused: false });
        return record(transaction, show);
      }
      if (!current.members.includes(r.me)) {
        if (current.members.length >= 6) return '';
        transaction.update(r.ref, { members: firebase.firestore.FieldValue.arrayUnion(r.me) });
      }
      return record(transaction, current.show);
    });
    const first = await join();
    if (first) return first;
    const pruned = await D.db().runTransaction(async transaction => {
      const current = (await transaction.get(r.ref)).data();
      if (!current || current.members.length < 6) return true;
      for (const uid of current.members) {
        const old = (await transaction.get(memberDoc(r, uid))).data();
        if (old?.show === current.show && D.ms(old.voiceAt) > Date.now() - 70000) continue;
        transaction.update(r.ref, 'members', current.members.filter(id => id !== uid), seatField(uid), firebase.firestore.FieldValue.delete());
        return true;
      }
      return false;
    });
    const result = pruned && await join();
    if (!result) throw Error('Esta sala está cheia.');
    return result;
  }

  const seatField = uid => new firebase.firestore.FieldPath('seats', uid);
  async function sitCinema(r, desired) {
    if (room !== r) return;
    return D.db().runTransaction(async tx => {
      const data = (await tx.get(r.ref)).data();
      if (room !== r || data?.show !== r.show || !data.members.includes(r.me)) return;
      if (desired == null && data.seats[r.me]) return;
      const occupied = new Set(Object.values(data.seats));
      const seat = desired ?? [1, 2, 3, 4, 5, 6].find(i => !occupied.has(i));
      if (!seat || seat === data.seats[r.me]) return;
      if (occupied.has(seat)) throw Error('Essa poltrona acabou de ser ocupada. Escolha outra.');
      tx.update(r.ref, seatField(r.me), seat);
    });
  }

  async function enterRoom(kind, code) {
    if (room || call) throw Error('Encerre a chamada ou sala atual primeiro.');
    if (kind === 'cinema' ? !Object.hasOwn(Cinema.roomNames, code) : code && !codePattern.test(code)) throw Error('Sala inválida.');
    const id = code || crypto.randomUUID().replace(/-/g, '');
    const me = D.uid();
    if (kind === 'cinema') deferCinemaEntry = false;
    const r = { id, kind, me, ref: D.doc('rooms/' + id), base: placeholder(), members: [], links: new Map(), unsub: [], joined: false };
    room = r;
    try {
      const p = await getPeer();
      if (room !== r) return;
      r.peer = p;
      const voiceAt = kind === 'cinema' ? await cinemaVoiceAt(me, id) : null;
      if (room !== r) return;
      if (kind === 'cinema') r.show = await joinCinema(r, voiceAt);
      else if (code) await r.ref.update({ members: firebase.firestore.FieldValue.arrayUnion(me) });
      else await r.ref.set({ owner: me, kind, members: [me], at: D.stamp(), closed: false, muted: false, paused: false });
      r.joined = true;
      if (room !== r) { await leaveMembership(r); return; }
      r.data = (await r.ref.get({ source: 'server' })).data();
      if (room !== r) return;
      if (r.kind !== r.data.kind) throw Error('Use a aba correspondente ao código da sala.');
      if (r.kind === 'cinema' && window.Android) Android.setOrientation('landscape');
      if (r.kind === 'cinema' && canPrepare()) {
        shiin.cinemaPlan(r.me, r.id, 'get').then(plan => {
          if (room === r && !r.planEdited) { r.plan = plan; renderStatus(); }
        }).catch(() => {});
      }
      if (r.kind === 'meeting') await memberDoc(r).set({ peer: p.id, hand: false, seen: D.stamp() });
      if (room !== r) { await leaveMembership(r); return; }
      r.unsub.push(r.ref.onSnapshot(s => {
        if (room !== r) return;
        if (!s.exists || s.data().closed || !s.data().members.includes(me) || (r.show && s.data().show !== r.show)) { leaveRoom(false); return; }
        const wasPresenting = canPresent(r);
        r.data = s.data();
        if (r.kind === 'cinema' && wasPresenting && !canPresent(r)) stopCinemaSource(r);
        if (r.program && r.data.paused) r.program.player.pause();
        applyMedia(r);
        connectRoomPeers(r);
        renderStatus();
      }, () => { if (room === r) { leaveRoom(true); notice('A sala ficou indisponível.'); } }));
      const membership = r.ref.collection('members');
      const people = kind === 'cinema' ? membership.where('show', '==', r.show) : membership;
      r.unsub.push(people.limit(6).onSnapshot(s => {
        if (room !== r) return;
        r.members = D.rows(s); connectRoomPeers(r); renderStatus();
      }, error));
      r.heartbeat = setInterval(() => {
        if (room !== r) return;
        connectRoomPeers(r);
        if (r.kind === 'meeting') memberDoc(r).update({ seen: D.stamp() }).catch(() => {});
      }, r.kind === 'cinema' ? 10000 : 25000);
      if (r.kind === 'cinema') {
        sitCinema(r).catch(() => {});
        r.voiceTimer = setInterval(() => refreshCinema(r), 30000);
        const check = () => { if (room === r && !document.hidden) refreshCinema(r); };
        document.addEventListener('visibilitychange', check);
        window.addEventListener('focus', check);
        r.unsub.push(() => {
          document.removeEventListener('visibilitychange', check);
          window.removeEventListener('focus', check);
        });
      }
      U.show(roomPage(r));
      renderStatus();
    } catch (e) {
      if (room === r) leaveRoom(true);
      throw e;
    }
  }

  async function leaveMembership(r) {
    if (!r.joined) return;
    if (r.kind === 'cinema') {
      await r.ref.update({ owner: '', paused: false }).catch(() => {});
      await memberDoc(r, r.me).delete().catch(() => {});
      const values = firebase.firestore.FieldValue;
      await r.ref.update('members', values.arrayRemove(r.me), seatField(r.me), values.delete()).catch(() => {});
      return;
    }
    await memberDoc(r, r.me).delete().catch(() => {});
    if (r.data?.owner === r.me) await r.ref.update({ closed: true }).catch(() => {});
    else await r.ref.update({ members: firebase.firestore.FieldValue.arrayRemove(r.me) }).catch(() => {});
  }

  function leaveRoom(write, moving = false) {
    const r = room; room = null;
    if (!r) return;
    clearInterval(r.heartbeat);
    clearInterval(r.voiceTimer);
    for (const fn of r.unsub) fn();
    for (const link of r.links.values()) { try { link.close(); } catch {} }
    stopCinemaSource(r);
    for (const s of [r.mic,r.camera,r.screen]) stop(s);
    if (r.kind === 'cinema' && window.Android) Android.setOrientation('auto');
    r.mix?.context.close().catch(() => {});
    r.base.dispose();
    Array.from(media.querySelectorAll('video')).forEach(v => { v.srcObject = null; v.remove(); });
    const cleanup = write ? leaveMembership(r).catch(() => {}) : undefined;
    if (!moving && U.isCurrent(roomPage(r))) U.show(roomPage(r));
    renderStatus();
    return cleanup;
  }

  function eligible(r, member) {
    if (!r.data || member.id === r.me || !isFresh(member.seen) || !r.data.members.includes(member.id)) return false;
    if (r.kind === 'meeting') return true;
    return D.ms(member.voiceAt) > Date.now() - 70000 && (r.me === r.data.owner || member.id === r.data.owner);
  }

  function dialFrom(r, member) {
    return r.kind === 'cinema' ? r.me !== r.data.owner : r.me < member.id;
  }

  function outbound(r) {
    const source = r.kind === 'cinema' && canPresent(r) ? r.program?.stream || r.screen : r.kind === 'meeting' ? r.screen : null;
    const camera = source?.getVideoTracks()[0] || r.camera?.getVideoTracks()[0];
    const mic = r.mix?.output.getAudioTracks()[0] || source?.getAudioTracks()[0] || r.mic?.getAudioTracks()[0];
    return new MediaStream([
      !r.data?.paused && camera || r.base.stream.getVideoTracks()[0],
      !r.data?.paused && mic || r.base.stream.getAudioTracks()[0]
    ]);
  }

  async function applyMedia(r) {
    if (room !== r) return;
    const mic = r.mic?.getAudioTracks()[0];
    if (mic) mic.enabled = !(r.data?.muted && r.me !== r.data.owner);
    const desktopAudio = (r.program?.stream || r.screen)?.getAudioTracks()[0];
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
    if (r.camera || r.screen || r.program) addVideo('self', stream, true);
    else closeVideo('self');
  }

  function connectRoomPeers(r) {
    if (room !== r || !r.data) return;
    for (const [id, link] of r.links) {
      if (!r.members.some(m => m.id === id && m.peer === link.peer && eligible(r, m))) { r.links.delete(id); link.close(); closeVideo(id); }
    }
    for (const m of r.members) {
      if (!eligible(r, m) || !dialFrom(r, m) || r.links.has(m.id) || !safeId(m.peer)) continue;
      const link = r.peer.call(m.peer, outbound(r), { metadata: { shiinSocial: 'room', id: r.id, uid: r.me }, ...(r.kind === 'cinema' ? { sdpTransform: hiFiAudio } : {}) });
      if (link) wireRoom(r, m.id, link);
    }
  }

  // Cinema: áudio Opus estéreo em alta qualidade (o padrão do WebRTC é mono ~32 kbps, ruim para filme).
  function hiFiAudio(sdp) {
    const pt = (sdp.match(/a=rtpmap:(\d+) opus\/48000\/2/i) || [])[1];
    if (!pt) return sdp;
    return sdp.replace(new RegExp('a=fmtp:' + pt + ' ([^\\r\\n]*)'), (line, params) => {
      const extra = ['stereo=1', 'sprop-stereo=1', 'maxaveragebitrate=192000', 'cbr=0'].filter(x => !params.includes(x.split('=')[0] + '='));
      return extra.length ? line + ';' + extra.join(';') : line;
    });
  }

  function incomingRoom(link, metadata) {
    const r = room;
    if (!r || metadata.id !== r.id || r.links.has(metadata.uid)) return link.close();
    const m = r.members.find(m => m.id === metadata.uid && m.peer === link.peer);
    if (!m || !eligible(r, m) || dialFrom(r, m)) return link.close();
    link.answer(outbound(r), r.kind === 'cinema' ? { sdpTransform: hiFiAudio } : undefined);
    wireRoom(r, m.id, link);
  }

  function wireRoom(r, id, link) {
    r.links.set(id, link);
    link.on('stream', s => {
      if (room !== r || (r.kind === 'cinema' && id !== r.data.owner)) return;
      // Cinema: um pequeno "colchão" (~250 ms) evita travadinhas no filme; atraso não importa como no controle remoto.
      if (r.kind === 'cinema') try { link.peerConnection.getReceivers().forEach(x => { if ('jitterBufferTarget' in x) x.jitterBufferTarget = 250; }); } catch {}
      addVideo(id, s);
    });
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
      // Cinema: quem transmite manda uma cópia para cada pessoa; divide ~24 Mbps de upload entre elas (1 pessoa = 8 Mbps).
      const viewers = Math.max(1, r.data.members.length - 1);
      const film = relay ? 2000000 : Math.round(Math.min(8000000, Math.max(3000000, 24000000 / viewers)));
      if (r.kind === 'cinema') for (const sender of conn.getSenders().filter(x => x.track?.kind === 'audio')) {
        const p = sender.getParameters();
        if (!p.encodings?.length) continue;
        p.encodings[0].maxBitrate = 192000;
        await sender.setParameters(p);
      }
      for (const sender of conn.getSenders().filter(x => x.track?.kind === 'video')) {
        const p = sender.getParameters();
        if (!p.encodings?.length) continue;
        if (r.kind === 'cinema') p.degradationPreference = 'maintain-framerate'; // filme: fluido acima de tudo
        p.encodings[0].maxBitrate = r.kind === 'cinema' ? film : (group || relay ? 500000 : 1800000);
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
    if (r.kind === 'cinema' && !canPrepare()) return;
    if (r.screen) { stop(r.screen); r.screen = null; await applyMedia(r); renderStatus(); return; }
    if (!navigator.mediaDevices?.getDisplayMedia || !window.shiin) throw Error('Inicie o compartilhamento de tela no Shiin para Windows.');
    const request = {};
    r.sourceRequest = request;
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } }, audio: r.kind === 'cinema' });
    } catch (error) {
      if (error.name === 'NotAllowedError' || error.name === 'AbortError') throw Error('A transmissão não foi iniciada. Clique em Transmitir minha tela e escolha uma tela ou janela.');
      throw Error('O Windows não conseguiu capturar a fonte escolhida. Tente outra tela ou janela.');
    }
    if (r.kind === 'cinema' && stream.getAudioTracks().length) {
      const clean = await discordFreeAudio();
      if (clean) { // troca o som do PC inteiro pelo som sem o Discord
        stream.getAudioTracks().forEach(t => { t.stop(); stream.removeTrack(t); });
        stream.addTrack(clean.track);
        stream.shiinStopAudio = clean.stop;
      }
    }
    try {
      if (r.kind === 'cinema' && room === r && r.sourceRequest === request) {
        await claimCinema(r);
        if (room === r && r.sourceRequest === request && r.data.paused) await r.ref.update({ paused: false });
      }
    } catch (e) { stop(stream); throw e; }
    if (room !== r || r.sourceRequest !== request || (r.kind === 'cinema' && !canPresent(r))) return stop(stream);
    disposeFilm(r);
    r.screen = stream;
    try { // dica para o codificador: filme = movimento fluido; reunião = texto nítido; som = música
      stream.getVideoTracks()[0].contentHint = r.kind === 'cinema' ? 'motion' : 'detail';
      stream.getAudioTracks().forEach(t => { t.contentHint = 'music'; });
    } catch {}
    stream.getVideoTracks()[0].onended = () => {
      if (room !== r || r.screen !== stream) return;
      stop(stream); r.screen = null; applyMedia(r); renderStatus();
    };
    if (r.kind === 'cinema' && !stream.getAudioTracks().length) notice('O Windows iniciou a transmissão sem áudio do sistema.');
    await applyMedia(r);
    renderStatus();
  }

  function releaseFilm(program) {
    program.player.pause();
    stop(program.stream);
    program.player.removeAttribute('src');
    program.player.load();
    program.player.remove();
  }

  function disposeFilm(r) {
    if (!r.program) return;
    const program = r.program;
    r.program = null;
    releaseFilm(program);
  }

  function stopCinemaSource(r) {
    if (r.kind !== 'cinema') return;
    r.sourceRequest = null;
    disposeFilm(r);
    stop(r.screen);
    r.screen = null;
  }

  async function claimCinema(r) {
    if (room !== r || !canPrepare()) throw Error('Entre na chamada desta sala para iniciar a exibição.');
    if (canPresent(r)) return;
    await r.ref.update({ owner: r.me, paused: false });
    if (room !== r || !canPrepare()) throw Error('A sala foi encerrada antes de iniciar a exibição.');
    r.data = { ...r.data, owner: r.me, paused: false };
  }

  async function playFilm(r, plan) {
    if (plan?.kind !== 'file' || !plan.url) throw Error('Escolha um vídeo nesta sala primeiro.');
    if (room !== r || !canPrepare()) return;
    const player = el('video');
    if (!player.captureStream) throw Error('A reprodução de arquivos exige o Shiin para Windows.');
    const request = {};
    r.sourceRequest = request;
    const program = { player, name: plan.name };
    player.hidden = true;
    player.crossOrigin = 'anonymous';
    player.src = plan.url;
    document.body.append(player);
    try {
      // Load and validate the source before claiming the room or sending media.
      player.volume = 0;
      await player.play();
      program.stream = player.captureStream();
      if (!program.stream.getVideoTracks().length) throw Error('O arquivo precisa ter uma faixa de vídeo compatível.');
    } catch {
      releaseFilm(program);
      throw Error('O Shiin não conseguiu abrir este vídeo. Experimente MP4 ou WebM.');
    }
    player.pause();
    player.currentTime = 0;
    try {
      if (room !== r || r.sourceRequest !== request) { releaseFilm(program); return; }
      await claimCinema(r);
      if (room !== r || r.sourceRequest !== request || !canPresent(r)) { releaseFilm(program); return; }
      player.volume = 1;
      await player.play();
      if (room !== r || r.sourceRequest !== request || !canPresent(r)) { releaseFilm(program); return; }
    } catch (e) { releaseFilm(program); throw e; }
    disposeFilm(r);
    stop(r.screen);
    r.screen = null;
    r.program = program;
    player.addEventListener('ended', () => {
      if (room !== r || r.program !== program) return;
      disposeFilm(r);
      applyMedia(r);
      renderStatus();
    }, { once: true });
    if (r.data.paused) {
      try { await r.ref.update({ paused: false }); }
      catch (e) { if (r.program === program) disposeFilm(r); throw e; }
    }
    await applyMedia(r);
    renderStatus();
  }

  function preparedText(plan) {
    if (plan?.kind === 'file') return 'Vídeo selecionado · ' + plan.name;
    if (plan?.kind === 'missing') return 'Arquivo movido ou indisponível · ' + plan.name;
    if (plan?.kind === 'screen') return 'Transmissão de tela preparada';
    return 'Escolha a fonte da sessão';
  }

  function prepareCinema(card, slot) {
    const uid = D.uid();
    const state = el('p', 'Carregando fonte…', 'cinema-source-status');
    state.setAttribute('role', 'status');
    const details = el('details');
    details.open = true;
    details.append(el('summary', 'Preparar exibição'), state);
    let revision = 0;
    const read = async action => {
      const id = ++revision;
      const plan = await shiin.cinemaPlan(uid, slot, action);
      if (id === revision && card.isConnected && uid === D.uid() && plan) state.textContent = preparedText(plan);
    };
    details.append(row(button('Escolher arquivo do filme', () => read('file')), button('Preparar transmissão de tela', () => read('screen'))));
    details.append(el('p', 'Entre na chamada desta sala para iniciar a exibição no Windows.'));
    card.append(details);
    read('get').catch(() => { state.textContent = 'Não foi possível ler a fonte salva neste PC.'; });
  }

  async function pauseCinema(r) {
    if (!canPresent(r)) return;
    const paused = !r.data.paused;
    if (!paused && r.program) await r.program.player.play();
    try { await r.ref.update({ paused }); }
    catch (e) { if (!paused) r.program?.player.pause(); throw e; }
  }

  function drawRoomControls(target, r) {
    if (!r.data) { target.append(el('p', 'Entrando na sala…')); return; }
    const owner = r.me === r.data.owner;
    const roomLabel = r.kind === 'cinema' ? 'Você está na ' + Cinema.roomNames[r.id] : 'Reunião';
    target.append(el('p', roomLabel + ' · ' + r.data.members.length + '/6', r.kind === 'cinema' ? 'cinema-room-state' : null));
    if (r.kind === 'meeting') {
      const code = field('Código da sala', 32);
      code.value = r.id; code.readOnly = true; code.onfocus = () => code.select();
      target.append(code, button('Copiar código', async () => {
        if (window.shiin?.copy) await shiin.copy(r.id);
        else if (window.Android?.copySocial) Android.copySocial(r.id);
        else await navigator.clipboard.writeText(r.id);
        toast('Código copiado.');
      }));
    }
    target.append(button('Sair da sala', exitRoom));
    const list = el('div');
    target.append(list);
    for (const m of r.members.filter(m => r.data.members.includes(m.id) && isFresh(m.seen))) {
      const label = el('span', m.hand ? '✋ Conta Shiin' : 'Conta Shiin');
      U.name(m.id).then(n => { label.textContent = (m.hand ? '✋ ' : '') + n; });
      list.append(label, document.createTextNode('  '));
    }
    const full = button('Tela cheia', async () => {
      if (window.Android) { Android.setOrientation('landscape'); media.classList.toggle('sx-expanded'); return; }
      if (document.fullscreenElement) await document.exitFullscreen();
      else await media.requestFullscreen();
    });
    const tools = row(...(r.kind === 'meeting' ? [full] : []), button('Volume −', () => {
      if (r.program) r.program.player.volume = Math.max(0, r.program.player.volume - .15);
      media.querySelectorAll('video').forEach(v => { if (!v.muted) v.volume = Math.max(0, v.volume - .15); });
    }), button('Volume +', () => {
      if (r.program) r.program.player.volume = Math.min(1, r.program.player.volume + .15);
      media.querySelectorAll('video').forEach(v => { v.volume = Math.min(1, v.volume + .15); });
    }));
    if (r.kind === 'meeting') {
      tools.append(button(r.mic ? 'Desligar microfone' : 'Ligar microfone', () => toggleTrack(r, 'mic', { audio: true })), button(r.camera ? 'Desligar câmera' : 'Ligar câmera', () => toggleTrack(r, 'camera', { video: true })), button('Levantar ou baixar mão', async () => {
        const hand = r.members.find(m => m.id === r.me)?.hand;
        await memberDoc(r).update({ hand: !hand, seen: D.stamp() });
      }));
      if (owner) tools.append(button(r.data.muted ? 'Liberar microfones' : 'Silenciar participantes', () => r.ref.update({ muted: !r.data.muted })));
    }
    if (r.kind === 'meeting') {
      if (window.shiin) tools.append(button(r.screen ? 'Parar compartilhamento' : 'Compartilhar tela', () => shareScreen(r)));
    }
    if (r.kind === 'cinema') {
      const seat = r.data.seats?.[r.me];
      if (seat) target.append(el('p', 'Sua poltrona · ' + seat));
      else target.append(button('Ocupar uma poltrona livre', () => sitCinema(r)));
      if (!r.data.owner) target.append(el('p', 'Aguardando o dono iniciar a sessão.'));
      if (canPrepare()) {
        target.append(el('p', preparedText(r.plan)));
        tools.append(button('Escolher arquivo do filme', async () => {
          r.planEdited = true;
          const plan = await shiin.cinemaPlan(r.me, r.id, 'file');
          if (room === r && plan) { r.plan = plan; renderStatus(); }
        }), button(r.screen ? 'Parar transmissão' : 'Transmitir minha tela', () => shareScreen(r)));
        if (r.plan?.kind === 'file' && !r.program) tools.append(button('Exibir filme selecionado', () => playFilm(r, r.plan), 'primary'));
      }
      if (canPresent(r)) {
        if (r.program || r.screen) tools.append(button(r.data.paused ? 'Retomar exibição' : 'Pausar exibição', () => pauseCinema(r)));
        if (r.program) tools.append(button('Encerrar vídeo', async () => { disposeFilm(r); await applyMedia(r); renderStatus(); }));
        if (r.program) target.append(el('p', 'Em exibição · ' + r.program.name));
      }
      for (const emoji of U.emojis) tools.append(button(emoji, () => D.sendMessage(roomMessages(r), emoji)));
    }
    target.append(tools);
  }

  U.register('calls', 'Chamadas', dialPanel);
  const roomMessages = r => 'rooms/' + r.id + (r.show ? '/shows/' + r.show : '') + '/msgs';
  function roomPanel(target, kind) {
    statusPanel = el('div');
    target.append(statusPanel);
    if (room && room.kind !== kind) {
      target.append(button('Voltar à sala em andamento', () => U.show(roomPage(room))));
    } else if (!room && kind === 'cinema') {
      Cinema.lobby(target, enterRoom, deferCinemaEntry, canPrepare() ? prepareCinema : null);
    } else if (!room) {
      const code = field('Código recebido', 32);
      target.append(row(button('Criar reunião', () => enterRoom('meeting'), 'primary'),
        code, button('Entrar', () => {
          const entered = code.value.trim().toLowerCase();
          if (!codePattern.test(entered)) throw Error('Informe o código da reunião.');
          return enterRoom('meeting', entered);
        })));
    } else {
      const path = roomMessages(room);
      if (room.kind !== 'cinema' || room.show) U.timeline(target, { path, react: true, send: text => D.sendMessage(path, text), onNew: message => {
        if (room?.kind !== 'cinema' || !U.emojis.includes(message.text)) return;
        const reaction = el('span', message.text, 'sx-reaction');
        media.append(reaction);
        reaction.addEventListener('animationend', () => reaction.remove(), { once: true });
      } });
    }
    renderStatus();
  }
  U.register('rooms', 'Reuniões', target => roomPanel(target, 'meeting'));
  U.register('cinema', 'Cinema', target => roomPanel(target, 'cinema'));
  ShiinAuth.onReady.push(startInbox);
  ShiinAuth.onLock.push(() => {
    generation++;
    stopInbox?.(); stopInbox = null; pending = [];
    endCall(false); leaveRoom(false);
    deferCinemaEntry = false;
    Cinema.reset();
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
