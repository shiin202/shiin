const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const fmtGB = b => (b / 1073741824).toFixed(b > 1e11 ? 0 : 1) + ' GB';

// ───────── Toasts ─────────
function toast(msg, type = '') {
  const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = msg;
  $('#toasts').appendChild(t); setTimeout(() => { t.style.transition = '.4s'; t.style.opacity = 0; t.style.transform = 'translateX(60px)'; setTimeout(() => t.remove(), 400); }, 4200);
}

// ───────── Caixa de confirmação (sem window.confirm, que trava o teclado no Electron) ─────────
function askBox(text) {
  return new Promise(res => {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="mbox"><div class="mico">?</div><p class="askt"></p><div class="row c"><button class="ghost">Cancelar</button><button class="primary">Confirmar</button></div></div>';
    m.querySelector('.askt').textContent = text; document.body.appendChild(m);
    const done = v => { m.remove(); res(v); };
    m.querySelector('.ghost').onclick = () => done(false); m.querySelector('.primary').onclick = () => done(true);
  });
}

// ───────── Navegação ─────────
function go(p) {
  $$('.side a').forEach(a => a.classList.toggle('on', a.dataset.p === p));
  $$('.page').forEach(s => s.classList.toggle('on', s.id === 'p-' + p));
  if (p === 'gpu') refreshGpu();
  if (p === 'seguranca') document.dispatchEvent(new Event('shiin-security-open'));
  if (p === 'pulse') document.dispatchEvent(new Event('shiin-pulse-open'));
}
$$('.side a').forEach(a => a.onclick = () => go(a.dataset.p));

// ───────── Adaptadores gráficos ─────────
async function refreshGpu() {
  const box = $('#gpuList'); box.textContent = 'Consultando o Windows…';
  try {
    const result = await shiin.gpuList(); box.textContent = '';
    if (!result.ok || !result.devices.length) { box.textContent = result.msg || 'Nenhuma placa de vídeo foi identificada.'; return; }
    result.devices.forEach(d => {
      const card = document.createElement('div'); card.className = 'card';
      const name = document.createElement('h3'); name.textContent = d.name; card.appendChild(name);
      const info = document.createElement('p'); info.className = 'muted';
      const status = d.errorCode === 0 ? 'O Windows não informou erro neste dispositivo' : d.errorCode === null ? 'Estado do dispositivo indisponível' : `O Windows informou código de dispositivo ${d.errorCode}; consulte o Gerenciador de Dispositivos`;
      info.textContent = `Fabricante: ${d.vendor || 'não identificado'} • Driver: ${d.driver || 'indisponível'} • Data: ${d.driverDate || 'indisponível'} • ${status}.`;
      card.appendChild(info);
      if (d.vendor) { const button = document.createElement('button'); button.className = 'ghost'; button.style.marginTop = '14px'; button.textContent = `Ver drivers ${d.vendor}`; button.onclick = async () => { if (!await shiin.gpuOpen(d.vendor)) toast('Não foi possível abrir o site do fabricante.', 'err'); }; card.appendChild(button); }
      box.appendChild(card);
    });
  } catch { box.textContent = 'Não foi possível consultar as placas de vídeo.'; }
}
$('#gpuRefresh').onclick = refreshGpu;
$('#gpuGraphics').onclick = () => shiin.gpuOpen('graphics').catch(() => toast('Não foi possível abrir as configurações.', 'err'));
$('#gpuWindows').onclick = () => shiin.gpuOpen('windowsUpdate').catch(() => toast('Não foi possível abrir o Windows Update.', 'err'));

// ───────── Console ─────────
$('#consoleHead').onclick = () => $('#console').classList.toggle('open');
function log(line) {
  const el = $('#log'), s = document.createElement('div');
  s.textContent = line;
  if (/^(✅|OK)/.test(line)) s.className = 'ok'; else if (/^(⚠️|Aviso)/.test(line)) s.className = 'w'; else if (/^(⚡|↩️|🛡️|═)/.test(line)) s.className = 'h';
  el.appendChild(s); el.scrollTop = el.scrollHeight;
}
const resultViews = {
  pingtest: { panel: $('#pingResult'), resultLine: /^(?:8\.8\.8\.8|1\.1\.1\.1)(?:: média | sem resposta)/ },
  saude: { panel: $('#diskHealth'), resultLine: /^\[.+\].+\| Saúde:/ }
};
shiin.onLog(({ id, line }) => {
  log(line);
  const view = resultViews[id];
  if (!view) return;
  if (line.startsWith('⚡ ')) view.panel.replaceChildren();
  if (!view.resultLine.test(line)) return;
  const result = document.createElement('p');
  result.textContent = line;
  view.panel.append(result);
});

