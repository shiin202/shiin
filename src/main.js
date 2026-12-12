const { app, BrowserWindow, ipcMain, desktopCapturer, screen, shell, dialog, Notification, Tray, Menu, nativeImage, net, protocol, safeStorage } = require('electron');
const crypto = require('crypto');
const { spawn, execSync } = require('child_process');
const path = require('path');
const { pathToFileURL } = require('url');
const fs = require('fs');
const os = require('os');
const { configureDisplayCapture, setupCinemaDesktop, setupSystemAudio } = require('./cinema-desktop');
const { setupSecurity } = require('./security');
const { createPulse } = require('./pulse');
protocol.registerSchemesAsPrivileged([{ scheme: 'shiin-cinema-media', privileges: { standard: true, secure: true, corsEnabled: true, stream: true } }]);
// Instalar o registro antes de carregar o restante do aplicativo.
const logFile = path.join(app.getPath('appData'), 'Shiin', 'log.txt');
function startupLog(message) {
  try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${message}\n`, 'utf8'); } catch {}
}
process.on('uncaughtExceptionMonitor', err => startupLog('Erro não tratado: ' + (err.stack || err)));
process.on('unhandledRejection', reason => startupLog('Promessa rejeitada: ' + (reason && reason.stack || reason)));
startupLog(`Iniciando Shiin ${app.getVersion()} (PID ${process.pid})`);
const tweaks = require('./tweaks');

app.setName('Shiin');
if (process.platform === 'win32') app.setAppUserModelId('com.shiin.app');

let win, overlay, inputProc, tray, quitting = false;
const startHidden = process.argv.includes('--minimizado');
const dataDir = path.join(app.getPath('appData'), 'Shiin');
const stateFile = path.join(dataDir, 'aplicados.json');
fs.mkdirSync(dataDir, { recursive: true });
const cfgFile = path.join(dataDir, 'config.json');
const readCfg = () => { try { return JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch { return {}; } };
const writeCfg = c => fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2));
const pulse = createPulse({ dataDir, documentsDir: app.getPath('documents'), readCfg, writeCfg, log: startupLog });

// ───────── Administrador ─────────
function isAdmin() {
  try { execSync('net session', { stdio: 'ignore' }); return true; } catch { return false; }
}
async function relaunchAsAdmin() {
  if (!app.isPackaged || process.platform !== 'win32' || isAdmin()) return false;
  const command = `$ErrorActionPreference='Stop'; Start-Process -FilePath '${process.execPath.replace(/'/g, "''")}' -ArgumentList '--admin-handoff=${process.pid}' -Verb RunAs`;
  const result = await runPS(command);
  if (result.code !== 0) return false;
  startupLog('Reabertura com administrador autorizada.');
  setTimeout(() => app.quit(), 200);
  return true;
}

// ───────── PowerShell ─────────
function runPS(script, onLine) {
  return new Promise(resolve => {
    const full = `$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8\n${script}`;
    const enc = Buffer.from(full, 'utf16le').toString('base64');
    const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc], { windowsHide: true });
    let out = '';
    const handle = d => {
      const t = d.toString('utf8');
      out += t;
      t.split(/\r?\n/).filter(l => l.trim()).forEach(l => onLine && onLine(l));
    };
    p.stdout.on('data', handle);
    p.stderr.on('data', handle);
    p.on('close', code => resolve({ code, out }));
    p.on('error', e => resolve({ code: -1, out: String(e) }));
  });
}

const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } };
const writeState = s => fs.writeFileSync(stateFile, JSON.stringify(s, null, 2));

