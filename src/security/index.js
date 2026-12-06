const fs = require('node:fs/promises');
const path = require('node:path');
const { isIP } = require('node:net');
const { randomBytes } = require('node:crypto');
const { windows, listArchive, section, errors } = require('./platform');
const { inspectTree, classification, localItem, inside } = require('./files');
const { openVault } = require('./vault');
const { browserAudit, activityMonitor } = require('./observer');

const choice = {
  firewall: 'Ativar o Firewall do Windows nos perfis Domínio, Privado e Público. As regras existentes ficam em vigor.',
  realtime: 'Ativar a proteção em tempo real no Microsoft Defender.',
  pua: 'Ativar o bloqueio de aplicativos potencialmente indesejados no Microsoft Defender.'
};
const actionSet = new Set(['overview', 'diagnose', 'history', 'quick', 'full', 'offline', 'update', 'scan', 'downloadsScan', 'usb', 'files', 'downloads', 'processes', 'network', 'persistence', 'browsers', 'quarantine', 'isolate', 'restore', 'delete', 'fix', 'undo', 'disable', 'stopProcess', 'block', 'showFile', 'scanRecord', 'export', 'activity', 'watch', 'unwatch', 'links', 'reputation', 'saveKey']);
const eventNames = { 1000: 'Iniciada', 1001: 'Concluída', 1002: 'Interrompida', 1005: 'Falhou' };
const linkUrls = {
  defender: 'windowsdefender://threat/', google: 'https://myaccount.google.com/security', microsoft: 'https://account.microsoft.com/security'
};
const place = /(?:^|[\\/])(?:temp|downloads|appdata|public)(?:[\\/]|$)/i;
const identity = () => randomBytes(16).toString('hex');
const result = (data, info) => ({ data, info });
const excerpt = (value, length = 350) => String(value ?? '').slice(0, length);

function describeOverview(parts, downloads) {
  const defender = section(parts, 'defender', {}), audit = section(parts, 'audit', {}), firewall = section(parts, 'firewall', []);
  const threats = parts?.threats?.ok ? section(parts, 'threats', []) : null, antivirus = section(parts, 'antivirus', []);
  const other = antivirus.filter(item => !/windows defender|microsoft defender/i.test(item.displayName));
  const primary = defender.running === true && defender.enabled === true && (!defender.mode || /^normal$/i.test(defender.mode));
  const blocked = threats === null ? null : threats.filter(t => t.active === true).length;
  const exposed = audit.paths?.filter(input => /(?:^[a-z]:[\\/]*\*?$|^%systemdrive%[\\/]*\*?$|downloads(?:[\\/\\*]|$)|^\*+$)/i.test(input) || input.toLowerCase() === downloads.toLowerCase()) || [];
  const criteria = [
    { name: 'Defender como antivírus principal', weight: 20, pass: typeof defender.enabled === 'boolean' && !other.length ? primary : primary ? true : null },
    { name: 'Proteção em tempo real', weight: 20, pass: primary ? defender.realtime : null },
    { name: 'Firewall ativo nos três perfis', weight: 20, pass: firewall.length === 3 ? firewall.every(profile => profile.Enabled === 1 || profile.Enabled === true) : null },
    { name: 'Definições do Defender atualizadas', weight: 15, pass: primary && typeof defender.outdated === 'boolean' ? !defender.outdated : null },
    { name: 'Proteção contra adulteração', weight: 10, pass: primary ? defender.tamper : null },
    { name: 'Monitoramento de comportamento', weight: 5, pass: primary ? defender.behavior : null },
    { name: 'Bloqueio de aplicativos indesejados', weight: 5, pass: primary && audit.pua != null ? Number(audit.pua) === 1 : null },
    { name: 'Sem exclusões amplas identificadas', weight: 5, pass: Array.isArray(audit.paths) ? exposed.length === 0 : null }
  ];
  const covered = criteria.filter(item => typeof item.pass === 'boolean').reduce((total, item) => total + item.weight, 0);
  const score = covered ? criteria.reduce((total, item) => total + (item.pass === true ? item.weight : 0), 0) : null;
  const fixes = [];
  if (criteria[2].pass === false) fixes.push('firewall');
  if (primary && defender.realtime === false) fixes.push('realtime');
  if (primary && audit.pua != null && Number(audit.pua) !== 1) fixes.push('pua');
  const hardening = section(parts, 'hardening', {}), systemAlerts = [];
  if (hardening.uac === false) systemAlerts.push('Controle de Conta de Usuário desligado.');
  if (hardening.digest === true) systemAlerts.push('WDigest está configurado para reter credenciais de logon.');
  if (hardening.desktopRemote === true && hardening.remoteNla === false) systemAlerts.push('A Área de Trabalho Remota está ativa sem autenticação no nível de rede.');
  return { system: section(parts, 'system', {}), defender, audit, antivirus, other, primary, firewall, score, covered, criteria, exposed, hardening, systemAlerts,
    threats, activeThreats: blocked, history: section(parts, 'history', []).map(item => ({ ...item, status: eventNames[item.event] })),
    usb: section(parts, 'usb', []), lastScan: [defender.quickAt, defender.fullAt, ...section(parts, 'history', []).filter(entry => entry.event === 1001).map(entry => entry.date)].filter(Boolean).sort().at(-1),
    fixes: fixes.map(id => ({ id, change: choice[id] })), errors: errors(parts) };
}