// ───────── Otimizações ─────────
const ICONS = { ram: '🧠', temp: '🗑️', cache: '🧹', lixeira: '♻️', flushdns: '🌐', dism: '🧬', saude: '❤️', scan: '🔍', trim: '💾', sfc: '🛠️', energia: '🔋', gamemode: '🎮', prioridade: '🚀', gpusched: '🖥️', visual: '✨', bgapps: '⛔', servicos: '⚙️', telemetria: '🕵️', startup: '📋', mouse: '🖱️', mousebuffer: '⌖', teclado: '⌨️', timer: '⏱️', nagle: '📶', throttle: '🌊', tcp: '🔧', pingtest: '📍', dnstest: '🏁', dnsapply: '🎯', netreset: '🩹' };
let TW = [];
let busy = 0;
const setBusy = d => { busy += d; $('#busy').textContent = busy ? `● executando ${busy}…` : ''; $('#tbStatus').textContent = busy ? 'Otimizando…' : 'Sistema pronto'; fxBoost(busy > 0); };

async function runTweak(id, mode = 'apply') {
  const card = $(`.tw[data-id="${id}"]`); card && card.classList.add('running');
  $('#console').classList.add('open'); setBusy(1);
  const r = await shiin.run(id, mode);
  setBusy(-1);
  if (card) { card.classList.remove('running'); card.classList.remove('done'); void card.offsetWidth; card.classList.add('done'); }
  if (r?.needsAdmin) await shiin.openAdmin();
  const t = TW.find(x => x.id === id);
  if (r && r.ok && t && t.hasUndo) { t.applied = mode !== 'undo'; renderCard(t); }
  return r;
}

function renderCard(t) {
  let el = $(`.tw[data-id="${t.id}"]`);
  if (!el) { el = document.createElement('div'); el.className = 'card tw'; el.dataset.id = t.id; }
  el.innerHTML = `<div class="top"><div class="ic">${ICONS[t.id] || '⚡'}</div><div><h4></h4><p></p></div></div>
    <div class="acts"><button class="primary sm go">${t.hasUndo ? (t.applied ? 'Aplicar de novo' : 'Aplicar') : 'Executar'}</button>
    ${t.hasUndo ? `<button class="ghost sm undo" ${t.applied ? '' : 'disabled'}>↩ Desfazer</button>` : ''}
    ${t.applied ? '<span class="badge">ATIVO</span>' : ''}</div>`;
  el.querySelector('h4').textContent = t.title; el.querySelector('p').textContent = t.desc;
  el.querySelector('.go').onclick = async () => { if (t.confirm && !await askBox('Iniciar verificação rápida? O Defender pode colocar ameaças em quarentena conforme as configurações do PC.')) return; await runTweak(t.id, 'apply'); };
  const u = el.querySelector('.undo'); if (u) u.onclick = () => runTweak(t.id, 'undo');
  return el;
}

(async () => {
  TW = await shiin.tweaks();
  $$('.tweaks').forEach(box => TW.filter(t => t.cat === box.dataset.cat).forEach((t, i) => { const c = renderCard(t); c.style.animationDelay = i * 60 + 'ms'; box.appendChild(c); }));
})();

$('#boostAll').onclick = async () => {
  const list = TW.filter(t => t.safe);
  if (!await askBox(`O Shiin vai executar ${list.length} verificação de saúde dos discos. Continuar?`)) return;
  const b = $('#boostAll'); b.classList.add('working'); $('.boost-wrap').classList.add('working');
  log('═════════ VERIFICAÇÃO DO PC ═════════');
  let ok = true;
  try { for (const t of list) { const result = await runTweak(t.id, 'apply'); if (!result || !result.ok) { ok = false; break; } } } catch { ok = false; }
  b.classList.remove('working'); $('.boost-wrap').classList.remove('working');
  log('═════════ VERIFICAÇÃO FINALIZADA ═════════');
  toast(ok ? 'Verificação concluída. Confira os resultados no console.' : 'Não foi possível concluir a verificação. Confira o console.', ok ? 'ok' : 'err');
  loadDisks();
};

