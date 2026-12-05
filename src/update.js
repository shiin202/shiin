// Atualização automática: baixa sozinho e instala (espera se tiver sessão remota ativa)
(async () => {
  const st = await shiin.updateState(); $('#verTxt').textContent = 'v' + st.current;
  let countdown = null, postponed = false;
  const busyRemote = () => (typeof host !== 'undefined' && host) || (typeof view !== 'undefined' && view);
  function showReady(s) {
    if (postponed) return;
    $('#updVer').textContent = 'v' + s.version; $('#updNotes').textContent = s.notes || '';
    $('#updModal').hidden = false;
    if (busyRemote()) { $('#updMsg').textContent = 'Você está em uma sessão remota. Atualize quando terminar.'; return; }
    let n = 15; $('#updMsg').innerHTML = 'Atualizando sozinho em <b id="updCount">15</b> s…';
    clearInterval(countdown);
    countdown = setInterval(() => { n--; const c = $('#updCount'); if (c) c.textContent = n; if (n <= 0) { clearInterval(countdown); install(); } }, 1000);
  }
  function install() { clearInterval(countdown); $('#updMsg').textContent = 'Instalando… o Shiin vai reabrir sozinho.'; $('#updNow').disabled = $('#updLater').disabled = true; shiin.installUpdate(); }
  $('#updNow').onclick = install;
  $('#updLater').onclick = () => { clearInterval(countdown); postponed = true; $('#updModal').hidden = true; toast('A atualização será instalada na próxima vez que abrir o Shiin.'); };
  $('#updBtn').onclick = () => { postponed = false; $('#updBtn').classList.add('spin-on'); shiin.checkUpdate(); };
  shiin.onUpdate(s => {
    $('#updBtn').classList.remove('spin-on');
    $('#updPill').hidden = s.status !== 'downloading';
    if (s.status === 'downloading') { $('#updBar').style.width = s.pct + '%'; $('#updPct').textContent = s.pct + '%'; }
    if (s.status === 'ready') showReady(s);
    if (s.status === 'latest') toast(`Você já está na versão mais nova (v${s.version}) ✅`, 'ok');
    if (s.status === 'error') toast('Atualização: ' + s.msg, 'err');
  });
})();
