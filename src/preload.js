const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shiin', {
  win: a => ipcRenderer.send('win', a),
  tweaks: () => ipcRenderer.invoke('tweaks:list'),
  run: (id, mode) => ipcRenderer.invoke('tweaks:run', id, mode),
  openRestore: () => ipcRenderer.invoke('restore:open'),
  onLog: cb => ipcRenderer.on('log', (_, d) => cb(d)),
  stats: () => ipcRenderer.invoke('sys:stats'),
  notifySocial: kind => ipcRenderer.send('social:notify', kind),
  disks: () => ipcRenderer.invoke('sys:disks'),
  gpuList: () => ipcRenderer.invoke('gpu:list'),
  gpuOpen: target => ipcRenderer.invoke('gpu:open', target),
  // remoto
  screenSource: () => ipcRenderer.invoke('remote:source'),
  input: line => ipcRenderer.send('remote:input', line),
  stopInput: () => ipcRenderer.send('remote:stopInput'),
  overlay: info => ipcRenderer.send('remote:overlay', info),
  endFromOverlay: () => ipcRenderer.send('remote:endFromOverlay'),
  onForceEnd: cb => ipcRenderer.on('remote:forceEnd', cb),
  // arquivos
  fileOpen: (id, name) => ipcRenderer.invoke('file:open', id, name),
  fileChunk: (id, buf) => ipcRenderer.send('file:chunk', id, buf),
  fileClose: id => ipcRenderer.invoke('file:close', id),
  showFolder: () => ipcRenderer.invoke('file:showFolder'),
  pickFiles: () => ipcRenderer.invoke('file:pick'),
  readFile: (p, s, l) => ipcRenderer.invoke('file:read', p, s, l),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  updateState: () => ipcRenderer.invoke('update:state'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdate: cb => ipcRenderer.on('update:state', (_, s) => cb(s)),
  unattGet: () => ipcRenderer.invoke('unatt:get'),
  unattSet: (on, pass) => ipcRenderer.invoke('unatt:set', on, pass),
  unattCheck: pass => ipcRenderer.invoke('unatt:check', pass),
  autostartSet: on => ipcRenderer.invoke('autostart:set', on),
  showApp: () => ipcRenderer.send('app:show'),
  remoteRequest: name => ipcRenderer.send('remote:request', name),
  copy: t => ipcRenderer.invoke('clip:write', t)
});