// ───────── Status ao vivo ─────────
const cpuHistory = [], ramHistory = [];
function spark(canvas, history, color, fill, height) {
  const width = canvas.clientWidth;
  if (!width || !history.length) return;
  const ratio = Math.min(devicePixelRatio, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  const start = history.length === 1 ? Math.max(0, width - 2) : width * (60 - history.length) / 59;
  const y = value => height - 3 - Math.max(0, Math.min(100, value)) * (height - 6) / 100;
  ctx.beginPath();
  ctx.moveTo(start, y(history[0]));
  if (history.length === 1) ctx.lineTo(width, y(history[0]));
  history.slice(1).forEach((value, i) => ctx.lineTo(start + (width - start) * (i + 1) / (history.length - 1), y(value)));
  ctx.strokeStyle = color;
  ctx.lineWidth = height > 30 ? 1.8 : 1.2;
  ctx.shadowColor = color;
  ctx.shadowBlur = 6;
  ctx.stroke();
  ctx.lineTo(width, height);
  ctx.lineTo(start, height);
  ctx.closePath();
  const shade = ctx.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, fill);
  shade.addColorStop(1, 'transparent');
  ctx.shadowBlur = 0;
  ctx.fillStyle = shade;
  ctx.fill();
}
const setGauge = (el, pct) => { el.style.strokeDashoffset = 314 - 314 * pct / 100; };
async function tick() {
  const s = await shiin.stats();
  const ram = Math.round(s.ramUsed / s.ramTotal * 100);
  setGauge($('#gCpu'), s.cpu); setGauge($('#gRam'), ram);
  $('#vCpu').textContent = s.cpu + '%'; $('#vRam').textContent = ram + '%';
  $('#vRamTxt').textContent = `RAM ${fmtGB(s.ramUsed)} / ${fmtGB(s.ramTotal)}`;
  $('#cpuName').textContent = s.cpuName; $('#cores').textContent = s.cores + ' threads';
  const h = Math.floor(s.uptime / 3600), m = Math.floor(s.uptime % 3600 / 60); $('#uptime').textContent = `Ligado há ${h}h ${m}min`;
  cpuHistory.push(s.cpu);
  ramHistory.push(ram);
  if (cpuHistory.length > 60) { cpuHistory.shift(); ramHistory.shift(); }
  if ($('#p-home').classList.contains('on')) {
    spark($('#spark'), cpuHistory, '#00f0ff', '#00f0ff38', 82);
    spark($('#cpuHistory'), cpuHistory, '#00f0ff', '#00f0ff30', 23);
    spark($('#ramHistory'), ramHistory, '#ff2d78', '#ff2d7830', 23);
  }
  window.myHost = s.host;
}
setInterval(tick, 1000); tick();

async function loadDisks() {
  const volumes = await shiin.disks();
  for (const list of [$('#diskList'), $('#diskDetails')]) {
    list.replaceChildren();
    if (!volumes.length) list.textContent = '—';
    for (const disk of volumes) {
      const percentage = disk.size > 0 ? Math.max(0, Math.min(100, Math.round((disk.size - disk.free) / disk.size * 100))) : null;
      const item = document.createElement('div');
      item.className = 'd';
      item.innerHTML = '<div class="l"><span></span><span></span></div><div class="bar"><i></i></div>';
      const [name, capacity] = item.querySelectorAll('.l span');
      name.textContent = `${disk.letter}: ${disk.label || ''}`.trim();
      capacity.textContent = percentage === null ? `${fmtGB(disk.free)} livres` : `${fmtGB(disk.free)} livres · ${percentage}% usado`;
      list.append(item);
      if (percentage !== null) requestAnimationFrame(() => { item.querySelector('.bar i').style.width = percentage + '%'; });
    }
  }
}
loadDisks();

// ───────── Conta ─────────
document.addEventListener('shiin-auth', e => {
  const u = e.detail;
  $('#uName').textContent = u.nick; $('#meNick').textContent = u.nick; $('#meEmail').textContent = u.email;
  $('#navDono').hidden = u.role !== 'admin';
  window.dispatchEvent(new Event('resize'));
});
$('#logoutBtn').onclick = async () => { if (await askBox('Sair da conta? O acesso remoto deste PC para até você entrar de novo.')) await ShiinAuth.logout(); };