let restorePointDone = false;
async function ensureBackup(log) {
  if (restorePointDone) return;
  restorePointDone = true;
  log('🛡️ Criando ponto de restauração e backup do registro...');
  const bk = path.join(dataDir, 'backup-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(bk, { recursive: true });
  await runPS(`
Enable-ComputerRestore -Drive "$env:SystemDrive\\" -ErrorAction SilentlyContinue
New-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\SystemRestore' -Name SystemRestorePointCreationFrequency -Value 0 -PropertyType DWord -Force | Out-Null
try { Checkpoint-Computer -Description 'Shiin - antes de otimizar' -RestorePointType MODIFY_SETTINGS -ErrorAction Stop; Write-Output 'Ponto de restauração criado' } catch { Write-Output "Aviso: não deu para criar ponto de restauração ($($_.Exception.Message))" }
reg export "HKCU\\Control Panel" "${bk}\\hkcu-controlpanel.reg" /y | Out-Null
reg export "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" "${bk}\\systemprofile.reg" /y | Out-Null
reg export "HKLM\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces" "${bk}\\tcpip.reg" /y | Out-Null
Write-Output 'Backup do registro salvo em ${bk.replace(/\\/g, '\\\\')}'`, log);
}

// ───────── Janela ─────────
const appPage = pathToFileURL(path.join(__dirname, 'index.html')).href;
function isAppFrame(frame) {
  return !!win && frame && frame === win.webContents.mainFrame && frame.url === appPage;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 1050, minHeight: 680,
    frame: false, backgroundColor: '#05060f', show: false,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  configureDisplayCapture({ window: win, desktopCapturer, dialog, isAppFrame, log: startupLog });
  win.webContents.on('did-fail-load', (_, code, description) => startupLog(`Falha ao abrir janela: ${code} ${description}`));
  win.webContents.on('render-process-gone', (_, details) => startupLog(`Janela encerrada: ${details.reason} (${details.exitCode})`));
  win.loadFile(path.join(__dirname, 'index.html')).catch(e => startupLog('Falha ao carregar interface: ' + (e.stack || e)));
  win.once('ready-to-show', () => { if (!startHidden) win.show(); });
  win.on('close', e => { if (!quitting && readCfg().unattended) { e.preventDefault(); win.hide(); trayTip(); } });
  win.on('closed', () => { win = null; app.quit(); });
}

app.whenReady().then(async () => {
  const handoff = process.argv.find(arg => /^--admin-handoff=\d+$/.test(arg));
  if (handoff && isAdmin()) {
    const previous = Number(handoff.split('=')[1]);
    for (let attempt = 0; attempt < 44 && previous > 0 && previous !== process.pid; attempt++) {
      try { process.kill(previous, 0); } catch { break; }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
  if (!app.requestSingleInstanceLock()) return app.quit();
  setupCinemaDesktop({ ipcMain, protocol, net, shell, dialog, window: () => win, isAppFrame, dataDir });
  const stopSystemAudio = setupSystemAudio({ ipcMain, isAppFrame, log: startupLog });
  app.on('before-quit', stopSystemAudio);
  setupSecurity({ app, ipcMain, BrowserWindow, shell, dialog, safeStorage, getWindow: () => win, isAppFrame, dataDir });
  app.on('second-instance', () => showWin());
  createWindow();
  createTray();
  pulse.init().catch(e => startupLog('PULSE: falha ao iniciar: ' + (e.stack || e)));
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { quitting = true; try { inputProc && inputProc.kill(); } catch {} try { pulse.shutdown(); } catch {} });

// ───────── IPC: janela ─────────
ipcMain.on('social:notify', (event, kind) => {
  if (!isAppFrame(event.senderFrame) || !Notification.isSupported()) return;
  new Notification({ title: 'Shiin', body: kind === 'Chamada recebida' ? 'Você tem uma chamada.' : 'Você tem uma nova atividade.' }).show();
});

ipcMain.on('win', (_, a) => {
  if (!win) return;
  if (a === 'min') win.minimize();
  if (a === 'max') win.isMaximized() ? win.unmaximize() : win.maximize();
  if (a === 'close') win.close();
});

// ───────── IPC: otimizações ─────────
ipcMain.handle('tweaks:list', () => {
  const st = readState();
  return tweaks.map(t => ({ id: t.id, cat: t.cat, title: t.title, desc: t.desc, safe: t.safe, confirm: !!t.confirm, hasUndo: !!t.undo, applied: !!st[t.id] }));
});

ipcMain.handle('tweaks:run', async (e, id, mode) => {
  const t = tweaks.find(x => x.id === id);
  if (!t) return { ok: false };
  const log = l => e.sender.send('log', { id, line: l });
  if (process.platform === 'win32' && !isAdmin() && !['defender_status','defender_threats'].includes(t.id)) { log('⚠️ Esta ação exige administrador.'); return { ok: false, needsAdmin: true }; }
  if (!t.noBackup && (t.undo || mode === 'apply')) await ensureBackup(log);
  const script = mode === 'undo' ? t.undo : t.apply;
  if (!script) return { ok: false };
  log(mode === 'undo' ? `↩️ Desfazendo: ${t.title}` : `⚡ ${t.title}`);
  const r = await runPS(script, log);
  if (r.code === 0 && t.undo) { const st = readState(); if (mode === 'undo') delete st[id]; else st[id] = Date.now(); writeState(st); }
  log(r.code === 0 ? '✅ Concluído' : `⚠️ Terminou com código ${r.code}`);
  return { ok: r.code === 0 };
});

ipcMain.handle('tweaks:open-admin', async event => {
  if (!isAppFrame(event.senderFrame)) return false;
  const approval = await dialog.showMessageBox(win, { type:'question', title:'Shiin', message:'Reabrir o Shiin como administrador?',
    detail:'Chamadas e sessões em andamento serão encerradas. Execute a ação novamente depois de reabrir.', buttons:['Cancelar','Reabrir'], defaultId:0, cancelId:0, noLink:true });
  return approval.response === 1 && relaunchAsAdmin();
});

// ───────── IPC: bot PULSE (só neste PC, se a pasta do bot existir) ─────────
const pulseIds = ['bot', 'publicador'];
ipcMain.handle('pulse:status', e => isAppFrame(e.senderFrame) ? pulse.status() : null);
ipcMain.handle('pulse:action', async (e, action, id) => {
  if (!isAppFrame(e.senderFrame) || !['start', 'stop', 'restart'].includes(action)) return { ok: false };
  const ids = id === 'all' ? pulseIds : pulseIds.includes(id) ? [id] : [];
  let result = { ok: ids.length > 0 };
  for (const one of ids) { const r = await pulse[action](one); if (!r.ok) result = r; }
  return result;
});
ipcMain.handle('pulse:logs', (e, id, bytes) => isAppFrame(e.senderFrame) && pulseIds.includes(id) ? pulse.logs(id, bytes) : '');
ipcMain.handle('pulse:options', (e, opts) => isAppFrame(e.senderFrame) && opts && typeof opts === 'object' ? pulse.setOptions(opts) : null);
ipcMain.handle('pulse:openFolder', e => { if (isAppFrame(e.senderFrame)) shell.openPath(pulse.openLogFolder()); });

ipcMain.handle('restore:open', () => spawn('rstrui.exe', [], { detached: true }));

// ───────── IPC: status do sistema ─────────
let lastCpu = os.cpus();
ipcMain.handle('sys:stats', () => {
  const now = os.cpus();
  let idle = 0, total = 0;
  now.forEach((c, i) => {
    const p = lastCpu[i].times, n = c.times;
    const t = Object.keys(n).reduce((s, k) => s + (n[k] - p[k]), 0);
    total += t; idle += n.idle - p.idle;
  });
  lastCpu = now;
  return {
    cpu: total ? Math.round(100 - (idle / total) * 100) : 0,
    ramUsed: os.totalmem() - os.freemem(), ramTotal: os.totalmem(),
    cpuName: now[0].model.trim(), cores: now.length, host: os.hostname(), user: os.userInfo().username,
    uptime: os.uptime()
  };
});
ipcMain.handle('sys:disks', async () => {
  const r = await runPS(`Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -eq 'Fixed' } | ForEach-Object { "$($_.DriveLetter)|$($_.Size)|$($_.SizeRemaining)|$($_.FileSystemLabel)" }`);
  return r.out.split(/\r?\n/).filter(l => l.includes('|')).map(l => { const [d, s, f, n] = l.split('|'); return { letter: d, size: +s, free: +f, label: n }; });
});

// Dados do Windows, sem instalar drivers ou mudar a placa.
const gpu = require('./gpu');
async function listGpus() {
  const r = await runPS(`$ErrorActionPreference='Stop'; try { $items = @(Get-CimInstance Win32_VideoController | ForEach-Object { [pscustomobject]@{ Name=$_.Name; PNPDeviceID=$_.PNPDeviceID; DriverVersion=$_.DriverVersion; DriverDate=$(if($_.DriverDate){$_.DriverDate.ToString('yyyy-MM-dd')}else{''}); ConfigManagerErrorCode=$_.ConfigManagerErrorCode } }); ConvertTo-Json -InputObject $items -Compress -Depth 3 } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`);
  if (r.code !== 0) throw new Error('Não foi possível consultar os adaptadores de vídeo.');
  try { return gpu.normalizeGpu(JSON.parse(r.out.trim())); } catch { throw new Error('O Windows não retornou dados válidos das placas de vídeo.'); }
}
ipcMain.handle('gpu:list', async () => { try { return { ok: true, devices: await listGpus() }; } catch (e) { return { ok: false, msg: e.message, devices: [] }; } });
ipcMain.handle('gpu:open', async (_, target) => {
  const systemLinks = { graphics: 'ms-settings:display-advancedgraphics', windowsUpdate: 'ms-settings:windowsupdate' };
  if (Object.prototype.hasOwnProperty.call(systemLinks, target)) { await shell.openExternal(systemLinks[target]); return true; }
  if (!Object.prototype.hasOwnProperty.call(gpu.LINKS, target)) return false;
  try { const devices = await listGpus(); if (!devices.some(d => d.vendor === target)) return false; await shell.openExternal(gpu.LINKS[target]); return true; } catch { return false; }
});

// ───────── IPC: acesso remoto ─────────
ipcMain.handle('remote:source', async () => {
  const primary = screen.getPrimaryDisplay();
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
  const s = sources.find(x => String(x.display_id) === String(primary.id)) || sources[0];
  const sf = primary.scaleFactor;
  return { id: s.id, width: Math.round(primary.size.width * sf), height: Math.round(primary.size.height * sf) };
});

function startInput() {
  if (inputProc && !inputProc.killed) return;
  const file = path.join(dataDir, 'input.ps1');
  fs.writeFileSync(file, fs.readFileSync(path.join(__dirname, 'input.ps1'), 'utf8'));
  inputProc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
  inputProc.on('exit', () => { inputProc = null; });
}
ipcMain.on('remote:input', (_, line) => {
  if (typeof line !== 'string' || line.length > 512 || /[\r\n]/.test(line)) return;
  if (!inputProc) startInput();
  try { inputProc.stdin.write(line + '\n'); } catch {}
});
ipcMain.on('remote:stopInput', () => { try { inputProc && inputProc.kill(); } catch {} inputProc = null; });

// Aviso fixo na tela de quem está sendo acessado
ipcMain.on('remote:overlay', (_, info) => {
  if (info && !overlay) {
    const d = screen.getPrimaryDisplay().workArea;
    overlay = new BrowserWindow({
      width: 380, height: 64, x: d.x + Math.round(d.width / 2 - 190), y: d.y + 8,
      frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false, focusable: false, show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true }
    });
    overlay.setAlwaysOnTop(true, 'screen-saver');
    overlay.setContentProtection(true); // não aparece na transmissão
    overlay.loadFile(path.join(__dirname, 'overlay.html'), { query: { nome: info.name || 'Alguém' } });
    overlay.once('ready-to-show', () => overlay && overlay.showInactive());
    overlay.on('closed', () => { overlay = null; });
    new Notification({ title: 'Shiin', body: `${info.name} está conectado ao seu PC` }).show();
  } else if (!info && overlay) { overlay.close(); }
});
ipcMain.on('remote:endFromOverlay', () => { win && win.webContents.send('remote:forceEnd'); });

// Transferência de arquivos
const recvDir = path.join(app.getPath('downloads'), 'Shiin Recebidos');
const streams = {};
ipcMain.handle('file:open', (_, id, name) => {
  fs.mkdirSync(recvDir, { recursive: true });
  let safe = path.basename(name).replace(/[<>:"/\\|?*]/g, '_');
  let target = path.join(recvDir, safe), i = 1;
  while (fs.existsSync(target)) { const p = path.parse(safe); target = path.join(recvDir, `${p.name} (${i++})${p.ext}`); }
  streams[id] = { ws: fs.createWriteStream(target), target };
  return target;
});
ipcMain.on('file:chunk', (_, id, buf) => { const s = streams[id]; if (s) s.ws.write(Buffer.from(buf)); });
ipcMain.handle('file:close', (_, id) => new Promise(r => { const s = streams[id]; if (!s) return r(null); s.ws.end(() => { delete streams[id]; r(s.target); }); }));
ipcMain.handle('file:showFolder', () => { fs.mkdirSync(recvDir, { recursive: true }); shell.openPath(recvDir); });
ipcMain.handle('file:pick', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths.map(p => ({ path: p, name: path.basename(p), size: fs.statSync(p).size }));
});
ipcMain.handle('file:read', (_, p, start, len) => {
  const fd = fs.openSync(p, 'r'); const b = Buffer.alloc(len);
  const n = fs.readSync(fd, b, 0, len, start); fs.closeSync(fd);
  return b.subarray(0, n);
});
ipcMain.handle('clip:write', (_, t) => require('electron').clipboard.writeText(t));

// ═════════ Atualização automática (GitHub, branch 'updates', grátis) ═════════
const UPDATE = require('./update-config.json'); // { owner, repo }
const verNum = v => String(v).replace(/^v/i, '').split('.').map(n => parseInt(n) || 0);
const isNewer = (a, b) => { const x = verNum(a), y = verNum(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
let updState = { status: 'idle' }, updFile = null, updHash = null, installingUpdate = false;
const sendUpd = () => win && win.webContents.send('update:state', updState);

async function checkUpdate(manual) {
  if (!UPDATE.owner || UPDATE.owner === 'SEU_USUARIO') { if (manual) { updState = { status: 'error', msg: 'Atualização ainda não configurada.' }; sendUpd(); } return; }
  if (['downloading', 'ready'].includes(updState.status)) return sendUpd();
  try {
    updState = { status: 'checking' }; if (manual) sendUpd();
    const base = `https://raw.githubusercontent.com/${UPDATE.owner}/${UPDATE.repo}/${UPDATE.branch || 'updates'}/`;
    const r = await net.fetch(base + 'latest.json?t=' + Date.now(), { headers: { 'User-Agent': 'Shiin-Updater', 'Cache-Control': 'no-cache' } });
    if (!r.ok) throw new Error('Servidor de atualização respondeu ' + r.status);
    const rel = await r.json();
    if (!rel.version || !isNewer(rel.version, app.getVersion())) { updState = { status: 'latest', version: app.getVersion() }; if (manual) sendUpd(); return; }
    const version = String(rel.version).replace(/^v/i, '');
    if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[a-f0-9]{64}$/i.test(rel.sha256 || '')) throw new Error('Manifesto de atualização inválido.');
    const asset = { size: rel.size, hash: rel.sha256.toLowerCase() };
    updState = { status: 'downloading', version, notes: rel.notes || '', pct: 0 }; sendUpd();
    const dl = await net.fetch(base + encodeURIComponent(rel.file) + '?t=' + Date.now(), { headers: { 'User-Agent': 'Shiin-Updater' } });
    if (!dl.ok) throw new Error('Download falhou (' + dl.status + ')');
    const total = +dl.headers.get('content-length') || asset.size;
    const file = path.join(os.tmpdir(), `Shiin-Update-${version}.exe`);
    const ws = fs.createWriteStream(file), hash = require('crypto').createHash('sha256');
    const reader = dl.body.getReader(); let got = 0, lastPct = -1;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      ws.write(Buffer.from(value)); hash.update(value); got += value.length;
      const pct = Math.floor(got / total * 100); if (pct !== lastPct) { lastPct = pct; updState.pct = pct; sendUpd(); }
    }
    await new Promise(res => ws.end(res));
    if (asset.hash !== hash.digest('hex')) { fs.rmSync(file, { force: true }); throw new Error('Arquivo corrompido, vai tentar de novo depois.'); }
    updFile = file; updHash = asset.hash; updState = { status: 'ready', version, notes: updState.notes, approval: process.platform === 'win32' && !isAdmin() }; sendUpd();
  } catch (e) { updState = { status: 'error', msg: e.message }; if (manual) sendUpd(); }
}
ipcMain.handle('update:check', () => checkUpdate(true));
ipcMain.handle('update:state', () => ({ ...updState, current: app.getVersion() }));
ipcMain.handle('update:install', async event => {
  if (!isAppFrame(event.senderFrame) || installingUpdate || !updHash || !updFile || !fs.existsSync(updFile)) return false;
  installingUpdate = true;
  try {
    const digest = crypto.createHash('sha256');
    for await (const part of fs.createReadStream(updFile)) digest.update(part);
    if (digest.digest('hex') !== updHash) {
      updFile = updHash = null;
      updState = { status: 'error', msg: 'O instalador mudou após o download. Procure a atualização novamente.' };
      sendUpd();
      throw Error(updState.msg);
    }
    startupLog('Abrindo instalador da atualização: ' + updFile);
    if (process.platform === 'win32' && !isAdmin()) {
      const file = updFile.replace(/'/g, "''");
      const request = await runPS(`$ErrorActionPreference='Stop'; Start-Process -FilePath '${file}' -ArgumentList '/S' -Verb RunAs`);
      if (request.code !== 0) throw Error('O Windows não abriu o instalador com permissão de administrador.');
    } else {
      const child = spawn(updFile, ['/S'], { detached: true, stdio: 'ignore', windowsHide: true });
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
      child.unref();
    }
    startupLog('Instalador aberto; fechando o Shiin para atualizar.');
    quitting = true;
    try { inputProc && inputProc.kill(); } catch {}
    try { tray && tray.destroy(); tray = null; } catch {}
    try { overlay && overlay.destroy(); } catch {}
    try { app.releaseSingleInstanceLock(); } catch {}
    setTimeout(() => app.exit(0), 200);
    return true;
  } catch (e) { installingUpdate = false; startupLog('Falha ao preparar atualização: ' + e.message); return false; }
});
app.whenReady().then(() => { setTimeout(() => checkUpdate(false), 8000); setInterval(() => checkUpdate(false), 3 * 60 * 60 * 1000); });


// ═════════ Bandeja + acesso sem supervisão ═════════
function showWin() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
let tipShown = false;
function trayTip() { if (tipShown || !tray) return; tipShown = true; try { tray.displayBalloon({ title: 'Shiin', content: 'O Shiin continua aberto aqui na bandeja, pronto para acesso remoto.' }); } catch {} }
function createTray() {
  try {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 16, height: 16 }));
    tray.setToolTip('Shiin');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Abrir o Shiin', click: showWin },
      { type: 'separator' },
      { label: 'Sair', click: () => { quitting = true; app.quit(); } }
    ]));
    tray.on('click', showWin);
  } catch {}
}