function windowsProtection(overview) {
  if (!overview.primary || overview.other.length) throw Error(overview.other.length ? 'O Windows registrou outro antivírus. Use o painel desse produto para evitar verificações concorrentes.' : 'O Microsoft Defender está indisponível, desativado ou em modo passivo. Confira a Segurança do Windows.');
}

function ipBlockable(address) {
  if (typeof address !== 'string' || ![4, 6].includes(isIP(address)) || address.includes('%')) return false;
  if (address.includes(':')) return !/^(?:0*:)*0*(?:1)?$|^fe[89ab]|^ff|^::ffff:/i.test(address);
  return !/^(?:0|127|169\.254|22[4-9]|23\d|24\d|25\d)\./.test(address);
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
}

function reportLines(report) {
  const lines = [];
  function unfold(value, depth = 0) {
    const pad = '  '.repeat(depth);
    if (Array.isArray(value)) value.forEach(item => { lines.push(pad + '•'); unfold(item, depth + 1); });
    else if (value && typeof value === 'object') for (const [key, field] of Object.entries(value)) {
      if (field && typeof field === 'object') { lines.push(pad + key); unfold(field, depth + 1); }
      else lines.push(pad + key + ' · ' + (field ?? 'Indisponível'));
    }
    else lines.push(pad + String(value ?? 'Indisponível'));
  }
  unfold(report);
  return lines.join('\n');
}

