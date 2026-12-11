const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { spawn, execFileSync } = require('child_process');
const { redact, readSecrets, backoff } = require('../src/pulse-runner');
const { createPulse } = require('../src/pulse');

const fake = ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GaBcDe', 'abcdefghijklmnopqrstuvwxyz0123'].join('.'); // token falso, montado em partes
assert.equal(redact('token=' + fake, []), 'token=[oculto]');
assert.equal(redact('senha supersecreta123 aqui', ['supersecreta123']), 'senha [oculto] aqui');
assert.equal(backoff(1), 2000); assert.equal(backoff(10), 60000);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-test-'));
fs.mkdirSync(path.join(dir, 'src'));
fs.writeFileSync(path.join(dir, '.env'), `DISCORD_TOKEN=${fake}\nGUILD_ID=123\n`);
assert.deepEqual(readSecrets(dir), [fake]);
// Bot falso: mostra o token e cai logo em seguida, para testar o reinício.
fs.writeFileSync(path.join(dir, 'src', 'index.js'), `console.log('online com ${fake}'); console.error('erro TESTE'); setTimeout(() => process.exit(3), 200);`);
fs.writeFileSync(path.join(dir, 'publicar.mjs'), `console.log('publicador ok ' + process.argv.slice(2).join(' ')); setInterval(() => {}, 1000);`);

let cfg = { pulse: { dir, autostart: true } };
const dataDir = path.join(dir, 'shiin');
const pulse = createPulse({ dataDir, documentsDir: dir, readCfg: () => JSON.parse(JSON.stringify(cfg)), writeCfg: c => { cfg = c; } });

(async () => {
  assert.equal(pulse.status().available, true);
  await pulse.init();
  let st = pulse.status();
  assert(st.services.every(s => s.running), 'os dois deveriam estar rodando');
  await new Promise(r => setTimeout(r, 4500));
  const botLog = pulse.logs('bot');
  assert(!botLog.includes(fake), 'token vazou no registro');
  assert(!fs.readFileSync(path.join(dir, 'data', 'bot.log'), 'utf8').includes(fake), 'token vazou no arquivo');
  assert.match(botLog, /online com \[oculto\]/);
  assert.match(botLog, /Reiniciando em 2 s/);
  assert((botLog.match(/Iniciando: node src\/index\.js/g) || []).length >= 2, 'deveria ter reiniciado');
  assert.match(pulse.logs('publicador'), /publicador ok --watch/);

  // Outra instância do Shiin adota os processos em vez de abrir duplicados.
  const pid = pulse.status().services[1].pid;
  const again = createPulse({ dataDir, documentsDir: dir, readCfg: () => cfg, writeCfg: c => { cfg = c; } });
  cfg.pulse.autostart = false;
  await again.init();
  assert.equal(again.status().services[1].pid, pid, 'deveria adotar o processo existente');

  pulse.setOptions({ keepOnExit: true });
  assert.equal(cfg.pulse.keepOnExit, true);
  pulse.shutdown();
  assert(pulse.status().services[1].running, 'manter rodando foi ignorado');
  pulse.setOptions({ keepOnExit: false });
  pulse.shutdown();
  await new Promise(r => setTimeout(r, 500));
  assert(again.status().services.every(s => !s.running), 'deveria ter parado tudo');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('OK: PULSE inicia escondido, reinicia, oculta o token, adota processos e para ao fechar');
})().catch(e => { console.error(e); try { pulse.shutdown(); } catch {} process.exit(1); });