const hashPass = (pass, salt) => crypto.scryptSync(String(pass), salt, 32).toString('hex');
const hasTask = () => { try { execSync('schtasks /Query /TN "Shiin"', { stdio: 'ignore' }); return true; } catch { return false; } };
ipcMain.handle('unatt:get', () => { const c = readCfg(); return { enabled: !!c.unattended, hasPass: !!c.hash, autostart: process.platform === 'win32' ? hasTask() : false }; });
ipcMain.handle('unatt:set', (_, enabled, pass) => {
  const c = readCfg();
  if (pass) { if (String(pass).length < 6) return { ok: false, msg: 'A senha precisa ter pelo menos 6 caracteres.' }; c.salt = crypto.randomBytes(16).toString('hex'); c.hash = hashPass(pass, c.salt); }
  if (enabled && !c.hash) return { ok: false, msg: 'Crie uma senha antes de ligar.' };
  c.unattended = !!enabled; writeCfg(c); return { ok: true };
});
const fails = { n: 0, until: 0 };
ipcMain.handle('unatt:check', (_, pass) => {
  const c = readCfg();
  if (!c.unattended || !c.hash) return { ok: false, why: 'desligado' };
  if (Date.now() < fails.until) return { ok: false, why: 'bloqueado' };
  const a = Buffer.from(hashPass(pass || '', c.salt), 'hex'), b = Buffer.from(c.hash, 'hex');
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) { fails.n = 0; return { ok: true }; }
  if (++fails.n >= 5) { fails.n = 0; fails.until = Date.now() + 5 * 60 * 1000; }
  return { ok: false, why: 'senha' };
});
ipcMain.handle('autostart:set', async (_, on) => {
  if (process.platform === 'win32' && !isAdmin()) return { ok: false, needsAdmin: true, msg: 'Esta ação exige administrador.' };
  const c = readCfg();
  const exe = process.execPath.replace(/"/g, '');
  const r = await runPS(on ? `$ErrorActionPreference='Stop'; try { $a = New-ScheduledTaskAction -Execute '${exe.replace(/'/g, "''")}' -Argument '--minimizado'; $t = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME; $p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -RunLevel Highest -LogonType Interactive; $s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Seconds 0); Register-ScheduledTask -TaskName 'Shiin' -Action $a -Trigger $t -Principal $p -Settings $s -Force | Out-Null; Write-Output OK } catch { Write-Output $_.Exception.Message }` : `Unregister-ScheduledTask -TaskName 'Shiin' -Confirm:$false -ErrorAction SilentlyContinue; Write-Output OK`);
  const ok = /OK/.test(r.out);
  if (ok) { c.autostart = !!on; writeCfg(c); }
  return { ok, msg: ok ? '' : r.out.slice(0, 200) };
});
ipcMain.on('app:show', () => showWin());
// Pedido de acesso: traz o Shiin para frente (mesmo escondido na bandeja), pisca e notifica.
ipcMain.on('remote:request', (_, name) => {
  showWin();
  try { win && win.setAlwaysOnTop(true, 'screen-saver'); setTimeout(() => { try { win && win.setAlwaysOnTop(false); } catch {} }, 30000); } catch {}
  try { win && win.flashFrame(true); } catch {}
  try { const n = new Notification({ title: 'Shiin — pedido de acesso', body: `${name} quer acessar seu PC. Abra o Shiin para aceitar.`, urgency: 'critical' }); n.on('click', showWin); n.show(); } catch {}
});
