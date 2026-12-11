// Executa um processo do bot PULSE escondido, grava o registro em arquivo
// sem o token e reinicia o processo se ele cair.
// Uso: node pulse-runner.js <pasta> <arquivo-de-log> <script> [argumentos...]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const MAX_LOG = 2 * 1024 * 1024;

function readSecrets(dir) {
  const secrets = [];
  try {
    for (const line of fs.readFileSync(path.join(dir, '.env'), 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/i.exec(line);
      if (!m || !/TOKEN|SECRET|KEY|PASS/i.test(m[1])) continue;
      const value = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
      if (value.length >= 8) secrets.push(value);
    }
  } catch {}
  return secrets;
}

function redact(text, secrets) {
  let out = String(text);
  for (const s of secrets || []) out = out.split(s).join('[oculto]');
  // Formato de token de bot do Discord, mesmo que não esteja no .env.
  return out.replace(/[A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6,7}\.[A-Za-z0-9_-]{27,40}/g, '[oculto]');
}

function backoff(failures) {
  return Math.min(60000, 2000 * 2 ** Math.max(0, failures - 1));
}

function main() {
  const [dir, logFile, script, ...args] = process.argv.slice(2);
  if (!dir || !logFile || !script) { console.error('Uso: pulse-runner <pasta> <log> <script> [args]'); process.exit(2); }
  const secrets = readSecrets(dir);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });

  const write = text => {
    try {
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_LOG) fs.renameSync(logFile, logFile + '.1');
      fs.appendFileSync(logFile, redact(text, secrets), 'utf8');
    } catch {}
  };
  const stamp = () => new Date().toLocaleString('pt-BR');
  const note = msg => write(`[${stamp()}] [Shiin] ${msg}\n`);

  let child = null, stopping = false, failures = 0;
  const start = () => {
    const began = Date.now();
    note(`Iniciando: node ${[script, ...args].join(' ')}`);
    child = spawn(process.execPath, [script, ...args], { cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FORCE_COLOR: '0' } });
    for (const stream of [child.stdout, child.stderr]) {
      let rest = '';
      stream.setEncoding('utf8');
      stream.on('data', d => {
        const lines = (rest + d).split(/\r?\n/); rest = lines.pop();
        if (lines.length) write(lines.map(l => `[${stamp()}] ${l}\n`).join(''));
      });
      stream.on('end', () => { if (rest) write(`[${stamp()}] ${rest}\n`); });
    }
    child.on('error', e => note('Falha ao abrir o processo: ' + e.message));
    child.on('exit', (code, signal) => {
      child = null;
      if (stopping) return;
      failures = Date.now() - began > 60000 ? 1 : failures + 1;
      const wait = backoff(failures);
      note(`Processo terminou (código ${code ?? signal}). Reiniciando em ${Math.round(wait / 1000)} s.`);
      setTimeout(() => { if (!stopping) start(); }, wait);
    });
  };
  const stop = () => {
    if (stopping) return; stopping = true;
    note('Parando.');
    try { child && child.kill(); } catch {}
    setTimeout(() => process.exit(0), 1500);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  start();
}

if (require.main === module) main();
module.exports = { redact, readSecrets, backoff };
