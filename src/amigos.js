// ═════════ Amigos (PC) ═════════
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let state = { friends: [], incoming: [], outgoing: [] }, unwatch = null;
  const av = (nick, online) => `<div class="av">${esc(String(nick || '?')[0].toUpperCase())}${online === undefined ? '' : `<i class="${online ? 'on' : ''}"></i>`}</div>`;

  function draw() {
    const { friends, incoming, outgoing } = state;
    $('#reqBadge').hidden = !incoming.length; $('#reqBadge').textContent = incoming.length;
    $('#fInCard').hidden = !incoming.length;
    $('#fIn').innerHTML = incoming.map(r => `<div class="fr">${av(r.fromNick)}<div class="nm"><b>${esc(r.fromNick)}</b><small>quer ser seu amigo</small></div>
      <button class="primary" data-acc="${esc(r.from)}">Aceitar</button><button class="ghost" data-dec="${esc(r.from)}">Recusar</button></div>`).join('');
    $('#fOutCard').hidden = !outgoing.length;
    $('#fOut').innerHTML = outgoing.map(r => `<div class="fr">${av(r.toNick)}<div class="nm"><b>${esc(r.toNick)}</b><small>aguardando resposta</small></div>
      <button class="ghost" data-can="${esc(r.to)}">Cancelar</button></div>`).join('');
    $('#fList').innerHTML = friends.length ? [...friends].sort((a, b) => (b.online - a.online) || a.nick.localeCompare(b.nick)).map(f => `<div class="fr">${av(f.nick, !!f.online)}
      <div class="nm"><b>${esc(f.nick)}</b><small>${f.online ? '🟢 Online' : '⚫ Offline'}${f.pcId ? ' • PC ' + esc(fmtId(f.pcId)) : ''}</small></div>
      ${f.pcId ? `<button class="primary" data-con="${esc(f.pcId)}">Conectar</button>` : ''}<button class="ghost" data-rem="${esc(f.uid)}">Remover</button></div>`).join('')
      : '<p class="muted">Nenhum amigo ainda. Procure pelo nick acima.</p>';
    $$('[data-acc]').forEach(b => b.onclick = () => ShiinAuth.friends.accept(incoming.find(r => r.from === b.dataset.acc)).then(() => toast('Agora vocês são amigos!', 'ok')).catch(e => toast(e.message, 'err')));
    $$('[data-dec]').forEach(b => b.onclick = () => ShiinAuth.friends.drop(incoming.find(r => r.from === b.dataset.dec)));
    $$('[data-can]').forEach(b => b.onclick = () => ShiinAuth.friends.drop(outgoing.find(r => r.to === b.dataset.can)));
    $$('[data-con]').forEach(b => b.onclick = () => window.connectTo(b.dataset.con));
    $$('[data-rem]').forEach(b => b.onclick = async () => { const f = friends.find(x => x.uid === b.dataset.rem); if (await askBox(`Remover ${f.nick} dos amigos?`)) ShiinAuth.friends.remove(f.uid); });
  }

  async function search() {
    const q = $('#fSearch').value;
    if (q.trim().length < 2) return toast('Digite pelo menos 2 letras.', 'err');
    $('#fResults').innerHTML = '<p class="muted">Procurando…</p>';
    try {
      const list = await ShiinAuth.friends.search(q);
      const isFriend = uid => state.friends.some(f => f.uid === uid), sent = uid => state.outgoing.some(r => r.to === uid), got = uid => state.incoming.some(r => r.from === uid);
      $('#fResults').innerHTML = list.length ? list.map(u => `<div class="fr">${av(u.nick)}<div class="nm"><b>${esc(u.nick)}</b><small>usa o Shiin</small></div>
        ${isFriend(u.uid) ? '<span class="muted" style="margin:0">Já é amigo</span>' : sent(u.uid) ? '<span class="muted" style="margin:0">Pedido enviado</span>' : got(u.uid) ? '<span class="muted" style="margin:0">Te mandou pedido</span>'
        : `<button class="primary" data-add="${esc(u.uid)}" data-nick="${esc(u.nick)}">Adicionar</button>`}</div>`).join('') : '<p class="muted">Ninguém encontrado com esse nick.</p>';
      $$('[data-add]').forEach(b => b.onclick = () => ShiinAuth.friends.request(b.dataset.add, b.dataset.nick).then(() => { b.outerHTML = '<span class="muted" style="margin:0">Pedido enviado</span>'; toast('Pedido de amizade enviado!', 'ok'); }).catch(e => toast(e.message, 'err')));
    } catch (e) { $('#fResults').innerHTML = `<p class="muted">Erro: ${esc(e.message)}</p>`; }
  }
  $('#fSearchBtn').onclick = search;
  $('#fSearch').onkeydown = e => { if (e.key === 'Enter') search(); };

  ShiinAuth.onReady.push(() => { if (unwatch) unwatch(); unwatch = ShiinAuth.friends.watch(s => { const before = state.incoming.length; state = s; draw(); if (s.incoming.length > before) toast(`👥 Novo pedido de amizade de ${s.incoming[s.incoming.length - 1].fromNick}`, 'ok'); }); });
  ShiinAuth.onLock.push(() => { if (unwatch) unwatch(); unwatch = null; });
})();
