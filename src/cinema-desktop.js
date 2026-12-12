const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { pathToFileURL } = require('node:url');

const cinemaUrl = 'https://shiin-cinema.multichatpro.workers.dev/cinema/';
const discordChannels = Object.freeze({ link: '1580995353933516850', sala1: '1580995355183554690', sala2: '1580995356320071782' });
const extensions = ['mp4', 'webm', 'm4v', 'mov'];

function configureDisplayCapture({ window, desktopCapturer, dialog, isAppFrame, log }) {
  window.webContents.session.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!request.userGesture || !request.videoRequested || !isAppFrame(request.frame)) { callback(null); return; }
    let source;
    try {
      const sources = (await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } }))
        .filter(item => item.name).slice(0, 18);
      if (sources.length && isAppFrame(request.frame)) {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', title: 'Compartilhar no Shiin', message: 'Escolha o que transmitir',
          detail: request.audioRequested ? 'O áudio inclui os sons do sistema, mesmo ao escolher uma janela.' : 'A imagem será exibida às pessoas da sala.',
          buttons: ['Cancelar', ...sources.map(item => item.name.slice(0, 100))], cancelId: 0, defaultId: 0,
          noLink: true
        });
        if (isAppFrame(request.frame) && response > 0) source = sources[response - 1];
      }
    } catch (error) { log('Falha na seleção de tela: ' + error.message); }
    callback(source ? { video: source, ...(request.audioRequested && process.platform === 'win32' ? { audio: 'loopback' } : {}) } : null);
  });
}

// Som do PC sem o Discord: o shiin-audio.exe captura tudo menos a árvore de processos do Discord,
// para quem está na mesma chamada não ouvir a própria voz voltando pela transmissão do Cinema.
function setupSystemAudio({ ipcMain, isAppFrame, log = () => {} }) {
  const { spawn } = require('node:child_process');
  const exe = path.join(__dirname, 'bin', 'shiin-audio.exe').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
  let child = null;
  const stop = () => { if (child) { const c = child; child = null; try { c.kill(); } catch {} } };

  ipcMain.handle('audio:start', event => new Promise(resolve => {
    if (!isAppFrame(event.senderFrame) || process.platform !== 'win32') return resolve({ ok: false });
    stop();
    let proc;
    try { proc = spawn(exe, [String(process.pid)], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); }
    catch (error) { log('Áudio sem Discord indisponível: ' + error.message); return resolve({ ok: false }); }
    child = proc;
    const sender = event.sender;
    let started = false, errText = '';
    const finish = result => { if (!started) { started = true; resolve(result); } };
    proc.stderr.on('data', data => {
      errText += data;
      const ok = /^OK (\w+)=/m.exec(errText);
      if (ok) finish({ ok: true, excluded: ok[1] });
      else if (/^ERRO/m.test(errText)) { log('Áudio sem Discord: ' + errText.trim()); finish({ ok: false }); }
    });
    proc.stdout.on('data', chunk => {
      if (child !== proc || sender.isDestroyed()) return;
      sender.send('audio:pcm', chunk);
    });
    proc.on('error', error => { log('Áudio sem Discord: ' + error.message); finish({ ok: false }); });
    proc.on('exit', () => { if (child === proc) child = null; finish({ ok: false }); });
    sender.once('destroyed', () => { if (child === proc) stop(); });
    setTimeout(() => finish({ ok: false }), 8000);
  }));
  ipcMain.handle('audio:stop', event => { if (isAppFrame(event.senderFrame)) stop(); });
  return stop;
}

