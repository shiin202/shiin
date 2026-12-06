// Atualização automática: baixa sozinho e instala (espera se tiver sessão remota ativa)
(async () => {
  const st = await shiin.updateState(); $('#verTxt').textContent = 'v' + st.current;
  let countdown = null, postponed = false;
  const busyRemote = () => (typeof host !== 'undefined' && host) || (typeof view !== 'undefined' && view);
  function showReady(s) {
    if (postponed) return;
    $('#updVer').textContent = 'v' + s.version; $('#updNotes').textContent = s.notes || '';
    $('#updModal').hidden = false;
    clearInterval(countdown);
    if (busyRemote()) { $('#updMsg').textContent = 'Você está em uma sessão remota. Atualize quando terminar.'; return; }
    if (s.approval) { $('#updMsg').textContent = 'Clique em Atualizar agora e autorize o instalador no Windows.'; return; }
    let n = 15; $('#updMsg').innerHTML = 'Atualizando sozinho em <b id="updCount">15</b> s…';
    countdown = setInterval(() => { n--; const c = $('#updCount'); if (c) c.textContent = n; if (n <= 0) { clearInterval(countdown); install(); } }, 1000);
  }
  async function install() { clearInterval(countdown); if (busyRemote()) { $('#updMsg').textContent = 'Termine a sessão remota antes de atualizar.'; return; } $('#updMsg').textContent = 'Preparando instalação…'; $('#updNow').disabled = $('#updLater').disabled = true; try { const ok = await shiin.installUpdate(); if (ok) { $('#updMsg').textContent = 'Instalando… o Shiin deve reabrir ao concluir.'; return; } } catch {} $('#updMsg').textContent = 'Não foi possível iniciar o instalador. O Shiin permanece aberto.'; $('#updNow').disabled = $('#updLater').disabled = false; }
  $('#updNow').onclick = install;
  $('#updLater').onclick = () => { clearInterval(countdown); postponed = true; $('#updModal').hidden = true; toast('Você pode iniciar a instalação pelo botão Procurar atualização.'); };
  $('#updBtn').onclick = () => { postponed = false; $('#updBtn').classList.add('spin-on'); shiin.checkUpdate(); };
  shiin.onUpdate(s => {
    $('#updBtn').classList.remove('spin-on');
    $('#updPill').hidden = s.status !== 'downloading';
    if (s.status === 'downloading') { $('#updBar').style.width = s.pct + '%'; $('#updPct').textContent = s.pct + '%'; }
    if (s.status === 'ready') showReady(s);
    if (s.status === 'latest') toast(`Você já está na versão mais nova (v${s.version}) ✅`, 'ok');
    if (s.status === 'error') { $('#updNow').disabled = $('#updLater').disabled = false; $('#updMsg').textContent = s.msg; toast('Atualização: ' + s.msg, 'err'); }
  });
})();