function setupSecurity({ app, ipcMain, BrowserWindow, shell, dialog, safeStorage, isAppFrame, getWindow, dataDir }) {
  const downloads = app.getPath('downloads');
  const directory = path.join(dataDir, 'seguranca');
  const vault = openVault(path.join(directory, 'cofre'), downloads, safeStorage);
  const fileRecords = new Map(), processes = new Map(), entries = new Map(), reputationCache = new Map();
  const requests = [], connectionIps = new Set();
  let job, report = {}, pendingScan, view;
  const monitor = activityMonitor(data => send({ type: 'activity', data }));

  function send(event) {
    const window = getWindow();
    if (window && !window.isDestroyed()) window.webContents.send('security:event', event);
  }

  async function log(action, status, detail) {
    try {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      await fs.appendFile(path.join(directory, 'atividade.log'), JSON.stringify({ date: new Date().toISOString(), action, status, detail }) + '\n', { encoding: 'utf8', mode: 0o600 });
    } catch { /* User-facing results still show operation status. */ }
  }

  async function confirm(message, detail, button = 'Confirmar') {
    const answer = await dialog.showMessageBox(getWindow(), { type:'warning', title:'Central de Segurança', message, detail,
      buttons: ['Cancelar',button], defaultId:0, cancelId:0, noLink:true });
    return answer.response === 1;
  }

  function step(title, done, total) { send({ type: 'progress', title, done, total, cancel: job?.cancel === true }); }

  async function privileged(action, data = {}, options = {}) {
    // The Defender service accepts scans on some PCs without elevating the UI.
    if (['scan','update'].includes(action)) {
      try { return await windows(action, data, options); }
      catch (error) {
        if (view?.system?.elevated === true || !/(?:0x80070005|AccessDenied|UnauthorizedAccess|PermissionDenied|acesso negado|access is denied|acesso foi negado|requer elevação)/i.test(error.message)) throw error;
      }
    }
    return windows(action, data, { ...options, elevate: view?.system?.elevated !== true });
  }

  async function overview(signal) {
    view = describeOverview(await windows('overview', {}, { signal, timeout: 75000 }), downloads);
    report = { ...report, 'Sistema e proteção': view };
    return view;
  }

  async function chooseFolder(folder) {
    const response = await dialog.showOpenDialog(getWindow(), { properties:[folder ? 'openDirectory' : 'openFile', 'dontAddToRecent'] });
    return response.canceled ? null : (await localItem(response.filePaths[0])).target;
  }

  async function signatureMeta(paths, signal) {
    const result = new Map();
    for (let start = 0; start < paths.length; start += 32) {
      signal?.throwIfAborted();
      try {
        const batch = await windows('signatures', { paths: paths.slice(start, start + 32) }, { signal, timeout: 85000 });
        for (const item of section(batch, 'signatures', [])) result.set(item.path, item.meta);
      } catch { signal?.throwIfAborted(); }
    }
    return result;
  }

  async function files(target, signal) {
    const output = await inspectTree(target, { signal, listArchive, onProgress: (visited, found) => {
      if (found === 1 || found % 10 === 0) step(`${visited} itens percorridos · ${found} arquivos analisados`);
    } });
    const meta = await signatureMeta(output.records.filter(file => file.sha256).map(file => file.path).slice(0, 64), signal);
    fileRecords.clear();
    for (const file of output.records) {
      Object.assign(file, meta.get(file.path) || { signature: 'Unavailable' });
      if (['HashMismatch', 'NotTrusted'].includes(file.signature)) file.signals.push({ text: 'O Windows não validou a assinatura digital: ' + file.signature, score: 3 });
      if (!file.level) file.level = classification(file.signals.reduce((score, item) => score + item.score, 0));
      const threats = view?.threats || [];
      if (threats.some(threat => threat.resources?.some(source => String(source).replace(/^file:_?/i, '').toLowerCase() === file.path.toLowerCase()))) file.level = 'Ameaça confirmada pelo antivírus';
      file.id = identity();
      file.canIsolate = inside(downloads, file.path) && !!file.sha256;
      fileRecords.set(file.id, file);
    }
    output.suspect = output.records.filter(file => file.signals.length || file.level === 'Ameaça confirmada pelo antivírus').length;
    output.notes = 'Limites por rodada: 12 níveis, 6.000 itens percorridos, 240 arquivos analisados, 768 MB para SHA-256 e 64 assinaturas digitais.';
    report = { ...report, 'Análise de arquivos': output };
    return output;
  }

  async function network(signal, withRules) {
    const parts = await windows('network', {}, { signal });
    const output = Object.fromEntries(Object.keys(parts).map(key => [key, section(parts, key, [])]));
    connectionIps.clear();
    for (const item of output.tcp) if (ipBlockable(item.RemoteAddress)) connectionIps.add(item.RemoteAddress);
    output.errors = errors(parts);
    if (withRules && !parts.firewallRules?.ok) {
      const extra = await privileged('firewallRules');
      output.firewallRules = section(extra, 'firewallRules', []);
      output.errors = output.errors.filter(item => item.component !== 'firewallRules').concat(errors(extra));
    }
    // Connection addresses remain on screen. They are omitted from exported reports by default.
    report = { ...report, 'Diagnóstico da rede': { tcp: output.tcp.length, udp: output.udp.length, shares: output.shares.length,
      firewallRules: output.firewallRules, errors: output.errors } };
    return output;
  }

  async function processList(signal, connections) {
    const parts = await windows('processes', {}, { signal });
    if (!parts.processes?.ok) throw Error(parts.processes?.error || 'Não foi possível listar os processos.');
    const items = section(parts, 'processes', []);
    const metadata = await signatureMeta([...new Set(items.filter(item => item.path).sort((a,b) => (Number(place.test(b.path)) - Number(place.test(a.path))) || (b.ram - a.ram)).map(item => item.path))].slice(0, 36), signal);
    const tcp = connections?.tcp || [], udp = connections?.udp || [];
    processes.clear();
    for (const entry of items) {
      entry.key = identity();
      Object.assign(entry, metadata.get(entry.path) || { signature: 'Unavailable' });
      const privileged = !entry.path || inside(process.env.SystemRoot || 'C:\\Windows', entry.path) || /^(?:shiin|csrss|lsass|wininit|services|smss|winlogon|svchost|system|explorer)\.exe$/i.test(entry.name);
      const lookalike = /^(?:svchost|winlogon|wininit|lsass|services|csrss)\.exe$/i.test(entry.name) && entry.path && !inside(process.env.SystemRoot || 'C:\\Windows', entry.path);
      entry.reasons = [...(lookalike ? ['Nome semelhante a um componente do Windows em outra localização'] : []), ...(place.test(entry.path || '') ? ['Executável em pasta gravável do usuário'] : []), ...(['HashMismatch','NotTrusted'].includes(entry.signature) ? ['Assinatura inválida'] : [])];
      entry.risk = classification((lookalike ? 4 : 0) + (place.test(entry.path || '') ? 1 : 0) + (entry.reasons.includes('Assinatura inválida') ? 3 : 0));
      entry.connections = tcp.filter(item => item.OwningProcess === entry.id).length + udp.filter(item => item.OwningProcess === entry.id).length;
      entry.endable = !privileged && entry.id > 4 && entry.id !== process.pid && !!entry.created;
      processes.set(entry.key, entry);
    }
    report = { ...report, 'Processos observados': { count: items.length, alerts: items.filter(item => item.reasons.length).map(({ key, ...item }) => item) } };
    return { items, errors: errors(parts) };
  }

  async function persistence(signal) {
    const parts = await windows('persistence', {}, { signal });
    const groups = ['autorun','startup','scheduled','services','drivers','wmi','winlogon'];
    const items = groups.flatMap(key => section(parts, key, []));
    entries.clear();
    for (const entry of items) {
      entry.key = identity();
      entry.alert = place.test(entry.target || '') ? 'Destino em pasta gravável do usuário.' : '';
      if (entry.category === 'Assinatura WMI') entry.alert = 'Vínculo permanente. Confira se o reconhece.';
      if (entry.category === 'Winlogon' && !/(?:^|[\\/])(?:explorer|userinit)\.exe$/i.test(entry.target || '')) entry.alert = 'Destino diferente das entradas usuais do Windows.';
      entries.set(entry.key, entry);
    }
    const roots = section(parts, 'roots', []).map(row => ({ ...row, expired: Date.parse(row.expires) < Date.now() }));
    const data = { items, hosts: section(parts, 'hosts', []), roots, errors: errors(parts) };
    report = { ...report, 'Inicialização e persistência': { summary: items.length, alerts: items.filter(item => item.alert), hostsEntries: data.hosts.length, expiredRoots: roots.filter(row => row.expired), errors: data.errors } };
    return data;
  }

  async function scan(kind, target) {
    const state = await overview();
    windowsProtection(state);
    const initialId = Math.max(0, ...state.history.map(item => item.record));
    const requested = new Date().toISOString();
    pendingScan = { requested, initialId, kind, custom: !!target };
    job.cancel = false;
    send({ type: 'progress', title: 'Verificação solicitada ao Defender. Consulte os eventos do Windows para acompanhar.', defender: true, cancel: false });
    try {
      const output = await privileged('scan', { kind, path: target }, { timeout: kind === 'full' ? 6 * 60 * 60 * 1000 : 60 * 60 * 1000 });
      report = { ...report, 'Comando de verificação': { ...pendingScan, state: 'Comando aceito pelo Defender' } };
      return section(output, 'operation', 'Solicitação concluída.');
    } catch (error) { pendingScan = null; throw error; }
  }

  async function history(signal) {
    const raw = await windows('history', {}, { signal, timeout: 15000 });
    const items = section(raw, 'history', []).map(item => ({ ...item, status: eventNames[item.event] }));
    let state;
    if (pendingScan) {
      const own = items.filter(item => item.record > pendingScan.initialId && Date.parse(item.date) >= Date.parse(pendingScan.requested) - 1000);
      const start = own.find(item => item.event === 1000), end = start?.scan ? own.find(item => item.scan === start.scan && item.event !== 1000) : null;
      state = end?.status || (start ? 'Em execução' : 'Aguardando evento do Defender');
      if (end) {
        report = { ...report, 'Comando de verificação': { ...pendingScan, state, end: end.date } };
        pendingScan = null;
      }
    }
    return { items, state, errors: errors(raw) };
  }

  async function diagnose(settings, signal) {
    const kind = settings?.kind === 'full' ? 'full' : 'quick';
    if (!await confirm('Analisar meu computador', 'Confirma a consulta local dos arquivos e serviços e a atualização das definições pela Microsoft, se o Defender estiver ativo? O Defender pode isolar ameaças conforme suas configurações.')) return result(null, 'Operação cancelada.');
    report = { 'Data': new Date().toISOString(), 'Limitações': ['Uma verificação não garante ausência de malware.', 'Endereços de conexões e credenciais não são incluídos na exportação.'] };
    const diagnostics = [], completed = {};
    const tasks = [
      ['Estado dos serviços de proteção', () => overview(signal)],
      ['Atualização das definições', async () => { windowsProtection(view); return section(await privileged('update', {}, { timeout: 180000 }), 'operation', 'Atualização solicitada.'); }],
      ['Preferências e exclusões do Defender', () => overview(signal)],
      ['Arquivos na pasta Downloads', () => files(downloads, signal)],
      ['Inicialização, tarefas, serviços e persistência', () => persistence(signal)],
      ['Conexões, firewall, DNS e proxy', () => network(signal)],
      ['Processos ativos e assinaturas', () => processList(signal, completed['Conexões, firewall, DNS e proxy'])],
      ['Configurações dos navegadores', () => browsers(signal)],
      ['Verificação pelo Microsoft Defender', () => scan(kind)]
    ];
    for (const [index, [title, run]] of tasks.entries()) {
      signal.throwIfAborted();
      step(title, index, tasks.length);
      try { completed[title] = await run(); diagnostics.push({ title, status: 'Etapa consultada' }); }
      catch (error) { signal.throwIfAborted(); diagnostics.push({ title, status: 'Não concluída', detail: excerpt(error.message) }); }
    }
    report = { ...report, 'Etapas do diagnóstico': diagnostics, 'Recomendações': recommendations(view) };
    step('Etapas do diagnóstico encerradas', tasks.length, tasks.length);
    return result({ diagnostics, summary: view, recommendations: recommendations(view) }, 'Confira as etapas, falhas e recomendações do relatório.');
  }

  function recommendations(state) {
    const output = state?.fixes.map(item => item.change) || [];
    if (state?.activeThreats) output.push('Consulte o histórico de proteção do Defender e confirme as ações para as ameaças ativas.');
    if (state?.exposed.length) output.push('Revise as exclusões de caminhos amplos no Defender.');
    if (state?.systemAlerts.length) output.push(...state.systemAlerts);
    if (state?.other.length) output.push('Consulte o produto registrado pelo Windows para confirmar o estado de proteção.');
    return output.length ? output : ['Verifique os itens sem dados e revise as evidências que exigem atenção.'];
  }

  async function browsers(signal) {
    const data = await browserAudit(process.env.LOCALAPPDATA || app.getPath('appData'), app.getPath('appData'), signal);
    report = { ...report, 'Navegadores': data };
    return data;
  }

  async function reviewFixes(value, signal) {
    const state = await overview(signal);
    const chosen = [...new Set(Array.isArray(value) ? value : [])].filter(id => state.fixes.some(item => item.id === id));
    if (!chosen.length) throw Error('Selecione uma correção ainda disponível no painel.');
    if (!await confirm('Corrigir problemas selecionados', chosen.map(id => '• ' + choice[id]).join('\n') + '\n\nO Shiin guardará o estado anterior e tentará criar um ponto de restauração.', 'Corrigir')) return result(null, 'Operação cancelada.');
    await vault.save(identity(), { type:'hardening', source:'Proteções do Windows', reason:chosen.map(id => choice[id]).join(' '), date:new Date().toISOString(), backup:state });
    if (chosen.some(id => id !== 'firewall')) windowsProtection(state);
    const response = await privileged('fixBatch', { ids:chosen }, { timeout:180000 });
    const details = section(response, 'operation', []).map(item => ({ change: choice[item.id] || 'Ponto de restauração',
      state: item.ok ? 'Comando aceito' : excerpt(item.detail) }));
    report['Correções selecionadas'] = details;
    return result({ details, summary: await overview(signal) }, 'Confira o estado efetivo. Políticas do Windows podem impedir uma mudança.');
  }

  async function quarantineTask(action, id) {
    if (action === 'quarantine') return result(await vault.list());
    if (action === 'isolate') {
      const selected = fileRecords.get(id);
      if (!selected?.canIsolate) throw Error('Selecione um arquivo da análise de Downloads.');
      if (!await confirm('Isolar este arquivo no Shiin?', selected.path + '\nO original sai de Downloads depois que a cópia criptografada é salva.', 'Isolar')) return result(null, 'Operação cancelada.');
      await vault.isolate(selected);
      return result(await vault.list(), 'Arquivo isolado.');
    }
    const record = await vault.read(id);
    if (record.type !== 'file') throw Error('Esta ação é exclusiva para arquivos isolados.');
    if (action === 'restore') {
      if (!await confirm('Restaurar o arquivo original?', record.source + '\nO arquivo voltará ao caminho original. Só restaure se tiver confirmado a procedência.', 'Restaurar')) return result(null, 'Operação cancelada.');
      await vault.restore(id);
      return result(await vault.list(), 'Arquivo restaurado. A cópia no cofre continua disponível.');
    }
    if (!await confirm('Excluir definitivamente a cópia isolada?', record.source + '\nO item criptografado será removido do cofre. Essa exclusão é definitiva.', 'Excluir definitivamente')) return result(null, 'Operação cancelada.');
    await vault.removeFile(id);
    return result(await vault.list(), 'Registro e arquivo isolado excluídos.');
  }

  async function networkAndStartup(action, key) {
    if (action === 'undo') {
      const row = await vault.read(key);
      if (!['firewallBlock','task','run'].includes(row.type)) throw Error('Esse registro é apenas para auditoria.');
      if (!await confirm('Restaurar a configuração anterior?', row.source, 'Restaurar')) return result(null, 'Operação cancelada.');
      const restore = { firewallBlock:'firewallUndo', task:'taskUndo', run:'runUndo' }[row.type];
      if (row.type === 'run') await windows(restore, row.backup);
      else await privileged(restore, row.backup);
      return result(await vault.list(), 'Solicitação de restauração concluída.');
    }
    if (action === 'block') {
      if (!connectionIps.has(key) || !ipBlockable(key)) throw Error('Atualize a lista de conexões e selecione um endereço remoto.');
      if (!await confirm('Bloquear a saída para este endereço?', key + '\nO Windows vai bloquear tráfego de saída para esse IP em todos os perfis. Isso pode interromper serviços que usam o mesmo endereço.', 'Bloquear')) return result(null, 'Operação cancelada.');
      const data = { id:'ShiinSecurity-' + identity(), address:key };
      await vault.save(identity(), { type:'firewallBlock', source:key, reason:'Regra de saída solicitada', date:new Date().toISOString(), backup:data });
      await privileged('firewallBlock', data);
      return result(null, 'Regra criada. Para removê-la, abra Cofre e ações.');
    }
    const entry = entries.get(key);
    if (!['run','task'].includes(entry?.action)) throw Error('Selecione uma tarefa de terceiros ou uma entrada de inicialização pessoal.');
    const data = { source:entry.source, name:entry.name, target:entry.target };
    if (!await confirm('Desativar a entrada selecionada?', entry.name + '\n' + entry.source + '\nO Shiin guardará os dados para restauração.', 'Desativar')) return result(null, 'Operação cancelada.');
    if (entry.action === 'run') Object.assign(data, section(await windows('runBackup', data), 'operation', {}));
    await vault.save(identity(), { type:entry.action, source:entry.name + ' · ' + entry.source, reason:'Entrada selecionada para desativação', date:new Date().toISOString(), backup:data });
    if (entry.action === 'run') await windows('runDisable', data);
    else await privileged('taskDisable', data);
    return result(null, 'Entrada desativada. O registro de restauração está em Cofre e ações.');
  }

  async function reputation(settings, signal) {
    const input = String(settings?.value || '').trim();
    const type = settings?.type;
    let target;
    if (type === 'files' && /^[a-f0-9]{64}$/i.test(input)) target = input.toLowerCase();
    if (type === 'domains' && input.length < 254 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/i.test(input)) target = input.toLowerCase();
    if (type === 'urls' && input.length <= 2048) {
      const parsed = new URL(input);
      if (['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) {
        parsed.hash = '';
        if (parsed.search) throw Error('Remova os parâmetros da URL para evitar enviar dados da sessão.');
        target = Buffer.from(parsed.href).toString('base64url');
      }
    }
    if (!target) throw Error('Informe um SHA-256, domínio ou URL pública válida.');
    const id = type + '/' + target, cached = reputationCache.get(id);
    if (cached && cached.expires > Date.now()) return result(cached.data, 'Resultado em cache nesta sessão.');
    const keyFile = path.join(directory, 'vt.dpapi');
    let key;
    try { await localItem(keyFile); key = safeStorage.decryptString(await fs.readFile(keyFile)); }
    catch { throw Error('Configure sua chave pessoal do VirusTotal na Central de Segurança.'); }
    if (!await confirm('Consultar o VirusTotal?', 'Enviar apenas este identificador para consultar um relatório existente:\n' + input, 'Consultar')) return result(null, 'Operação cancelada.');
    const now = Date.now();
    while (requests.length && requests[0] < now - 86400000) requests.shift();
    if (requests.length >= 500 || requests.filter(time => time > now - 60000).length >= 4) throw Error('Limite local do VirusTotal atingido. Tente depois.');
    requests.push(now);
    const response = await fetch('https://www.virustotal.com/api/v3/' + id, { headers: { 'x-apikey': key }, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
    if (response.status === 404) return result({ exists:false }, 'O VirusTotal não tem um relatório para esse identificador.');
    if (response.status === 429) throw Error('A API do VirusTotal atingiu seu limite.');
    if (!response.ok) throw Error('Consulta recusada pelo VirusTotal. Confira sua chave e o limite da conta.');
    const data = (await response.json()).data?.attributes || {};
    const normalized = { exists:true, stats:data.last_analysis_stats || {}, date: data.last_analysis_date ? new Date(data.last_analysis_date * 1000).toISOString() : null,
      engines: Object.values(data.last_analysis_results || {}).slice(0, 100).map(item => ({ engine:item.engine_name, category:item.category, detail:item.result })) };
    if (reputationCache.size >= 100) reputationCache.delete(reputationCache.keys().next().value);
    reputationCache.set(id, { data: normalized, expires: now + 3600000 });
    return result(normalized);
  }

  async function exportReport(format) {
    if (!['html','txt','pdf','json'].includes(format)) throw Error('Formato de relatório inválido.');
    if (!Object.keys(report).length) throw Error('Faça uma consulta antes de exportar.');
    const response = await dialog.showSaveDialog(getWindow(), { title:'Exportar relatório da Central de Segurança', defaultPath:'Shiin-Seguranca.' + format, filters:[{ name: format.toUpperCase(), extensions:[format] }] });
    if (response.canceled) return result(null,'Exportação cancelada.');
    const target = response.filePath;
    if (path.extname(target).toLowerCase() !== '.' + format || !path.isAbsolute(target) || target.slice(2).includes(':')) throw Error('Informe um caminho local com a extensão escolhida.');
    await localItem(path.dirname(target));
    const normalized = { 'Gerado em': new Date().toISOString(), ...report };
    const text = reportLines(normalized);
    const html = '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Relatório do Shiin</title><style>body{margin:2em;font-family:Arial;color:#182338}h1{color:#163c5d}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.4 Arial}</style><h1>Central de Segurança do Shiin</h1><pre>' + escapeHTML(text) + '</pre></html>';
    let content = format === 'json' ? JSON.stringify(normalized,null,2) : format === 'txt' ? text : html;
    if (format === 'pdf') {
      const temp = path.join(directory, 'relatorio-' + identity() + '.html');
      await fs.mkdir(directory, { recursive:true, mode:0o700 });
      const window = new BrowserWindow({ show:false, webPreferences:{ sandbox:true, javascript:false, contextIsolation:true } });
      try { await fs.writeFile(temp, html, { flag:'wx', mode:0o600 }); await window.loadFile(temp); content = await window.webContents.printToPDF({ pageSize:'A4' }); }
      finally { window.destroy(); await fs.unlink(temp).catch(() => {}); }
    }
    await fs.writeFile(target, content, { flag:'wx' });
    return result(null,'Relatório salvo.');
  }

  async function dispatch(action, input, signal) {
    if (action === 'overview') return result(await overview(signal));
    if (action === 'history') return result(await history(signal));
    if (action === 'diagnose') return diagnose(input, signal);
    if (action === 'files' || action === 'downloads') {
      const selected = action === 'downloads' ? downloads : await chooseFolder(input?.folder === true);
      return selected ? result(await files(selected, signal)) : result(null, 'Seleção cancelada.');
    }
    if (action === 'processes') return result(await processList(signal, await network(signal)));
    if (action === 'network') return result(await network(signal, input?.withRules === true));
    if (action === 'persistence') return result(await persistence(signal));
    if (action === 'browsers') return result(await browsers(signal));
    if (action === 'fix') return reviewFixes(input, signal);
    if (['quarantine','isolate','restore','delete'].includes(action)) return quarantineTask(action,input);
    if (['undo','block','disable'].includes(action)) return networkAndStartup(action,input);
    if (action === 'activity') return result(monitor.snapshot());
    if (action === 'watch') {
      if (!await confirm('Monitorar a atividade dos arquivos pessoais?', 'O Shiin vai contar alterações em Documentos e na Área de Trabalho durante esta sessão. Os nomes e o conteúdo dos arquivos não são enviados.', 'Monitorar')) return result(null,'Operação cancelada.');
      return result(await monitor.start([app.getPath('documents'), app.getPath('desktop')]));
    }
    if (action === 'unwatch') { monitor.stop(); return result(monitor.snapshot(),'Monitoramento encerrado.'); }
    if (action === 'links') {
      if (typeof input !== 'string' || !Object.hasOwn(linkUrls,input)) throw Error('Destino desconhecido.');
      await shell.openExternal(linkUrls[input]);
      return result();
    }
    if (action === 'export') return exportReport(input);
    if (action === 'saveKey') {
      if (!safeStorage.isEncryptionAvailable() || typeof input !== 'string' || !/^[a-z0-9_-]{20,128}$/i.test(input)) throw Error('Informe uma chave válida com armazenamento protegido pelo Windows.');
      await fs.mkdir(directory, { recursive:true, mode:0o700 });
      const keyFile = path.join(directory, 'vt.dpapi');
      try { await localItem(keyFile); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      await fs.writeFile(keyFile, safeStorage.encryptString(input), { mode:0o600 });
      reputationCache.clear();
      return result(null,'Chave salva no Windows.');
    }
    if (action === 'reputation') return reputation(input, signal);
    if (action === 'showFile' || action === 'stopProcess' || action === 'scanRecord') {
      const entry = processes.get(input) || fileRecords.get(input);
      if (!entry?.path) throw Error('O caminho deste item não está disponível.');
      const { target } = await localItem(entry.path);
      if (action === 'showFile') { shell.showItemInFolder(target); return result(); }
      if (action === 'scanRecord') {
        if (!await confirm('Verificar este arquivo com o Defender?', target, 'Verificar')) return result(null,'Operação cancelada.');
        return result(null, await scan('custom', target));
      }
      if (!entry.endable || !await confirm('Encerrar o processo selecionado?', entry.name + ' · PID ' + entry.id + '\nO trabalho não salvo nesse programa pode ser perdido.', 'Encerrar')) return result(null,'Encerramento cancelado.');
      return result(null, section(await windows('stopProcess', { id:entry.id, path:target, created:entry.created }), 'operation', 'Encerramento solicitado.'));
    }
    const before = await overview(signal);
    windowsProtection(before);
    if (action === 'offline') {
      if (!await confirm('Reiniciar para verificar com o Defender Offline?', 'Salve seu trabalho. O Windows poderá reiniciar imediatamente. Se usar BitLocker, confirme antes que você tem acesso à chave de recuperação.', 'Solicitar reinício')) return result(null,'Operação cancelada.');
      return result(null, section(await privileged('offline', {}, { timeout:90000 }), 'operation', 'Solicitação enviada.'));
    }
    if (action === 'update') {
      if (!await confirm('Atualizar as definições do Defender?', 'O Windows fará a consulta ao serviço de atualização da Microsoft.', 'Atualizar')) return result(null,'Operação cancelada.');
      return result(await overviewAfterUpdate(signal));
    }
    let selected;
    if (action === 'scan') { selected = await chooseFolder(input?.folder === true); if (!selected) return result(null,'Seleção cancelada.'); }
    if (action === 'downloadsScan') selected = (await localItem(downloads)).target;
    if (action === 'usb') {
      if (typeof input !== 'string' || !/^[a-z]:$/i.test(input) || !before.usb.some(device => device.DeviceID === input)) throw Error('Selecione um dispositivo USB da lista atual.');
      selected = (await localItem(input + '\\')).target;
    }
    if (!await confirm('Iniciar a verificação no Microsoft Defender?', (selected || (action === 'full' ? 'Computador inteiro' : 'Áreas prioritárias do computador')) + '\nO Defender pode colocar ameaças em quarentena de acordo com as suas configurações.', 'Verificar')) return result(null,'Operação cancelada.');
    return result(null, await scan(selected ? 'custom' : action, selected));
  }

  async function overviewAfterUpdate(signal) {
    await privileged('update', {}, { timeout:180000 });
    return overview(signal);
  }

  ipcMain.handle('security:run', async (event, action, input) => {
    if (!isAppFrame(event.senderFrame) || !actionSet.has(action)) return { ok:false, error:'Ação de segurança não reconhecida.' };
    if (action === 'history' && job && !job.cancel) {
      try { return { ok:true, data:await history() }; } catch (error) { return { ok:false, error:excerpt(error.message) }; }
    }
    if (job) return { ok:false, error:'Outra ferramenta da Central de Segurança está em execução.' };
    const controller = new AbortController();
    job = { controller, cancel:['overview','diagnose','files','downloads','processes','network','persistence','browsers','history','reputation'].includes(action) };
    step('Consultando a Central de Segurança…');
    try {
      const output = await dispatch(action, input, controller.signal);
      if (action !== 'history') await log(action,'respondido');
      return { ok:true, ...output };
    } catch (error) {
      await log(action, controller.signal.aborted ? 'cancelado' : 'erro', error.code || error.name);
      return { ok:false, error:controller.signal.aborted ? 'Consulta cancelada.' : excerpt(error.message, 480) };
    } finally { job = null; send({ type:'idle' }); }
  });

  ipcMain.handle('security:cancel', event => {
    if (!isAppFrame(event.senderFrame) || !job?.cancel) return false;
    job.controller.abort();
    return true;
  });
  app.on('before-quit', () => { monitor.stop(); if (job?.cancel) job.controller.abort(); });
}

module.exports = { setupSecurity, describeOverview, ipBlockable, reportLines };
