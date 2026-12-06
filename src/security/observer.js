const fs = require('node:fs/promises');
const { watch } = require('node:fs');
const path = require('node:path');
const { localItem, inside } = require('./files');

async function browserAudit(local, roaming, signal) {
  const layouts = [
    ['Chrome', path.join(local, 'Google/Chrome/User Data')],
    ['Edge', path.join(local, 'Microsoft/Edge/User Data')],
    ['Brave', path.join(local, 'BraveSoftware/Brave-Browser/User Data')],
    ['Firefox', path.join(roaming, 'Mozilla/Firefox/Profiles')]
  ];
  const logs = [], missing = [], found = [];
  const sensitive = /^(?:proxy|webRequestBlocking|nativeMessaging|management|debugger|clipboardRead|history|cookies|<all_urls>)$/i;
  const read = async filename => {
    const { stat } = await localItem(filename);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw Error('Arquivo de perfil fora do limite.');
    return fs.readFile(filename, 'utf8');
  };
  function manifest(browser, profile, source, item) {
    const permissions = [...(Array.isArray(item.permissions) ? item.permissions : []), ...(Array.isArray(item.host_permissions) ? item.host_permissions : [])];
    const alerts = [...new Set(permissions.filter(p => typeof p === 'string' && (sensitive.test(p) || /^\*:\/\/\*\//.test(p))))].slice(0, 15);
    found.push({ browser, profile, name: item.name || 'Extensão instalada', source, alerts });
  }
  for (const [browser, directory] of layouts) {
    signal?.throwIfAborted();
    let profiles;
    try { await localItem(directory); profiles = (await fs.readdir(directory, { withFileTypes: true })).filter(entry => entry.isDirectory() && (browser === 'Firefox' || /^(?:Default|Profile \d+)$/.test(entry.name))).slice(0, 10); }
    catch { missing.push(browser); continue; }
    for (const { name } of profiles) {
      const profile = path.join(directory, name);
      if (browser === 'Firefox') {
        try {
          const index = JSON.parse(await read(path.join(profile, 'extensions.json')));
          for (const item of (index.addons || []).filter(entry => entry.type === 'extension').slice(0, 70)) {
            manifest(browser, name, 'Perfil local', { name: item.defaultLocale?.name || item.id, permissions: [...(item.userPermissions?.permissions || []), ...(item.userPermissions?.origins || [])] });
          }
        } catch { logs.push({ browser, profile: name, detail: 'Inventário de extensões indisponível.' }); }
        continue;
      }
      try {
        const prefs = JSON.parse(await read(path.join(profile, 'Preferences')));
        const search = prefs.default_search_provider_data?.template_url_data?.short_name || prefs.default_search_provider?.name;
        logs.push({ browser, profile: name, detail: search ? 'Mecanismo de pesquisa no perfil: ' + String(search).slice(0, 100) : 'Mecanismo de pesquisa padrão não declarado no perfil.' });
      } catch { logs.push({ browser, profile: name, detail: 'Configuração de pesquisa indisponível.' }); }
      try {
        const extensions = path.join(profile, 'Extensions');
        await localItem(extensions);
        for (const entry of (await fs.readdir(extensions, { withFileTypes: true })).filter(x => x.isDirectory()).slice(0, 70)) {
          signal?.throwIfAborted();
          const folder = path.join(extensions, entry.name);
          await localItem(folder);
          const versions = (await fs.readdir(folder, { withFileTypes: true })).filter(x => x.isDirectory()).map(x => x.name).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
          if (!versions[0]) continue;
          try {
            const value = JSON.parse(await read(path.join(folder, versions[0], 'manifest.json')));
            manifest(browser, name, entry.name, value);
          } catch { /* Some extensions are registered without a manifest copy. */ }
        }
      } catch { signal?.throwIfAborted(); }
    }
  }
  return { extensions: found, notes: logs, unavailable: missing };
}

function activityMonitor(notify) {
  let handles = [], changed = new Map(), active = false, timer, series = [];
  function stop() {
    active = false;
    for (const handle of handles) handle.close();
    handles = []; changed.clear(); clearInterval(timer);
  }
  async function start(roots) {
    stop();
    series = [];
    for (const root of [...new Set(roots)]) {
      try {
        const { stat } = await localItem(root);
        if (!stat.isDirectory()) continue;
        const handle = watch(root, { recursive: true, persistent: false }, (event, filename) => {
          if (!filename || changed.size >= 350) return;
          const target = path.resolve(root, String(filename));
          if (!inside(root, target)) return;
          const former = changed.get(target);
          changed.set(target, { rename: former?.rename || event === 'rename', extension: path.extname(target).toLowerCase() });
        });
        handle.on('error', () => { handle.close(); handles = handles.filter(item => item !== handle); notify(snapshot()); });
        handles.push(handle);
      } catch { /* A redirected or missing location is left unmonitored. */ }
    }
    if (!handles.length) throw Error('Não foi possível monitorar Documentos ou Área de Trabalho.');
    active = true;
    timer = setInterval(() => {
      const entries = [...changed.values()];
      changed.clear();
      const renames = entries.filter(item => item.rename).length;
      const unusual = entries.filter(item => item.rename && /\.(?:locked|encrypted|crypt|enc|crypted)$/i.test(item.extension)).length;
      series = [...series.slice(-29), { at: new Date().toISOString(), files: entries.length, renames, unusual, warning: entries.length >= 60 || renames >= 30 || unusual >= 12 }];
      notify(snapshot());
    }, 10000);
    return snapshot();
  }
  function snapshot() { return { active: active && !!handles.length, folders: handles.length, series }; }
  return { start, stop, snapshot };
}

module.exports = { browserAudit, activityMonitor };