function setupCinemaDesktop({ ipcMain, protocol, net, shell, dialog, window, isAppFrame, dataDir }) {
  const sources = new Map();
  const sourceKeys = new Map();

  ipcMain.handle('cinema:discord', async (event, slot) => {
    if (!isAppFrame(event.senderFrame) || typeof slot !== 'string' || !Object.hasOwn(discordChannels, slot)) return false;
    try {
      await shell.openExternal('discord://-/channels/1531714593951453204/' + discordChannels[slot]);
      return true;
    } catch { return false; }
  });

  ipcMain.handle('cinema:request', async (event, action, body, token) => {
    if (!isAppFrame(event.senderFrame)) return { ok: false, status: 403 };
    const headers = { Origin: 'null', 'Content-Type': 'application/json' };
    let payload = {};
    if (action === 'start-link' && typeof token === 'string' && /^[A-Za-z0-9_.-]{30,4000}$/.test(token)) {
      headers.Authorization = 'Bearer ' + token;
    } else if (action === 'verify' && typeof body?.flow === 'string' && typeof body?.proof === 'string'
        && /^[a-f0-9]{64}$/.test(body.flow) && /^[a-f0-9]{64}$/.test(body.proof)) {
      payload = { flow: body.flow, proof: body.proof };
    } else return { ok: false, status: 400 };
    try {
      const response = await globalThis.fetch(cinemaUrl + action, { method: 'POST', headers, body: JSON.stringify(payload), redirect: 'error', signal: AbortSignal.timeout(12000) });
      return { ok: response.ok, status: response.status, data: await response.json() };
    } catch { return { ok: false, status: 503 }; }
  });

  protocol.handle('shiin-cinema-media', async request => {
    const match = /^shiin-cinema-media:\/\/local\/([a-f0-9]{48})$/.exec(request.url);
    const file = match && sources.get(match[1]);
    if (!file || request.method !== 'GET') return new Response(null, { status: 404 });
    const range = request.headers.get('Range');
    try {
      const result = await net.fetch(pathToFileURL(file).href, { headers: range ? { Range: range } : {} });
      const headers = new Headers(result.headers);
      headers.set('Access-Control-Allow-Origin', 'null');
      headers.set('Cache-Control', 'no-store');
      return new Response(result.body, { status: result.status, headers });
    } catch { return new Response(null, { status: 404 }); }
  });

  ipcMain.handle('cinema:plan', async (event, uid, slot, action) => {
    if (!isAppFrame(event.senderFrame) || typeof uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)
        || !['sala1', 'sala2'].includes(slot) || !['get', 'file', 'screen', 'clear'].includes(action)) return null;
    const key = uid + '-' + slot;
    const storagePath = path.join(dataDir, 'cinema-' + key + '.json');
    if (action === 'file') {
      const result = await dialog.showOpenDialog(window(), { title: 'Escolher filme · ' + (slot === 'sala1' ? 'Sala 1' : 'Sala 2'),
        properties: ['openFile', 'dontAddToRecent'], filters: [{ name: 'Vídeos', extensions }] });
      if (result.canceled) return null;
      if (!isAppFrame(event.senderFrame)) return null;
      const selected = result.filePaths[0];
      if (!extensions.includes(path.extname(selected).slice(1).toLowerCase())) throw Error('Escolha um arquivo MP4, WebM, M4V ou MOV.');
      await fs.writeFile(storagePath, JSON.stringify({ file: selected }), 'utf8');
    } else if (action === 'screen' || action === 'clear') {
      await fs.writeFile(storagePath, JSON.stringify({ screen: action === 'screen' }), 'utf8');
      sources.delete(sourceKeys.get(key));
      sourceKeys.delete(key);
    }
    let plan;
    try { plan = JSON.parse(await fs.readFile(storagePath, 'utf8')); }
    catch { return { kind: 'none' }; }
    if (plan.screen) return { kind: 'screen' };
    if (!plan.file) return { kind: 'none' };
    const name = path.basename(plan.file);
    try {
      if (!extensions.includes(path.extname(name).slice(1).toLowerCase()) || !(await fs.stat(plan.file)).isFile()) return { kind: 'missing', name };
    } catch { return { kind: 'missing', name }; }
    let source = sourceKeys.get(key);
    if (!source || sources.get(source) !== plan.file) {
      if (source) sources.delete(source);
      source = randomBytes(24).toString('hex');
      sources.set(source, plan.file);
      sourceKeys.set(key, source);
    }
    return { kind: 'file', name, url: 'shiin-cinema-media://local/' + source };
  });
}

module.exports = { configureDisplayCapture, setupCinemaDesktop, setupSystemAudio };
