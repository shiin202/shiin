// Gerencia, sem janelas, o bot Discord PULSE e o publicador de atualizações.
// Só aparece quando a pasta do bot existe neste PC (o padrão é Documentos\boot discord).
'use strict';
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { redact, readSecrets } = require('./pulse-runner');

const SERVICES = {
  bot: { name: 'Bot PULSE', script: 'src/index.js', args: [], log: 'bot.log' },
  publicador: { name: 'Publicador', script: 'publicar.mjs', args: ['--watch'], log: 'publicar.log' }
};

function findNode() {
  const candidates = [
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'nodejs', 'node.exe'),
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'nodejs', 'node.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'nodejs', 'node.exe')
  ].filter(Boolean);
  return candidates.find(p => fs.existsSync(p)) || 'node';
}

function tailFile(file, bytes) {
  try {
    const size = fs.statSync(file).size, start = Math.max(0, size - bytes);
    const fd = fs.openSync(file, 'r'), buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start); fs.closeSync(fd);
    let text = buf.toString('utf8');
    if (start > 0) text = text.slice(text.indexOf('\n') + 1);
    return text;
  } catch { return ''; }
}

function createPulse({ dataDir, documentsDir, readCfg, writeCfg, log = () => {} }) {
  const stateFile = path.join(dataDir, 'pulse-pids.json');
  const runnerFile = path.join(dataDir, 'pulse-runner.js');
  const procs = {}; // id -> { pid, since }

  const cfg = () => ({ autostart: true, keepOnExit: false, dir: path.join(documentsDir, 'boot discord'), ...(readCfg().pulse || {}) });
  const dir = () => cfg().dir;
  const available = () => fs.existsSync(path.join(dir(), 'src', 'index.js'));
  const logPath = id => path.join(dir(), 'data', SERVICES[id].log);

  const savePids = () => { try { fs.writeFileSync(stateFile, JSON.stringify(procs)); } catch {} };
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

  // Confere se o PID salvo ainda é o nosso executor (o Windows reaproveita números de PID).
  function isOurRunner(pid) {
    return new Promise(resolve => {
      if (!alive(pid)) return resolve(false);
      execFile('powershell.exe', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`], { windowsHide: true, timeout: 15000 },
        (err, out) => resolve(!err && /pulse-runner\.js/i.test(String(out))));
    });
  }

  async function adopt() {
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch {}
    for (const id of Object.keys(SERVICES)) {
      const p = saved[id];
      if (p && p.pid && await isOurRunner(p.pid)) procs[id] = p;
    }
    savePids();
  }

  function start(id) {
    if (!SERVICES[id]) return { ok: false, msg: 'Serviço desconhecido.' };
    if (!available()) return { ok: false, msg: 'Pasta do bot não encontrada.' };
    if (procs[id] && alive(procs[id].pid)) return { ok: true };
    const svc = SERVICES[id];
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(runnerFile, fs.readFileSync(path.join(__dirname, 'pulse-runner.js'), 'utf8'));
    const child = spawn(findNode(), [runnerFile, dir(), logPath(id), svc.script, ...svc.args], {
      cwd: dir(), detached: true, windowsHide: true, stdio: 'ignore'
    });
    child.on('error', e => log(`PULSE: falha ao abrir ${svc.name}: ${e.message}`));
    child.unref();
    if (!child.pid) return { ok: false, msg: 'Não foi possível iniciar. O Node.js está instalado?' };
    procs[id] = { pid: child.pid, since: Date.now() };
    savePids();
    log(`PULSE: ${svc.name} iniciado (PID ${child.pid}).`);
    return { ok: true };
  }

  function stop(id) {
    const p = procs[id];
    delete procs[id]; savePids();
    if (!p || !alive(p.pid)) return Promise.resolve({ ok: true });
    return new Promise(resolve => {
      execFile('taskkill.exe', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }, () => {
        log(`PULSE: ${SERVICES[id].name} parado.`);
        resolve({ ok: true });
      });
    });
  }

  async function restart(id) { await stop(id); await new Promise(r => setTimeout(r, 800)); return start(id); }

  function status() {
    const c = cfg();
    const services = Object.entries(SERVICES).map(([id, svc]) => {
      const p = procs[id], running = !!(p && alive(p.pid));
      if (p && !running) { delete procs[id]; savePids(); }
      return { id, name: svc.name, running, pid: running ? p.pid : null, since: running ? p.since : null, logFile: logPath(id) };
    });
    return { available: available(), dir: c.dir, autostart: !!c.autostart, keepOnExit: !!c.keepOnExit, services };
  }

  function logs(id, bytes = 48 * 1024) {
    if (!SERVICES[id]) return '';
    return redact(tailFile(logPath(id), Math.min(Math.max(+bytes || 0, 1024), 512 * 1024)), readSecrets(dir()));
  }

  function setOptions(opts) {
    const c = readCfg();
    c.pulse = { ...(c.pulse || {}) };
    if (typeof opts.autostart === 'boolean') c.pulse.autostart = opts.autostart;
    if (typeof opts.keepOnExit === 'boolean') c.pulse.keepOnExit = opts.keepOnExit;
    writeCfg(c);
    return status();
  }

  async function init() {
    if (!available()) return;
    await adopt();
    if (cfg().autostart) for (const id of Object.keys(SERVICES)) start(id);
  }

  // Chamado ao fechar o Shiin: síncrono, para terminar antes do processo sair.
  function shutdown() {
    if (cfg().keepOnExit) return;
    for (const [id, p] of Object.entries(procs)) {
      if (!alive(p.pid)) continue;
      try { require('child_process').execFileSync('taskkill.exe', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {}
      delete procs[id];
    }
    savePids();
  }

  return { init, start, stop, restart, status, logs, setOptions, shutdown, openLogFolder: () => path.join(dir(), 'data') };
}

module.exports = { createPulse, SERVICES, tailFile };
