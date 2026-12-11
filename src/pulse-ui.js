// ═════════ Aba PULSE: bot Discord e publicador (só aparece se a pasta do bot existir) ═════════
(() => {
  const nav = document.querySelector('#navPulse');
  if (!nav || !window.shiin || !shiin.pulseStatus) return;
  const box = document.querySelector('#pulseServices');
  const logBox = document.querySelector('#pulseLog');
  const logSel = document.querySelector('#pulseLogSel');
  let timer = null, last = null;

  const ago = t => {
    if (!t) return '';
    const s = Math.floor((Date.now() - t) / 1000);
    if (s < 60) return `${s} s`;
    if (s < 3600) return `${Math.floor(s / 60)} min`;
    return `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min`;
  };

  function draw(st) {
    last = st;
    nav.hidden = !st || !st.available;
    if (!st || !st.available) return;
    document.querySelector('#pulseDir').textContent = st.dir;
    document.querySelector('#pulseAuto').checked = st.autostart;
    document.querySelector('#pulseKeep').checked = st.keepOnExit;
    box.replaceChildren(...st.services.map(s => {
      const card = document.createElement('div'); card.className = 'card pulse-svc';
      const h = document.createElement('h3'); h.textContent = s.name;
      const state = document.createElement('span'); state.className = 'net pulse-state' + (s.running ? ' on' : '');
      state.append(document.createElement('i'), s.running ? `Rodando há ${ago(s.since)} • PID ${s.pid}` : 'Parado');
      const row = document.createElement('div'); row.className = 'row';
      for (const [action, label, cls] of [['start', 'Iniciar', 'primary'], ['stop', 'Parar', 'danger'], ['restart', 'Reiniciar', 'ghost']]) {
        const b = document.createElement('button'); b.className = cls + ' sm'; b.textContent = label;
        b.disabled = (action === 'start' && s.running) || (action === 'stop' && !s.running);
        b.onclick = () => act(action, s.id, b);
        row.append(b);
      }
      const logBtn = document.createElement('button'); logBtn.className = 'ghost sm'; logBtn.textContent = 'Ver registro';
      logBtn.onclick = () => { logSel.value = s.id; loadLog(); };
      row.append(logBtn);
      card.append(h, state, row);
      return card;
    }));
  }

  async function refresh() { try { draw(await shiin.pulseStatus()); } catch { draw(null); } }

  async function act(action, id, btn) {
    if (btn) btn.disabled = true;
    const r = await shiin.pulseAction(action, id).catch(() => ({ ok: false }));
    if (!r || !r.ok) toast((r && r.msg) || 'Não foi possível concluir.', 'err');
    setTimeout(() => { refresh(); loadLog(); }, 1200);
  }

  async function loadLog() {
    const text = await shiin.pulseLogs(logSel.value, 64 * 1024).catch(() => '');
    const stick = logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 30;
    logBox.textContent = text || 'Nenhum registro ainda.';
    if (stick) logBox.scrollTop = logBox.scrollHeight;
  }

  document.querySelector('#pulseAll').onclick = e => act('start', 'all', e.target);
  document.querySelector('#pulseStopAll').onclick = e => act('stop', 'all', e.target);
  document.querySelector('#pulseRestartAll').onclick = e => act('restart', 'all', e.target);
  document.querySelector('#pulseFolder').onclick = () => shiin.pulseOpenFolder();
  document.querySelector('#pulseLogRefresh').onclick = loadLog;
  logSel.onchange = loadLog;
  document.querySelector('#pulseAuto').onchange = e => shiin.pulseOptions({ autostart: e.target.checked }).then(draw);
  document.querySelector('#pulseKeep').onchange = e => shiin.pulseOptions({ keepOnExit: e.target.checked }).then(draw);

  document.addEventListener('shiin-pulse-open', () => {
    refresh(); loadLog();
    clearInterval(timer);
    timer = setInterval(() => {
      if (!document.querySelector('#p-pulse').classList.contains('on')) { clearInterval(timer); timer = null; return; }
      refresh(); loadLog();
    }, 3000);
  });
  refresh();
})();
