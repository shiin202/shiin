(function () {
  'use strict';
  const D = window.ShiinSocialData;
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const button = (label, action, kind = 'ghost') => {
    const b = el('button', label, kind);
    b.type = 'button';
    b.onclick = async () => {
      if (b.disabled) return;
      b.disabled = true;
      try { await action(b); } catch (e) { notice(e.code === 'permission-denied' ? 'Acesso negado. Confira as regras e a permissão da sua conta.' : e.message || 'Não foi possível concluir.'); }
      finally { b.disabled = false; }
    };
    return b;
  };
  const notify = (title, text) => {
    toast(title + (text ? ' · ' + text : ''));
    if (!document.hidden) return;
    try {
      if (window.Android?.notifySocial) Android.notifySocial(title, text || '');
      else window.shiin?.notifySocial?.(title, text || '');
    } catch {}
  };
  const notice = text => toast(String(text), 'err');
  const row = (...items) => { const r = el('div', null, 'sx-row'); r.append(...items); return r; };
  const field = (placeholder, max) => { const e = el('input'); e.placeholder = placeholder; e.setAttribute('aria-label', placeholder); e.maxLength = max; return e; };
  const format = date => D.ms(date) ? new Date(D.ms(date)).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'Enviando…';
  const emojis = ['👍', '❤️', '😂', '🎉', '🔥'];
  const labels = { geral: 'Geral', duvidas: 'Dúvidas', otimizacao: 'Otimização', novidades: 'Novidades', jogos: 'Jogos' };
  const profileNames = new Map();
  const socialProfiles = new Map();
  const panels = new Map();
  const root = el('section', null, 'sx-overlay');
  root.hidden = true;
  root.setAttribute('aria-label', 'Comunicação do Shiin');
  const body = el('div', null, 'sx-content'), title = el('h2'), header = row(title, button('Fechar', hide));
  const nav = row();
  header.classList.add('sx-header');
  root.append(header, nav, body);
  document.body.append(root);
  let current = '', generation = 0, stopView = [], stopBase = [], chatRows = [], ready = false;
  let contacts = [], refreshList = null, supportHistory = [];
  let baseAccount = '';
  let activeChat = null;

  function hide() {
    root.hidden = true;
    leaveView();
    root.dispatchEvent(new Event('socialview'));
  }

  function leaveView() {
    generation++;
    stopView.splice(0).forEach(stop => stop());
    refreshList = null;
    activeChat = null;
    current = '';
  }

  function show(key) {
    if (!ready) return notice('Entre na sua conta para continuar.');
    if (!panels.has(key)) return;
    leaveView();
    current = key;
    root.hidden = false;
    const p = panels.get(key);
    title.textContent = p.label;
    body.replaceChildren();
    body.scrollTop = 0;
    nav.querySelectorAll('button').forEach(b => b.classList.toggle('primary', b.dataset.panel === key));
    const id = generation;
    Promise.resolve(p.render(body, id)).catch(e => { if (id === generation) notice(e.message); });
    root.dispatchEvent(new Event('socialview'));
  }

  function register(key, label, render, visible = () => true) {
    panels.set(key, { label, render, visible });
    drawNav();
  }

  function drawNav() {
    nav.replaceChildren(...[...panels.entries()].filter(([, p]) => p.visible()).map(([key, p]) => {
      const tab = button(p.label, () => show(key));
      tab.dataset.panel = key;
      return tab;
    }));
  }

  async function name(id) {
    if (id === baseAccount) return ShiinAuth.user?.nick || 'Você';
    if (!profileNames.has(id)) {
      profileNames.set(id, D.profile(id).then(p => p.nick || 'Conta Shiin').catch(() => 'Conta Shiin'));
    }
    return profileNames.get(id);
  }

  function socialProfile(id) {
    if (!socialProfiles.has(id)) socialProfiles.set(id, D.doc('socialProfiles/' + id).get().then(s => s.data() || {}).catch(() => ({})));
    return socialProfiles.get(id);
  }

  function listen(stop) { stopView.push(stop); }
  const countKey = (chat, account = baseAccount) => 'shiin-social-read:' + account + ':' + chat;
  const incomingCount = chat => chat.a === baseAccount ? chat.sentB : chat.sentA;
  function unread(chat) {
    return Math.max(0, incomingCount(chat) - (Number(localStorage.getItem(countKey(chat.id))) || 0));
  }

  function seen() {
    if (!activeChat || document.hidden || root.hidden) return;
    const chat = chatRows.find(c => c.id === activeChat.id);
    if (!chat || !unread(chat)) return;
    localStorage.setItem(countKey(chat.id), String(incomingCount(chat)));
    D.state(chat.id, { seen: D.stamp() }).catch(() => {});
    refreshList?.();
  }

  async function getContacts() {
    contacts = await D.listFriends();
    return contacts;
  }

  function saveFile(file) {
    const safe = file.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 100);
    const fileName = /^[. ]*$/.test(safe) || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(safe) ? 'arquivo' : safe;
    if (window.Android?.fileOpen) {
      const id = 'chat-' + crypto.randomUUID();
      if (!Android.fileOpen(id, 'Shiin-' + id.slice(5, 13) + '-' + fileName)) throw Error('Não foi possível salvar em Downloads.');
      let ok = true;
      for (let i = 0; i < file.data.length; i += 32768) ok = Android.fileChunk(id, file.data.slice(i, i + 32768)) && ok;
      const where = Android.fileClose(id);
      if (!ok || !where) throw Error('O arquivo não foi salvo por completo.');
      toast('Salvo em ' + where);
      return;
    }
    const bytes = Uint8Array.from(atob(file.data), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    const link = el('a');
    link.href = url; link.download = fileName;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function timeline(target, options) {
    const id = generation, list = el('div', null, 'sx-messages'), status = el('p', '', 'muted');
    list.setAttribute('role', 'log');
    list.setAttribute('aria-busy', 'true');
    const text = el('textarea'); text.maxLength = 2000; text.placeholder = 'Escreva uma mensagem'; text.setAttribute('aria-label', 'Mensagem');
    const file = el('input'); file.type = 'file'; file.setAttribute('aria-label', 'Anexo de até 128 KB');
    const selection = el('p', '', 'muted');
    const entries = new Map();
    let cursor, reply = '', hasOlder = false, typingAt = 0, received = false;
    const composer = row(...emojis.map(emoji => button(emoji, () => { text.value = (text.value + emoji).slice(0, 2000); text.focus(); })));
    const send = button('Enviar', async () => {
      if (!text.value.trim() && !file.files.length) return;
      const data = await D.attachment(options.files ? file.files[0] : null);
      if (id !== generation) return;
      await options.send(text.value, data, reply);
      if (id !== generation) return;
      text.value = ''; file.value = ''; reply = ''; selection.textContent = '';
    }, 'primary');
    const older = button('Carregar anteriores', async () => {
      if (!cursor || !hasOlder) return;
      const snapshot = await D.older(options.path, cursor);
      if (id !== generation) return;
      snapshot.docs.forEach(d => entries.set(d.id, d.data()));
      cursor = snapshot.docs.at(-1) || cursor;
      hasOlder = snapshot.size === 50;
      render(false);
    });
    const render = scroll => {
      const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 50;
      older.hidden = !hasOlder;
      const nodes = [];
      const sorted = [...entries].sort((a, b) => D.ms(a[1].at) - D.ms(b[1].at) || a[0].localeCompare(b[0]));
      for (const [mid, m] of sorted) {
        const item = el('article', null, 'sx-message' + (m.from === baseAccount ? ' sx-mine' : ''));
        const who = el('b', m.from === baseAccount ? 'Você' : 'Conta Shiin');
        name(m.from).then(n => { who.textContent = n; });
        const avatar = el('span', '👤');
        if (options.avatars) socialProfile(m.from).then(p => { avatar.textContent = p.avatar || '👤'; });
        const info = row(...(options.avatars ? [avatar] : []), who, el('small', format(m.at)));
        if (options.readAt && m.from === baseAccount && D.ms(m.at) > 0 && options.readAt() >= D.ms(m.at)) info.append(el('small', 'Visto'));
        item.append(info);
        if (m.reply) item.append(el('small', 'Em resposta a: ' + (entries.get(m.reply)?.text || 'mensagem anterior').slice(0, 100)));
        if (m.text) item.append(el('p', m.text));
        if (m.file) {
          item.append(button('Salvar ' + m.file.name, () => saveFile(m.file)));
          const mime = m.file.data.startsWith('iVBORw0KGgo') ? 'image/png' : m.file.data.startsWith('/9j/') ? 'image/jpeg' : '';
          if (mime) item.append(button('Ver foto', b => {
            const image = el('img'); image.alt = m.file.name;
            image.src = 'data:' + mime + ';base64,' + m.file.data;
            b.replaceWith(image);
          }));
        }
        if (options.reply || options.react || options.moderate) {
          const tools = row();
          if (options.reply) tools.append(button('Responder', () => {
            reply = mid; selection.textContent = 'Respondendo: ' + String(m.text).slice(0, 90); text.focus();
          }));
          if (options.react) {
            for (const emoji of emojis) {
              const n = Object.values(m.reactions || {}).filter(x => x === emoji).length;
              tools.append(button(emoji + (n ? ' ' + n : ''), () => D.react(options.path + '/' + mid, emoji)));
            }
          }
          if (options.moderate) tools.append(button('Apagar', async () => {
            if (window.confirm('Apagar esta mensagem para todos?')) await D.doc(options.path + '/' + mid).delete();
          }), button('Silenciar por 1 hora', async () => {
            if (window.confirm('Silenciar esta conta na comunidade por 1 hora?')) await D.doc('communityMutes/' + m.from).set({ until: firebase.firestore.Timestamp.fromMillis(Date.now() + 3600000) });
          }));
          item.append(tools);
        }
        nodes.push(item);
      }
      list.replaceChildren(...nodes);
      if (scroll && atBottom) list.scrollTop = list.scrollHeight;
    };
    if (options.typing) text.oninput = () => {
      const at = Date.now(); if (at - typingAt < 4000) return; typingAt = at;
      options.typing().catch(() => {});
    };
    target.append(status, older, list);
    if (options.canSend !== false) target.append(selection, text, composer, ...(options.files ? [file] : []), send);
    older.hidden = true;
    listen(D.watchPage(options.path, snapshot => {
      if (id !== generation) return;
      for (const change of snapshot.docChanges()) {
        if (received && change.type === 'added') options.onNew?.(change.doc.data());
        if (change.type === 'removed') {
          D.doc(options.path + '/' + change.doc.id).get().then(s => {
            if (id === generation && !s.exists) { entries.delete(change.doc.id); render(false); }
          }).catch(() => {});
        }
      }
      received = true;
      list.removeAttribute('aria-busy');
      snapshot.docs.forEach(d => entries.set(d.id, d.data()));
      if (!cursor) { cursor = snapshot.docs.at(-1); hasOlder = snapshot.size === 50; }
      status.textContent = entries.size ? '' : 'Nenhuma mensagem.';
      render(true);
      options.onMessages?.();
    }, e => {
      if (id !== generation) return;
      list.removeAttribute('aria-busy');
      status.textContent = e.code === 'permission-denied' ? 'Conversas indisponíveis para esta conta ou regras ainda não publicadas.' : 'Não foi possível carregar as mensagens.';
    }));
    return render;
  }

  function chatWith(to, nick) {
    show('chat');
    openChat(body, to, nick).catch(e => notice(e.message));
  }

  async function openChat(target, to, nick) {
    const id = D.pair(baseAccount, to);
    const view = ++generation;
    stopView.splice(0).forEach(stop => stop());
    const heading = el('h3', nick || await name(to));
    if (view !== generation) return;
    const hint = el('p', '', 'muted');
    const thread = el('div');
    const profileLine = el('p', '', 'muted');
    target.replaceChildren(row(button('Voltar às conversas', () => show('chat')), heading), profileLine, hint, thread);
    socialProfiles.delete(to);
    socialProfile(to).then(p => { profileLine.textContent = [p.avatar, p.status, p.bio].filter(Boolean).join(' · '); });
    activeChat = { id, to };
    refreshList = null;
    let seenAt = 0, typer = 0, attached = false;
    const draw = () => {
      if (attached || !chatRows.some(x => x.id === id)) return;
      attached = true;
      thread.replaceChildren();
      const redraw = timeline(thread, { path: 'chats/' + id + '/msgs', send: (text, file) => D.sendChat(to, text, file), files: true,
        readAt: () => seenAt, typing: () => D.state(id, { typingAt: D.stamp() }), onMessages: seen });
      listen(D.watchState(id, to, state => {
        seenAt = D.ms(state.seen); typer = D.ms(state.typingAt);
        hint.textContent = Date.now() - typer < 6500 ? 'Digitando…' : '';
        redraw(true);
      }, () => {}));
      const timer = setInterval(() => { if (Date.now() - typer >= 6500) hint.textContent = ''; }, 1000);
      listen(() => clearInterval(timer));
    };
    refreshList = () => { draw(); seen(); };
    if (!chatRows.some(x => x.id === id)) {
      const text = el('textarea'); text.maxLength = 2000; text.placeholder = 'Comece a conversa'; text.setAttribute('aria-label', text.placeholder);
      const file = el('input'); file.type = 'file'; file.setAttribute('aria-label', 'Anexo de até 128 KB');
      thread.append(text, file, button('Enviar primeira mensagem', async () => {
        if (!text.value.trim() && !file.files.length) return;
        await D.sendChat(to, text.value, await D.attachment(file.files[0]));
      }, 'primary'));
    }
    draw();
  }

  register('chat', 'Conversas', async (target, id) => {
    const list = el('div'), friends = el('div');
    target.append(el('h3', 'Recentes'), list, el('h3', 'Amigos'), friends);
    refreshList = () => {
      if (id !== generation) return;
      list.replaceChildren();
      chatRows.forEach(chat => {
        const to = chat.a === baseAccount ? chat.b : chat.a;
        const b = button((unread(chat) ? '(' + unread(chat) + ') ' : '') + (chat.preview || 'Conversa'), async () => openChat(target, to, await name(to)));
        const n = el('b', 'Conta Shiin');
        name(to).then(x => { n.textContent = x; });
        list.append(row(n, b, el('small', format(chat.at))));
      });
      if (!chatRows.length) list.append(el('p', 'Nenhuma conversa recente.', 'muted sx-empty'));
    };
    refreshList();
    const people = await getContacts();
    if (id !== generation) return;
    friends.append(...people.map(f => {
      const contact = button(f.nick || 'Amigo', () => openChat(target, f.id));
      Promise.all([socialProfile(f.id), name(f.id)]).then(([p, n]) => { contact.textContent = [p.avatar, n, p.status].filter(Boolean).join(' · '); });
      return contact;
    }));
    if (!people.length) friends.append(el('p', 'Adicione um amigo na aba Amigos para conversar.', 'muted'));
  });

  register('community', 'Comunidade', target => {
    const channels = row(), content = el('div');
    target.append(channels, content);
    const switchTo = key => {
      generation++;
      stopView.splice(0).forEach(stop => stop());
      content.replaceChildren(el('h3', '#' + labels[key]));
      const admin = ShiinAuth.user?.role === 'admin';
      timeline(content, { path: 'community/' + key + '/msgs', reply: true, react: true, avatars: true, moderate: admin, canSend: key !== 'novidades' || admin,
        send: (text, file, reply) => D.sendMessage('community/' + key + '/msgs', text, file, reply) });
    };
    for (const [key, label] of Object.entries(labels)) channels.append(button('# ' + label, () => switchTo(key)));
    switchTo('geral');
  });

  const guide = [
    [/atualiz|versão|instal/i, 'No PC, abra Procurar atualização. No Android, o botão abre o APK no navegador. Se houver aviso de segurança, confira a origem e fale com o suporte.'],
    [/senha|login|código|conta/i, 'Entre com seu e-mail e senha. Para ativar uma conta nova, peça um código de acesso ao dono do Shiin. Nunca envie a senha pelo chat.'],
    [/limp|otimiz|defender|disco/i, 'Comece por Diagnóstico e Segurança no Windows. Durante uma sessão remota, abra Otimizar no celular para ver as ações que o PC oferece.'],
    [/conect|remot|tela|turn|pc/i, 'Abra Acesso Remoto no PC e use o ID de nove dígitos. Peça ao dono do computador para aceitar a sessão. Se uma sessão anterior ficou aberta, use Encerrar acesso ou pedido preso.']
  ];

  function localAnswer(q) {
    return guide.find(([pattern]) => pattern.test(q))?.[1] || 'O guia não encontrou uma resposta. Você pode enviar a dúvida ao dono do Shiin.';
  }

  function helpTopic(q) {
    const topics = [[/atualiz|versão|instal/i, 'Atualização'], [/senha|login|código|conta/i, 'Conta'],
      [/remot|conect|tela/i, 'Acesso remoto'], [/otimiz|limp|disco|lento/i, 'Otimização']];
    return topics.find(([pattern]) => pattern.test(q))?.[1] || 'Outros';
  }

  async function answer(q) {
    const endpoint = window.SHIIN_SOCIAL_AI_ENDPOINT;
    if (!endpoint || !/^https:\/\//.test(endpoint)) return localAnswer(q);
    if (!window.confirm('Enviar esta pergunta ao Gemini? Evite incluir senhas, códigos de acesso ou dados pessoais.')) return localAnswer(q);
    try {
      const token = await firebase.auth().currentUser.getIdToken();
      const response = await fetch(endpoint, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q }), signal: AbortSignal.timeout(12000)
      });
      if (!response.ok) throw Error();
      const out = await response.json();
      return String(out.answer || '').trim().slice(0, 1800) || localAnswer(q);
    } catch { return 'Assistente indisponível. ' + localAnswer(q); }
  }

  async function sendHelp(text, withHistory = false) {
    const id = await D.openTicket();
    const history = withHistory ? supportHistory.map(x => x.who + ': ' + x.text).join('\n').slice(-1450) + '\n\n' : '';
    if (text || history) await D.sendMessage('support/' + id + '/msgs', history + text);
    if (text || history) await D.doc('support/' + id).update({ at: D.stamp(), from: baseAccount, topic: helpTopic(text || supportHistory.findLast(x => x.who === 'Você')?.text || '') });
    show('ticket');
  }

  register('help', 'Ajuda', target => {
    const prompt = field('Como posso ajudar?', 500), result = el('div', null, 'sx-messages');
    target.append(result, prompt, row(button('Perguntar', async () => {
      const q = prompt.value.trim();
      if (!q) return;
      prompt.value = '';
      const reply = await answer(q);
      supportHistory.push({ who: 'Você', text: q }, { who: 'Assistente', text: reply });
      supportHistory = supportHistory.slice(-8);
      result.append(el('p', 'Você: ' + q), el('p', 'Assistente: ' + reply));
      result.scrollTop = result.scrollHeight;
    }, 'primary'), button('Chamar o Shiin', async () => {
      if (supportHistory.length && !window.confirm('Enviar seu histórico de ajuda ao dono do Shiin?')) return;
      await sendHelp(prompt.value.trim(), true);
    }), button('Ver meu chamado', () => show('ticket'))));
    if (window.Android?.enableSocialNotifications) target.append(button('Permitir notificações do Shiin', () => Android.enableSocialNotifications()));
    if (window.shiin) target.append(button('Pedir ajuda com acesso remoto', async () => {
      const pc = await D.profile(baseAccount);
      if (!/^\d{9}$/.test(pc.pcId || '')) throw Error('Abra a tela Acesso Remoto e aguarde aparecer seu ID.');
      if (!window.confirm('Enviar ao dono o ID deste PC? Você ainda decide se aceita a conexão.')) return;
      const id = await D.openTicket();
      await D.doc('support/' + id).update({ remotePc: pc.pcId, remoteAt: D.stamp(), from: baseAccount, at: D.stamp() });
      await sendHelp('Solicito ajuda por acesso remoto neste PC.');
    }));
    if (window.shiin?.stats) target.append(button('Enviar diagnóstico básico ao dono', async () => {
      const s = await shiin.stats(), disks = await shiin.disks();
      const gb = n => (Number(n) / 1073741824).toFixed(1);
      const report = 'Diagnóstico: ' + s.cpuName + ' | CPU ' + s.cpu + '% | RAM ' + gb(s.ramUsed) + '/' + gb(s.ramTotal) + ' GB' +
        '\nEspaço livre: ' + disks.map(d => d.letter + ': ' + gb(d.free) + ' GB').join(', ');
      if (window.confirm(report + '\n\nEnviar estes dados ao dono do Shiin?')) await sendHelp(report);
    }));
  });

  function ticket(target, id) {
    const ticketPath = 'support/' + id;
    const path = ticketPath + '/msgs', status = el('p', '', 'muted'), contents = el('div');
    target.replaceChildren(status, contents);
    let previous = null, stopMessage = null;
    const pageId = generation;
    const closeMessages = () => { if (stopMessage) { stopMessage(); stopMessage = null; } };
    listen(closeMessages);
    listen(D.doc(ticketPath).onSnapshot(snapshot => {
      if (generation !== pageId) return;
      const data = snapshot.data();
      if (!data) { status.textContent = 'Nenhum chamado aberto.'; contents.replaceChildren(button('Abrir chamado', () => sendHelp(''))); return; }
      const details = data.status + ':' + (data.remotePc || '') + ':' + D.ms(data.remoteAt);
      if (previous === details) return;
      previous = details;
      closeMessages();
      status.textContent = data.status === 'open' ? 'Chamado aberto' : 'Chamado resolvido';
      contents.replaceChildren();
      if (data.status === 'closed' && id === baseAccount) contents.append(button('Reabrir chamado', () => D.openTicket()));
      if (ShiinAuth.user?.role === 'admin' && data.status === 'open') contents.append(button('Marcar resolvido', () => D.doc(ticketPath).update({
        status: 'closed', at: D.stamp(), from: baseAccount, preview: 'Chamado resolvido'
      })));
      const before = stopView.length;
      if (ShiinAuth.user?.role === 'admin' && id !== baseAccount && data.status === 'open' && data.remotePc && Date.now() - D.ms(data.remoteAt) < 3600000) contents.append(button('Solicitar acesso a este PC', async () => {
        if (Date.now() - D.ms(data.remoteAt) >= 3600000) throw Error('O pedido expirou. Peça à pessoa para enviar outro.');
        const profile = await D.profile(id);
        if (profile.pcId !== data.remotePc) throw Error('Este PC mudou. Peça à pessoa para enviar outro pedido.');
        if (!window.confirm('Enviar um pedido de acesso a este PC? A pessoa precisará aceitar no Windows.')) return;
        hide();
        if (window.shiin) window.connectTo(profile.pcId);
        else window.shiinConnectForHelp(profile.pcId);
      }));
      timeline(contents, { path, canSend: data.status === 'open', send: t => D.sendMessage(path, t) });
      stopMessage = stopView.splice(before, 1)[0];
    }, e => { status.textContent = e.message; }));
  }
  register('ticket', 'Meu chamado', target => ticket(target, baseAccount));
  register('staff', 'Chamados', target => {
    const topics = el('p', '', 'muted'), list = el('div'), details = el('div');
    target.append(topics, list, details);
    listen(D.docs('support').orderBy('at', 'desc').limit(50).onSnapshot(s => {
      list.replaceChildren();
      const totals = new Map();
      s.docs.forEach(x => {
        const d = x.data();
        if (d.topic) totals.set(d.topic, (totals.get(d.topic) || 0) + 1);
        const control = button(d.status === 'open' ? 'Aberto' : 'Resolvido', () => {
          show('staff');
          const destination = body.lastElementChild;
          if (destination) ticket(destination, x.id);
        });
        const user = el('b', 'Conta Shiin');
        name(x.id).then(n => { user.textContent = n; });
        list.append(row(user, control, el('span', d.preview)));
      });
      topics.textContent = totals.size ? 'Assuntos dos últimos chamados · ' + [...totals].sort((a, b) => b[1] - a[1]).map(([label, total]) => label + ' ' + total).join(' · ') : '';
    }, e => notice(e.message)));
  }, () => ShiinAuth.user?.role === 'admin');

  register('profile', 'Meu perfil', async (target, viewId) => {
    const nick = field('Apelido', 24), bio = field('Bio curta', 160), avatar = el('select'), status = el('select');
    avatar.setAttribute('aria-label', 'Avatar'); status.setAttribute('aria-label', 'Status');
    for (const v of ['👤','🎮','🚀','🐱','🌟','🎧','🎬','💻']) avatar.append(new Option(v, v));
    for (const v of ['online','jogando','ausente','em chamada']) status.append(new Option(v, v));
    const ref = D.doc('socialProfiles/' + baseAccount);
    const saved = (await ref.get()).data() || {};
    if (viewId !== generation) return;
    nick.value = ShiinAuth.user.nick; bio.value = saved.bio || ''; avatar.value = saved.avatar || '👤'; status.value = saved.status || 'online';
    target.append(nick, row(avatar, status), bio, button('Salvar perfil', async () => {
      if (!nick.value.trim()) throw Error('Digite seu apelido.');
      if (nick.value.trim() !== ShiinAuth.user.nick) await D.changeNick(nick.value.trim());
      await ref.set({ bio: bio.value.trim(), avatar: avatar.value, status: status.value, seen: D.stamp() });
      socialProfiles.delete(baseAccount);
      toast('Perfil salvo.');
    }, 'primary'));
  });

  function startBase() {
    ready = true;
    baseAccount = D.uid();
    drawNav();
    const previous = new Map();
    let initial = true;
    stopBase.push(D.watchChats(data => {
      chatRows = data;
      let total = 0;
      for (const c of data) {
        const count = incomingCount(c);
        if (!initial && count > (previous.get(c.id) || 0) && activeChat?.id !== c.id) notify('Nova mensagem', 'Conversas do Shiin');
        previous.set(c.id, count);
        total += unread(c);
      }
      initial = false;
      document.querySelectorAll('[data-shiin-social="chat"]').forEach(b => { (b.querySelector('span') || b).textContent = total ? 'Conversas (' + total + ')' : 'Conversas'; });
      refreshList?.();
    }, () => {}));
    let announcement;
    stopBase.push(D.docs('community/novidades/msgs').orderBy('at', 'desc').limit(1).onSnapshot(s => {
      const id = s.docs[0]?.id;
      if (announcement && id && id !== announcement) notify('Novidade do Shiin', s.docs[0].data().text.slice(0, 100));
      announcement = id || '';
    }, () => {}));
    let lastTicket;
    if (ShiinAuth.user?.role === 'admin') {
      stopBase.push(D.docs('support').orderBy('at', 'desc').limit(1).onSnapshot(s => {
        const t = s.docs[0]?.data(), next = D.ms(t?.at);
        if (lastTicket != null && t?.status === 'open' && t.from !== baseAccount && next > lastTicket) notify('Novo chamado', 'Painel do Dono');
        lastTicket = next;
      }, () => {}));
    }
    let lastReply;
    stopBase.push(D.doc('support/' + baseAccount).onSnapshot(s => {
      const response = s.data();
      const at = D.ms(response?.at);
      if (lastReply != null && at > lastReply && response.from !== baseAccount) notify('Resposta do suporte', 'Veja Meu chamado');
      lastReply = at;
    }, () => {}));
  }

  document.querySelectorAll('[data-shiin-social]').forEach(b => {
    b.addEventListener('click', () => show(b.dataset.shiinSocial));
    if (b.tagName !== 'BUTTON') b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); b.click(); } });
  });
  document.addEventListener('visibilitychange', seen);
  ShiinAuth.onReady.push(startBase);
  ShiinAuth.onLock.push(() => {
    ready = false; stopBase.splice(0).forEach(stop => stop()); hide();
    baseAccount = ''; chatRows = []; contacts = []; supportHistory = []; profileNames.clear(); socialProfiles.clear(); body.replaceChildren();
  });
  if (ShiinAuth.ready) startBase();
  window.ShiinSocial = { el, row, button, field, notify, notice, name, socialProfile, getContacts, show, hide, register, listen, chatWith, sendHelp, timeline,
    isOpen: () => !root.hidden, isCurrent: key => current === key, emojis, root };
})();
