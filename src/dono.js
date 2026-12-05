// ═════════ Painel do Dono: códigos de acesso e contas ═════════
(() => {
  let started = false, users = [], codes = [];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = t => t && t.toDate ? t.toDate().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

  function stats() {
    $('#stUsers').textContent = users.length;
    $('#stBlocked').textContent = users.filter(u => u.blocked).length;
    $('#stFree').textContent = codes.filter(c => !c.usedBy).length;
  }
  function drawUsers() {
    const me = ShiinAuth.user && ShiinAuth.user.uid;
    const list = [...users].sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    $('#userList').innerHTML = list.length ? `<div class="tr th"><span>Nick</span><span>E-mail</span><span>Desde</span><span>Situação</span><span></span></div>` + list.map(u => `
      <div class="tr"><span><b>${esc(u.nick)}</b>${u.role === 'admin' ? ' 👑' : ''}</span><span>${esc(u.email)}</span><span>${when(u.createdAt)}</span>
      <span class="${u.blocked ? 'bad' : 'good'}">${u.blocked ? 'Bloqueado' : 'Liberado'}</span>
      <span>${u.uid === me ? '' : `<button class="${u.blocked ? 'primary' : 'danger'} sm" data-uid="${u.uid}" data-b="${u.blocked ? 0 : 1}">${u.blocked ? 'Liberar' : 'Bloquear'}</button>`}</span></div>`).join('') : '<p class="muted">Nenhuma conta ainda.</p>';
    $$('#userList [data-uid]').forEach(b => b.onclick = async () => {
      const u = users.find(x => x.uid === b.dataset.uid), block = b.dataset.b === '1';
      if (block && !await askBox(`Bloquear ${u.nick}? Ele perde o acesso ao Shiin no PC e no celular na hora.`)) return;
      try { await ShiinAuth.admin.setBlocked(u.uid, block); toast(`${u.nick} ${block ? 'bloqueado' : 'liberado'}.`, 'ok'); } catch (e) { toast('Erro: ' + e.message, 'err'); }
    });
  }
  function drawCodes() {
    const list = [...codes].sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    $('#codeList').innerHTML = list.length ? `<div class="tr th"><span>Código</span><span>Para</span><span>Criado</span><span>Situação</span><span></span></div>` + list.map(c => {
      const u = c.usedBy && users.find(x => x.uid === c.usedBy);
      return `<div class="tr"><span class="mono">${esc(c.id)}</span><span>${esc(c.note || '—')}</span><span>${when(c.createdAt)}</span>
      <span class="${c.usedBy ? 'mut' : 'good'}">${c.usedBy ? 'Usado por ' + esc(u ? u.nick : c.usedEmail || 'alguém') : 'Livre'}</span>
      <span>${c.usedBy ? '' : `<button class="ghost sm" data-copy="${esc(c.id)}">Copiar</button> <button class="ghost sm" data-del="${esc(c.id)}">Apagar</button>`}</span></div>`;
    }).join('') : '<p class="muted">Nenhum código ainda. Gere o primeiro acima.</p>';
    $$('#codeList [data-copy]').forEach(b => b.onclick = () => { shiin.copy(b.dataset.copy); toast('Código copiado!', 'ok'); });
    $$('#codeList [data-del]').forEach(b => b.onclick = async () => { if (await askBox(`Apagar o código ${b.dataset.del}?`)) ShiinAuth.admin.deleteCode(b.dataset.del).catch(e => toast(e.message, 'err')); });
  }

  $('#newCode').onclick = async () => {
    $('#newCode').disabled = true;
    try {
      const code = await ShiinAuth.admin.newCode($('#codeNote').value.trim());
      $('#newCodeTxt').textContent = code; $('#newCodeBox').hidden = false; $('#codeNote').value = '';
      shiin.copy(code); toast('Código criado e copiado: ' + code, 'ok');
    } catch (e) { toast('Erro ao criar código: ' + e.message, 'err'); }
    $('#newCode').disabled = false;
  };
  $('#copyCode').onclick = () => { shiin.copy($('#newCodeTxt').textContent); toast('Código copiado!', 'ok'); };

  document.addEventListener('shiin-auth', e => {
    if (e.detail.role !== 'admin' || started) return;
    started = true;
    ShiinAuth.admin.watchUsers(l => { if (l) { users = l; drawUsers(); drawCodes(); stats(); } });
    ShiinAuth.admin.watchCodes(l => { if (l) { codes = l; drawCodes(); stats(); } });
  });
})();
