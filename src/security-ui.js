(function () {
  'use strict';
  const root = document.getElementById('securityHub');
  if (!root || !window.shiin?.securityRun) return;
  const results = {};
  let current = 'summary', advanced = false, busy = false, filter = '', risky = false, updateTimer, defenderRunning = false;
  const opts = [['summary','Visão geral'],['scan','Verificações'],['files','Arquivos'],['processes','Processos'],['persistence','Inicialização'],['network','Rede'],['activity','Atividade'],['browsers','Navegadores'],['quarantine','Cofre e ações'],['reputation','Reputação']];
  const sign = { Valid:'Válida', NotSigned:'Sem assinatura', HashMismatch:'Hash divergente', NotTrusted:'Não confiável', UnknownError:'Falha na validação', NotSupported:'Formato sem suporte', Unavailable:'Não consultada' };
  const date = input => input && Number.isFinite(Date.parse(input)) ? new Date(input).toLocaleString('pt-BR') : 'Indisponível';
  const bytes = value => !Number.isFinite(value) ? 'Indisponível' : value < 1048576 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1048576).toFixed(1)} MB`;
  const onOff = value => value === true ? 'Ativo' : value === false ? 'Inativo' : 'Indisponível';
  const append = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const row = (...nodes) => { const element = append('div', null, 'sec-row'); element.append(...nodes); return element; };
  const paragraph = text => append('p', text, 'sec-muted');
  function button(text, action, primary = false) {
    const element = append('button', text, primary ? 'primary sm' : 'ghost sm');
    element.type = 'button';
    element.onclick = action;
    return element;
  }
  const act = (text, action, value, pane, primary) => button(text, () => run(action, value, pane), primary);
  function select(entries, label) {
    const element = append('select');
    element.setAttribute('aria-label', label);
    for (const [value, name] of entries) { const option = append('option', name); option.value = value; element.append(option); }
    return element;
  }
  function field(label, type = 'search') {
    const entry = append('input');
    entry.type = type;
    entry.placeholder = label;
    entry.setAttribute('aria-label', label);
    return entry;
  }
  function box(title, ...nodes) { const element = append('section', null, 'card sec-card'); if (title) element.append(append('h3', title)); element.append(...nodes); return element; }
  function details(title, ...nodes) { const element = append('details', null, 'card sec-card'); element.append(append('summary', title), ...nodes); return element; }
  function textList(items, format) {
    const ul = append('ul', null, 'sec-list');
    if (!items?.length) return paragraph('Nenhum registro disponível.');
    ul.append(...items.map(item => append('li', format(item))));
    return ul;
  }
  function diagnostics(errors) {
    return errors?.length ? details('Falhas e limitações desta consulta', textList(errors, error => error.component + ' · ' + error.detail)) : append('div');
  }
  const status = append('p', '', 'sec-status');
  status.setAttribute('role','status');
  const meter = append('progress');
  meter.hidden = true;
  meter.setAttribute('aria-label','Progresso informado pela ferramenta');
  const cancel = button('Cancelar consulta', () => shiin.securityCancel());
  cancel.hidden = true;
  const mode = button('Modo avançado', () => { advanced = !advanced; if (!advanced && !opts.slice(0,3).some(([id]) => id === current)) current = 'summary'; render(); });
  const nav = append('nav', null, 'sec-row sec-nav');
  nav.setAttribute('aria-label','Ferramentas da Central de Segurança');
  const body = append('div', null, 'sec-body');
  const formats = select([['html','HTML'],['pdf','PDF'],['txt','TXT'],['json','JSON']], 'Formato do relatório');
  root.append(row(mode, formats, button('Exportar relatório', () => run('export',formats.value))), nav, row(status, cancel), meter, body);
  cancel.classList.add('sec-cancel');

  async function run(action, value, pane) {
    if (busy) return;
    busy = true;
    status.textContent = 'Consultando…';
    status.dataset.error = 'false';
    try {
      const response = await shiin.securityRun(action, value);
      if (!response.ok) throw Error(response.error);
      if (response.data) {
        if (pane) results[pane] = response.data;
        if (response.data.summary) results.summary = response.data.summary;
      }
      status.textContent = response.info || 'Consulta concluída.';
      if (['quick','full','scan','scanRecord','downloadsScan','usb','diagnose'].includes(action)) scheduleHistory();
      render();
    } catch (error) {
      status.textContent = error.message;
      status.dataset.error = 'true';
    } finally { busy = false; }
  }

  function scheduleHistory() {
    if (updateTimer) return;
    updateTimer = setInterval(async () => {
      if ((busy && !defenderRunning) || current !== 'scan' || !document.getElementById('p-seguranca').classList.contains('on')) return;
      try {
        const response = await shiin.securityRun('history');
        if (!response.ok) return;
        results.scan = response.data;
        renderPanel();
        if (!['Aguardando evento do Defender','Em execução'].includes(response.data.state)) { clearInterval(updateTimer); updateTimer = null; }
      } catch { /* The manual refresh stays available. */ }
    }, 10000);
  }

  function tab(id) {
    current = id;
    filter = ''; risky = false;
    render();
  }
  function render() {
    mode.textContent = advanced ? 'Modo simples' : 'Modo avançado';
    mode.setAttribute('aria-pressed',String(advanced));
    nav.replaceChildren(...(advanced ? opts : opts.slice(0,3)).map(([id,label]) => {
      const item = button(label, () => tab(id), id === current);
      if (id === current) item.setAttribute('aria-current','page');
      return item;
    }));
    renderPanel();
  }

  function statsCard(label, value, note, level) {
    const card = box(null, append('span', label, 'sec-muted'), append('b', value, 'sec-stat'), paragraph(note));
    if (level) card.dataset.level = level;
    return card;
  }
  function summary() {
    const choice = select([['quick','Verificação rápida'],['full','Verificação completa']], 'Tipo de verificação antivírus');
    const tools = row(button('Analisar meu computador', () => run('diagnose',{kind:choice.value},'diagnostic'), true), choice,
      act('Atualizar painel','overview',null,'summary'), act('Histórico do Defender','links','defender'));
    const state = results.summary;
    if (!state) return [tools,paragraph('Atualize o painel para consultar o estado da proteção.')];
    const all = append('div',null,'sec-grid');
    const health = state.activeThreats > 0 ? 'Ameaças ativas' : state.score === 100 ? 'Controles verificados' : 'Revisar proteção';
    all.append(statsCard(health,state.score == null ? '—' : `${state.score}/100`, `Critérios com dados: ${state.covered}/100`,state.activeThreats > 0 ? 'critical' : state.score === 100 ? 'good' : 'warning'),
      statsCard('Microsoft Defender',state.primary ? 'Ativo' : state.defender.mode || 'Indisponível', 'Tempo real · ' + onOff(state.defender.realtime),state.primary && state.defender.realtime ? 'good' : 'warning'),
      statsCard('Firewall',state.firewall.length ? `${state.firewall.filter(item => item.Enabled === true || item.Enabled === 1).length}/${state.firewall.length}` : '—', 'Perfis ativos'),
      statsCard('Detecções',state.threats === null ? '—' : String(state.threats.length),state.activeThreats == null ? 'Ameaças ativas indisponíveis' : `${state.activeThreats} ativas`,state.activeThreats > 0 ? 'critical' : null));
    const score = details('Como a pontuação é calculada', paragraph('A soma usa somente os pontos dos critérios que passaram. Critérios sem dados aparecem como indisponíveis. A nota não comprova ausência de vírus.'),
      textList(state.criteria, item => `${item.name} · ${item.weight} pontos · ${item.pass === true ? 'Verificado' : item.pass === false ? 'Atenção' : 'Sem dados'}`));
    const audits = details('Preferências, políticas e exclusões do Defender',
      textList([`Proteção contra adulteração · ${onOff(state.defender.tamper)}`,`Monitoramento de comportamento · ${onOff(state.defender.behavior)}`,
        `Proteção na nuvem · ${Number(state.audit.cloud) === 0 ? 'Desativada' : state.audit.cloud != null ? 'Ativa' : 'Indisponível'}`,
        `Bloqueio de aplicativos indesejados · ${setting(state.audit.pua)}`,`Acesso controlado a pastas · ${setting(state.audit.controlled)}`], item => item),
      ...[['paths','Caminhos'],['processes','Processos'],['extensions','Extensões'],['policies','Políticas identificadas']].map(([id,title]) => row(append('b', title), textList(state.audit[id], value => value))));
    const suggestions = box('Correções disponíveis');
    const selected = [];
    for (const item of state.fixes) {
      const label = append('label',null,'sec-check'), check = append('input');
      check.type='checkbox'; label.append(check,document.createTextNode(item.change));
      selected.push([item.id,check]); suggestions.append(label);
    }
    if (selected.length) suggestions.append(button('Corrigir problemas selecionados',() => run('fix',selected.filter(([,check])=>check.checked).map(([id])=>id),'corrections'),true));
    else suggestions.append(paragraph('Nenhuma correção automática foi indicada pelos dados disponíveis.'));
    if (results.corrections?.details) suggestions.append(textList(results.corrections.details, item => item.change + ' · ' + item.state));
    const notices = [
      `Última atualização das definições · ${date(state.defender.signatureAt)}`, `Última verificação concluída · ${date(state.lastScan)}`,
      state.other.length ? `Outro antivírus registrado · ${state.other.map(item=>item.displayName).join(', ')}` : '',
      state.exposed.length ? `Exclusões amplas para revisar · ${state.exposed.join(', ')}` : '',
      results.files ? `Arquivos com indicadores na última análise · ${results.files.suspect}` : ''
    ].filter(Boolean);
    const plans = results.diagnostic;
    const systemChecks = details('Configurações do Windows',
      paragraph('Última correção registrada pelo inventário · ' + (state.hardening.hotfix || 'Indisponível') + ' · ' + date(state.hardening.hotfixDate)),
      paragraph('A lista de correções instalada não é uma consulta de vulnerabilidades por CVE.'),textList(state.systemAlerts,item=>item));
    return [tools, all, box(null,textList(notices, item=>item)), score, audits, systemChecks, suggestions,
      ...(plans ? [box('Diagnóstico do computador',textList(plans.diagnostics, item => `${item.title} · ${item.status}${item.detail ? ' · ' + item.detail : ''}`),textList(plans.recommendations,item=>item))] : []), diagnostics(state.errors)];
  }

  function setting(value) { return value == null ? 'Indisponível' : ({0:'Desativado',1:'Ativo',2:'Auditoria'}[value] || String(value)); }

  function scans() {
    const out = [box('Verificação pelo Microsoft Defender', row(
      act('Rápida','quick'),act('Completa','full'),act('Selecionar arquivo','scan',{folder:false}),act('Selecionar pasta','scan',{folder:true}),
      act('Verificar Downloads','downloadsScan'),act('Defender Offline · reinicia o PC','offline'),act('Atualizar definições','update',null,'summary')
    ), paragraph('O histórico mostra os eventos reais que o Defender registra. A porcentagem e o cancelamento da verificação em curso dependem do Windows.'))];
    const usb = results.summary?.usb || [];
    if (usb.length) {
      const disks = select(usb.map(item=>[item.DeviceID,`${item.DeviceID} ${item.VolumeName || 'USB'}`]),'Dispositivo USB');
      out.push(box('Verificação por USB',row(disks,button('Verificar dispositivo',() => run('usb',disks.value)))));
    }
    const state = results.scan;
    const rows = state?.items || results.summary?.history || [];
    out.push(box('Histórico de verificações',row(act('Atualizar histórico','history',null,'scan'),act('Abrir Segurança do Windows','links','defender')),
      ...(state?.state ? [paragraph('Última solicitação · ' + state.state)] : []),textList(rows.slice(0,40),item=>`${date(item.date)} · ${item.status}${item.parameters ? ' · ' + item.parameters : ''}`),diagnostics(state?.errors)));
    const threats = results.summary?.threats;
    out.push(details('Detecções e quarentena do Defender', paragraph('Abra o Histórico de proteção do Windows para gerenciar os itens do Defender.'),
      textList(threats,item=>`${date(item.date)} · ${item.name || 'Detecção ' + item.threatId} · ${item.active ? 'Ativa' : 'Veja o estado no Defender'} · ${(item.resources || []).join(', ')}`)));
    return out;
  }

  function filterList(items, stringify, warned, renderList) {
    const find = field('Filtrar resultados'), toggle = append('input'), label = append('label', null, 'sec-check');
    const output = append('div',null,'sec-results');
    find.value = filter;
    toggle.type = 'checkbox'; toggle.checked = risky;
    label.append(toggle,document.createTextNode('Só itens com alertas'));
    const rerender = () => {
      const currentFilter = filter.trim().toLocaleLowerCase('pt-BR');
      const selected = items.filter(item => (!risky || warned(item)) && (!currentFilter || stringify(item).toLocaleLowerCase('pt-BR').includes(currentFilter)));
      output.replaceChildren(paragraph(`${selected.length} resultado(s). Até 70 exibidos por filtro.`), ...selected.slice(0,70).map(renderList));
    };
    find.oninput = () => { filter = find.value; rerender(); };
    toggle.onchange = () => { risky = toggle.checked; rerender(); };
    rerender();
    return [row(find,label),output];
  }

  function files() {
    const found = results.files;
    const out = [row(act('Analisar Downloads','downloads',null,'files',true),act('Analisar arquivo','files',{folder:false},'files'),
      act('Analisar pasta','files',{folder:true},'files'),act('Verificar Downloads com o Defender','downloadsScan'))];
    if (!found) return [...out,paragraph('A análise estática examina o tipo, a assinatura e os indicadores. O Defender faz a verificação antivírus separadamente.')];
    out.push(paragraph(`${found.visited} itens percorridos · ${found.records.length} arquivos registrados · ${found.suspect} com indicadores · ${found.skipped || 0} caminhos ignorados${found.limited ? ' · limite de análise atingido' : ''}.`),paragraph(found.notes));
    return [...out,...filterList(found.records,file=>`${file.name} ${file.path} ${file.level} ${file.sha256}`, file=>file.signals.length || file.level === 'Ameaça confirmada pelo antivírus',file=> {
      const actions = row(act('Abrir localização','showFile',file.id),act('Verificar no Defender','scanRecord',file.id));
      if (file.canIsolate) actions.append(act('Isolar no cofre','isolate',file.id,'quarantine'));
      const extra = [];
      if (file.archive) extra.push(paragraph(`${file.archive.count} entradas no pacote`),textList(file.archive.entries,item=>item));
      return details(file.name + ' · ' + file.level,paragraph(file.path),paragraph(`${bytes(file.size)} · Criado em ${date(file.created)}${file.hidden ? ' · Oculto' : ''}`),
        paragraph(`Assinatura · ${sign[file.signature] || file.signature || 'Indisponível'} · ${file.vendor || file.signer || 'Fabricante indisponível'}`),paragraph('SHA-256 · ' + (file.sha256 || 'Indisponível')),
        textList(file.signals,item=>item.text), ...(file.notes.length ? [textList(file.notes,item=>item)] : []),...extra,actions);
    })];
  }

  function processes() {
    const out = [act('Consultar processos','processes',null,'processes',true)];
    const data = results.processes;
    if (!data) return out;
    const list = data.items;
    return [...out,diagnostics(data.errors),...filterList(list,item=>`${item.name} ${item.id} ${item.path} ${item.risk}`,item=>item.reasons.length,item=>{
      const actions = row();
      if (item.path) actions.append(act('Abrir localização','showFile',item.key),act('Verificar arquivo no Defender','scanRecord',item.key));
      if (item.endable) actions.append(act('Encerrar processo','stopProcess',item.key));
      return details(`${item.name} · PID ${item.id} · ${item.risk}`,paragraph(item.path || 'Caminho indisponível'),
        paragraph(`Processo pai ${item.parent} · CPU ${item.cpu == null ? 'indisponível' : item.cpu + '%'} · RAM ${bytes(item.ram)} · ${item.connections} conexões/portas`),
        paragraph(`${sign[item.signature] || 'Não consultada'} · ${item.vendor || item.signer || 'Fabricante indisponível'}`),textList(item.reasons,value=>value),actions);
    })];
  }

  function persistence() {
    const out = [act('Auditar inicialização e persistência','persistence',null,'persistence',true)];
    const data = results.persistence;
    if (!data) return out;
    return [...out,diagnostics(data.errors),details('Arquivo hosts',textList(data.hosts,item=>item)),
      details('Certificados raiz do sistema e do usuário',paragraph('Certificados de origem desconhecida podem ser legítimos. Revise a origem antes de tomar uma decisão.'),
        textList(data.roots.slice(0,120),item=>`${item.subject} · ${item.source} · ${date(item.expires)}${item.expired ? ' · Expirado' : ''}`)),
      ...filterList(data.items,item=>`${item.category} ${item.name} ${item.source} ${item.target}`,item=>!!item.alert,item=>details(`${item.category} · ${item.name}`,paragraph(item.source || ''),paragraph(item.target || 'Destino não informado'),
        paragraph(item.alert || 'Nenhum alerta de localização'),...(item.action ? [act('Desativar com backup','disable',item.key)] : [])))];
  }

  function network() {
    const out = [act('Consultar rede','network',null,'network',true)];
    const data = results.network;
    if (!data) return out;
    if (data.errors.some(item => item.component === 'firewallRules')) out.push(act('Consultar regras como administrador','network',{withRules:true},'network'));
    out.push(diagnostics(data.errors),details('DNS, proxy, compartilhamentos e acesso remoto',textList(data.dns,item=>`${item.InterfaceAlias} · ${item.ServerAddresses.join(', ')}`),
      paragraph(`Proxy manual · ${onOff(data.proxy?.manual)} · ${data.proxy?.server || '—'}`),paragraph(data.proxy?.auto ? 'Servidor de configuração automática · ' + data.proxy.auto : ''),paragraph(data.proxy?.winhttp || ''),
      textList(data.shares,item=>`${item.Name}${item.Special ? ' · Administrativo' : ''}`),textList(data.remote,item=>`${item.Name} · Estado ${item.Status}`)),
      details('Regras de entrada em perfil Público ou Todos',paragraph('Estas permissões merecem revisão. Podem ser necessárias para serviços legítimos.'),textList(data.firewallRules,item=>`${item.DisplayName} · Perfil ${item.Profile}`)));
    const connections = [...data.tcp.map(item=>({...item,protocol:'TCP'})),...data.udp.map(item=>({...item,protocol:'UDP'}))];
    return [...out,...filterList(connections,item=>`${item.protocol} ${item.LocalAddress} ${item.LocalPort} ${item.RemoteAddress} ${item.OwningProcess}`,()=>false,item=> {
      const removable = item.RemoteAddress && !['0.0.0.0','::','127.0.0.1','::1'].includes(item.RemoteAddress);
      return details(`${item.protocol} · ${item.LocalAddress}:${item.LocalPort} · PID ${item.OwningProcess}`,paragraph(item.RemoteAddress ? `Remoto · ${item.RemoteAddress}:${item.RemotePort}` : 'Porta UDP local'),
        ...(removable ? [act('Criar bloqueio de saída','block',item.RemoteAddress)] : []));
    })];
  }

  function browsers() {
    const data = results.browsers;
    const out = [row(act('Verificar perfis dos navegadores','browsers',null,'browsers',true),act('Segurança da conta Google','links','google'),act('Segurança da conta Microsoft','links','microsoft')),
      paragraph('Nas páginas oficiais, confira os dispositivos, encerre sessões que você não reconhece e ative a autenticação em dois fatores.')];
    if (!data) return out;
    out.push(details('Mecanismos de pesquisa por perfil',textList(data.notes,item=>`${item.browser} · ${item.profile} · ${item.detail}`)));
    return [...out,...filterList(data.extensions,item=>`${item.browser} ${item.profile} ${item.name}`,item=>item.alerts.length,item=>details(`${item.browser} · ${item.name}`,paragraph(item.profile),
      textList(item.alerts,access=>`Permissão que merece revisão · ${access}`)))];
  }

  function activity() {
    const state = results.activity;
    const out = [row(act('Iniciar monitoramento','watch',null,'activity',true),act('Parar monitoramento','unwatch',null,'activity'),act('Consultar atividade','activity',null,'activity')),
      paragraph(state?.active ? `${state.folders} pastas monitoradas nesta sessão` : 'Monitoramento desligado'),
      paragraph('O alerta conta arquivos alterados e renomeados a cada 10 segundos. Grandes cópias também podem produzir picos. Esses sinais não confirmam ransomware.'),
      paragraph('Acesso controlado a pastas do Defender · ' + setting(results.summary?.audit.controlled))];
    if (state?.series.length) {
      const graph = append('div',null,'sec-chart'); graph.setAttribute('aria-label','Ocorrências por intervalo de dez segundos'); graph.setAttribute('role','img');
      const largest = Math.max(60,...state.series.map(item=>item.files));
      for (const item of state.series) {
        const bar = append('span');
        bar.style.height = Math.max(3,item.files/largest*100) + '%';
        bar.dataset.alert = String(item.warning);
        bar.title = `${date(item.at)} · ${item.files} alterações · ${item.renames} renomeações`;
        graph.append(bar);
      }
      out.push(graph,textList(state.series.filter(item=>item.warning).reverse(),item=>`${date(item.at)} · ${item.files} alterações, ${item.renames} renomeações, ${item.unusual} extensões incomuns`));
    }
    return out;
  }

  function quarantine() {
    const data = results.quarantine;
    const out = [row(act('Atualizar cofre','quarantine',null,'quarantine',true),act('Quarentena do Defender','links','defender')),
      paragraph('O cofre guarda arquivos selecionados de Downloads de forma criptografada. Itens isolados automaticamente pelo Defender são gerenciados na Segurança do Windows.')];
    if (!data) return out;
    if (data.unreadable.length) out.push(paragraph(`${data.unreadable.length} registros do cofre não puderam ser abertos.`));
    for (const item of data.records) {
      const actions = row();
      if (item.type === 'file') actions.append(act('Restaurar arquivo','restore',item.id,'quarantine'),act('Excluir definitivamente','delete',item.id,'quarantine'));
      else if (item.type !== 'hardening') actions.append(act('Restaurar configuração','undo',item.id,'quarantine'));
      out.push(details(`${item.source} · ${date(item.date)}`,paragraph(item.reason),...(item.hash ? [paragraph('SHA-256 · '+item.hash)] : []),actions));
    }
    return out;
  }

  function reputation() {
    const key = field('Chave pessoal do VirusTotal','password');
    key.autocomplete = 'off';
    const type = select([['files','SHA-256'],['domains','Domínio'],['urls','URL sem parâmetros']],'Tipo de consulta');
    const value = field('Identificador para consulta');
    const out = [box('VirusTotal',paragraph('Opcional. Use sua chave conforme os termos do VirusTotal. A Central só consulta relatórios existentes após confirmação. Nenhum arquivo é enviado.'),
      row(key,button('Salvar chave no Windows',() => { const input = key.value; key.value = ''; run('saveKey',input); })),
      row(type,value,button('Consultar reputação',() => run('reputation',{type:type.value,value:value.value},'reputation'),true)))];
    const data = results.reputation;
    if (data?.exists) out.push(box('Relatório do VirusTotal',paragraph('Data · ' + date(data.date)),textList(Object.entries(data.stats),item=>item.join(' · ')),textList(data.engines,item=>`${item.engine} · ${item.category}${item.detail ? ' · ' + item.detail : ''}`)));
    return out;
  }

  function renderPanel() {
    const renderers = { summary, scan:scans, files, processes, persistence, network, activity, browsers, quarantine, reputation };
    body.replaceChildren(...renderers[current]());
  }

  shiin.onSecurityEvent(event => {
    if (event.type === 'activity') { results.activity = event.data; if (current === 'activity') renderPanel(); return; }
    if (event.type === 'idle') { defenderRunning = false; meter.hidden = true; cancel.hidden = true; return; }
    if (event.defender) { defenderRunning = true; scheduleHistory(); }
    status.textContent = event.title;
    meter.hidden = false;
    if (event.total) { meter.max = event.total; meter.value = event.done; }
    else meter.removeAttribute('value');
    cancel.hidden = !event.cancel;
  });
  document.addEventListener('shiin-security-open', () => { if (!results.summary) run('overview', null, 'summary'); });
  render();
})();
