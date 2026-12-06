(function () {
  'use strict';
  const U = ShiinSocial, D = ShiinSocialData, { el, row, button, field } = U;
  const dark = 'Sala de cinema';
  const roomNames = { sala1: 'Sala 1', sala2: 'Sala 2' };
  let discordSession, stage, mode = 'room';
  try { if (localStorage.getItem('shiin-cinema-view') === 'screen') mode = 'screen'; } catch {}

  function endpoint() {
    try {
      const url = new URL(window.SHIIN_CINEMA_ENDPOINT);
      if (url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) return url.origin;
    } catch {}
    return '';
  }

  async function api(action, body, token) {
    const root = endpoint();
    if (!root) throw Error('O dono ainda precisa configurar o canal de voz do Cinema.');
    const response = await fetch(root + '/cinema/' + action, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(body)
    });
    if (response.status === 429) throw Error('Aguarde alguns segundos antes de verificar novamente.');
    if (!response.ok) throw Error('A verificação do Discord ficou indisponível.');
    return response.json();
  }

  async function openDiscord(value) {
    const url = new URL(value);
    const allowed = url.pathname === '/oauth2/authorize' || /^\/channels\/\d{16,22}\/\d{16,22}$/.test(url.pathname);
    if (url.origin !== 'https://discord.com' || !allowed) throw Error('Endereço do Discord inválido.');
    if (window.shiin) {
      if (!await shiin.openCinemaDiscord(url.href)) throw Error('Não foi possível abrir o Discord no navegador.');
    } else if (window.Android) Android.openCinemaDiscord(url.href);
    else window.open(url.href, '_blank', 'noopener,noreferrer');
  }

  async function checkDiscord() {
    const session = discordSession;
    if (!session || session.uid !== ShiinAuth.user?.uid) return { status: 'login' };
    const result = await api('verify', { flow: session.flow, proof: session.proof });
    if (session !== discordSession || session.uid !== ShiinAuth.user?.uid) return { status: 'login' };
    if (result.status === 'expired') { discordSession = null; return { status: 'login' }; }
    if (!['pending', 'voice', 'ok'].includes(result.status)) throw Error('Não foi possível confirmar a chamada do Discord.');
    if (result.status === 'ok' && !Object.hasOwn(roomNames, result.room)) throw Error('O Discord retornou uma sala desconhecida.');
    return result;
  }

  const explain = {
    login: 'Entre com seu Discord para iniciar.',
    pending: 'Conclua a autorização do Discord no navegador e volte ao Shiin.',
    voice: 'Entre na chamada Sala 1 ou Sala 2 do Discord. O Shiin vai identificar a sala.',
    ok: 'Abrindo '
  };

  function viewControls(scene) {
    const distant = button('Visão da sala', () => scene.setMode('room'));
    const screen = button('Preencher tela', () => scene.setMode('screen'));
    const controls = row(distant, screen);
    controls.classList.add('cinema-views');
    return { distant, screen, controls };
  }

  function buildStage(video, preview = false) {
    const shell = el('section', null, 'cinema-stage');
    shell.setAttribute('aria-label', dark);
    const room = el('div', null, 'cinema-venue');
    const marquee = el('header', null, 'cinema-marquee');
    const roomLabel = el('small'), film = el('h3'), time = el('time');
    marquee.append(roomLabel, film, time);
    marquee.hidden = true;
    const screen = el('div', null, 'cinema-display');
    const empty = el('p', preview ? 'SHIIN CINEMA' : 'Aguardando a transmissão', 'cinema-empty');
    screen.append(empty);
    if (video) screen.append(video);
    const audience = el('div', null, 'cinema-audience');
    const scene = { shell, seats: [], program(data, slot) {
      marquee.hidden = !slot;
      roomLabel.textContent = roomNames[slot] || '';
      film.textContent = data?.title || 'Programação a definir';
      showTime(time, data);
    }, setMode(value) {
      if (value !== 'screen' && value !== 'room') return;
      mode = value;
      try { localStorage.setItem('shiin-cinema-view', mode); } catch {}
      shell.dataset.view = mode;
      views.distant.setAttribute('aria-pressed', String(mode === 'room'));
      views.screen.setAttribute('aria-pressed', String(mode === 'screen'));
    } };
    const views = viewControls(scene);
    const full = button('Tela cheia', async () => {
      if (shell.classList.contains('cinema-immersive')) { shell.classList.remove('cinema-immersive'); return; }
      if (document.fullscreenElement === shell) { await document.exitFullscreen(); return; }
      if (window.Android || !shell.requestFullscreen) {
        window.Android?.setOrientation('landscape');
        shell.classList.add('cinema-immersive');
        return;
      }
      await shell.requestFullscreen();
    });
    if (!preview) views.controls.append(full);
    for (let i = 0; i < 6; i++) {
      const chair = el('li', null, 'cinema-chair');
      chair.style.setProperty('--walk', i % 3 === 0 ? '65px' : '-65px');
      chair.append(el('span', null, 'cinema-chair-back'));
      const select = button(String(i + 1), async () => scene.onSeat?.(i + 1));
      select.classList.add('cinema-seat-select');
      select.setAttribute('aria-label', 'Escolher poltrona ' + (i + 1));
      select.hidden = true;
      chair.append(select);
      const figure = el('div', null, 'cinema-figure');
      const avatar = el('span', '👤', 'cinema-avatar');
      figure.append(avatar, el('span', null, 'cinema-legs'));
      const name = el('span', '', 'cinema-seat-name');
      chair.append(figure, name);
      chair.setAttribute('aria-label', 'Poltrona vazia');
      audience.append(chair);
      scene.seats.push({ chair, figure, avatar, name, select, uid: '' });
    }
    audience.setAttribute('role', 'list');
    audience.setAttribute('aria-label', 'Poltronas da sala');
    room.append(screen, audience);
    shell.append(marquee, room, views.controls);
    scene.setMode(mode);
    return scene;
  }

  function markSeats(scene, places, present, me) {
    const ids = Array(6).fill('');
    for (const [uid, seat] of Object.entries(places)) {
      if (present.has(uid) && Number.isInteger(seat) && seat >= 1 && seat <= 6) ids[seat - 1] = uid;
    }
    const previous = scene.seats.map(seat => seat.uid);
    scene.seats.forEach((seat, i) => {
      const uid = ids[i] || '';
      seat.select.hidden = !scene.onSeat || !!uid;
      if (seat.uid === uid) return;
      seat.uid = uid;
      seat.chair.classList.toggle('occupied', !!uid);
      seat.chair.classList.toggle('own-seat', uid === me && !!uid);
      seat.name.textContent = uid ? (uid === me ? 'Você' : 'Convidado') : '';
      seat.chair.setAttribute('aria-label', uid ? 'Poltrona ocupada' : 'Poltrona vazia');
      seat.avatar.textContent = '👤';
      if (!uid) return;
      seat.figure.getAnimations?.().forEach(animation => animation.cancel());
      const from = previous.indexOf(uid);
      const distance = from >= 0 ? scene.seats[from].chair.offsetLeft - seat.chair.offsetLeft : (i % 3 === 0 ? 75 : -75);
      const vertical = from >= 0 ? scene.seats[from].chair.offsetTop - seat.chair.offsetTop : 48;
      seat.figure.animate?.([
        { transform: `translate(${distance}px, ${vertical}px) scale(1.18)`, opacity: from < 0 ? 0 : 1 },
        { transform: `translate(${distance * .65}px, ${vertical * .65 - 4}px) scale(1.14)`, opacity: 1, offset: .29 },
        { transform: `translate(${distance * .3}px, ${vertical * .3 + 3}px) scale(1.1)`, opacity: 1, offset: .53 },
        { transform: 'translate(0, -7px) scale(1.05)', opacity: 1, offset: .8 },
        { transform: 'translate(0, 0) scale(1)', opacity: 1 }
      ], { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1050, easing: 'ease-out' });
      Promise.all([U.name(uid), U.socialProfile(uid)]).then(([name, profile]) => {
        if (seat.uid !== uid) return;
        seat.name.textContent = uid === me ? 'Você' : name;
        seat.avatar.textContent = profile.avatar || '👤';
        seat.chair.setAttribute('aria-label', 'Poltrona de ' + seat.name.textContent);
      });
    });
  }

  function showStage(parent, video, r, present, onSeat) {
    if (!stage || stage.room !== r || !stage.shell.isConnected) {
      clearStage();
      stage = buildStage(video);
      stage.room = r;
      parent.prepend(stage.shell);
      if (r.id) {
        const current = stage;
        current.program(r.feature, r.id);
        if (!r.feature) current.stopProgramme = watchProgramme(r.id, data => current.program(data, r.id));
      }
    }
    stage.onSeat = onSeat;
    markSeats(stage, r.data.seats || {}, present, r.me);
  }

  function clearStage() {
    stage?.stopProgramme?.();
    stage?.shell.remove();
    stage = null;
  }

  function watchProgramme(slot, next) {
    return D.doc('cinemaSchedule/' + slot).onSnapshot(s => next(s.data()), () => next(null));
  }

  function showTime(element, data) {
    const when = D.ms(data?.startsAt);
    element.hidden = !when;
    element.dateTime = when ? new Date(when).toISOString() : '';
    element.textContent = when ? new Date(when).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
  }

  function programme(target) {
    const schedule = el('section', null, 'cinema-schedule');
    schedule.setAttribute('aria-label', 'Programação do Cinema');
    target.append(schedule);
    for (const [slot, label] of Object.entries(roomNames)) {
      const card = el('article', null, 'cinema-programme'), title = el('h3', 'Programação a definir'), time = el('time');
      card.append(el('small', label), title, time);
      let editor = null;
      if (ShiinAuth.user?.role === 'admin') {
        const name = field('Título · ' + label, 90), start = field('Data e hora · ' + label, 16);
        start.type = 'datetime-local';
        editor = { name, start, modified: false };
        for (const input of [name, start]) input.oninput = () => { editor.modified = true; };
        const save = button('Salvar anúncio', async () => {
          const value = name.value.trim();
          if (!value) throw Error('Digite o título da sessão.');
          const date = start.value ? Date.parse(start.value) : null;
          if (date !== null && !Number.isFinite(date)) throw Error('Informe uma data e hora válidas.');
          await D.doc('cinemaSchedule/' + slot).set({ title: value, startsAt: date === null ? null : firebase.firestore.Timestamp.fromMillis(date), editedAt: D.stamp() });
          editor.modified = false;
        });
        const edit = el('details'); edit.append(el('summary', 'Editar programação'), row(name, start, save)); card.append(edit);
      }
      schedule.append(card);
      U.listen(watchProgramme(slot, data => {
        title.textContent = data?.title || 'Programação a definir';
        showTime(time, data);
        if (editor && !editor.modified) {
          editor.name.value = data?.title || '';
          const when = D.ms(data?.startsAt);
          editor.start.value = when ? new Date(when - new Date(when).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
        }
      }));
    }
  }

  function exitFullscreen() {
    if (!stage?.shell.classList.contains('cinema-immersive')) return false;
    stage.shell.classList.remove('cinema-immersive');
    return true;
  }

  function lobby(target, enter, manualOnly) {
    programme(target);
    const preview = buildStage(null, true);
    target.append(preview.shell);
    const status = el('p', endpoint() ? 'Entre na chamada Sala 1 ou Sala 2 do Discord para abrir o cinema correspondente.' : 'O canal do Discord ainda precisa ser configurado pelo dono.', 'cinema-status');
    status.setAttribute('role', 'status');
    target.append(status);
    if (!endpoint()) return;
    const auth = button('Entrar com Discord', async () => {
      const user = firebase.auth().currentUser;
      if (!user) throw Error('Entre na sua conta do Shiin.');
      const value = await api('start', {}, await user.getIdToken());
      if (user.uid !== ShiinAuth.user?.uid || !target.isConnected) return;
      discordSession = { uid: user.uid, flow: value.flow, proof: value.proof, voices: value.voices };
      manualOnly = false;
      await openDiscord(value.authorize);
      status.textContent = explain.pending;
      confirm.disabled = false;
      auth.textContent = 'Trocar conta Discord';
    }, 'primary');
    let checking = false;
    const join = async () => {
      if (checking || !target.isConnected) return;
      checking = true;
      try {
        const state = await checkDiscord();
        if (!target.isConnected) return;
        status.textContent = state.status === 'ok' ? explain.ok + roomNames[state.room] + '…' : explain[state.status];
        if (state.status === 'ok') await enter('cinema', state.room);
      } finally { checking = false; }
    };
    const confirm = button('Verificar minha chamada', async () => { manualOnly = false; await join(); });
    confirm.disabled = !discordSession;
    const server = 'https://discord.com/channels/1531714593951453204/';
    target.append(row(auth, confirm), row(
      button('Abrir Sala 1 no Discord', () => openDiscord(discordSession?.voices?.sala1 || server + '1531714597344645223')),
      button('Abrir Sala 2 no Discord', () => openDiscord(discordSession?.voices?.sala2 || server + '1531714597344645224'))));
    const checkWhenVisible = () => {
      if (!manualOnly && discordSession && !document.hidden) join().catch(e => { if (target.isConnected) status.textContent = e.message; });
    };
    const timer = setInterval(checkWhenVisible, 6000);
    document.addEventListener('visibilitychange', checkWhenVisible);
    window.addEventListener('focus', checkWhenVisible);
    U.listen(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', checkWhenVisible);
      window.removeEventListener('focus', checkWhenVisible);
    });
    checkWhenVisible();
  }

  window.ShiinCinema = { showStage, clearStage, lobby, checkDiscord, exitFullscreen, roomNames,
    reset: () => { discordSession = null; clearStage(); } };
})();
