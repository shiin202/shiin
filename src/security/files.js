const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { inflateRawSync } = require('node:zlib');

const script = new Set(['.bat', '.cmd', '.ps1', '.vbs', '.js', '.py']);
const archive = new Set(['.zip', '.apk', '.rar', '.7z']);
const executable = new Set(['.exe', '.dll', '.scr', '.msi', '.lnk', ...script]);
const selected = new Set([...executable, ...archive]);
const document = /\.(?:pdf|txt|docx?|xlsx?|pptx?|png|jpe?g|gif|webp|mp[34]|mkv|zip|rar)(?:\.|$)/iu;
const MAX_HASH = 256 * 1024 * 1024, MAX_ARCHIVE = 256 * 1024 * 1024;
const MAX_TEXT = 192 * 1024, MAX_ITEMS = 2000;
const patterns = [
  ['PowerShell com argumento codificado', /(?:powershell|pwsh)[^\r\n]{0,250}\s-(?:encodedcommand|enc)\b/i, 3],
  ['Texto convertido a partir de dados codificados', /\b(?:FromBase64String|base64\.b64decode|atob)\s*\(/i, 1],
  ['Download e execução aparecem no mesmo script', /(?:Invoke-WebRequest|DownloadFile|curl|UrlRetrieve|requests\.get)[\s\S]{0,2000}(?:Start-Process|subprocess\.|os\.system|ShellExecute|Process\.Start)/i, 2],
  ['Configuração relacionada à desativação de proteção', /\b(?:DisableRealtimeMonitoring|DisableBehaviorMonitoring|DisableAntiSpyware)\b/i, 3],
  ['Referência a entradas de inicialização ou tarefas', /(?:CurrentVersion[\\/]{1,2}Run(?:Once)?\b|Register-ScheduledTask|New-Service)/i, 2],
  ['Combinação de chamadas relacionadas à memória de outros processos', /(?:WriteProcessMemory|VirtualAllocEx)[\s\S]{0,1800}(?:CreateRemoteThread|NtCreateThreadEx)/i, 3],
  ['Referência a dados de credenciais ou sessões', /(?:Login Data|Local State|CryptUnprotectData|Network[\\/]Cookies|refresh_token|access_token)/i, 1],
  ['Alteração de configurações de rede ou proxy', /(?:ProxyEnable|ProxyServer|netsh\s+winhttp\s+set)\b/i, 1],
  ['Endereço HTTP sem criptografia ou com host numérico', /http:\/\/|https?:\/\/\d{1,3}(?:\.\d{1,3}){3}\b/i, 1],
  ['Solicitação explícita de elevação', /#requires\s+-runasadministrator|-Verb\s+RunAs\b/i, 1]
];

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

async function localItem(input) {
  if (typeof input !== 'string' || !path.isAbsolute(input) || /[\u0000-\u001f]/.test(input)) throw Error('Selecione um caminho local.');
  if (process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(input) || input.slice(2).includes(':'))) throw Error('Caminho de rede ou fluxo alternativo não permitido.');
  const target = path.resolve(input);
  const root = path.parse(target).root;
  for (let cursor = target; cursor !== root; cursor = path.dirname(cursor)) {
    const stat = await fs.lstat(cursor);
    if (stat.isSymbolicLink()) throw Error('Atalhos e junções não são analisados automaticamente.');
  }
  const real = await fs.realpath(target);
  if (real.toLowerCase() !== target.toLowerCase()) throw Error('O caminho real é diferente da seleção.');
  const stat = await fs.stat(target);
  if (!stat.isFile() && !stat.isDirectory()) throw Error('Tipo de arquivo não suportado.');
  return { target, stat };
}

function reasonsFor(name, head, content) {
  const ext = path.extname(name).toLowerCase();
  const pe = head[0] === 0x4d && head[1] === 0x5a;
  const signals = [];
  const add = (text, score) => signals.push({ text, score });
  if (executable.has(ext) && document.test(name.slice(0, -ext.length))) add('Extensão executável depois de uma extensão de documento', 3);
  if (pe && !['.exe', '.scr', '.dll', '.sys', '.ocx', '.cpl'].includes(ext)) add('O cabeçalho identifica um executável, mesmo com outra extensão', 4);
  if (/[\u202a-\u202e\u2066-\u2069]/u.test(name)) add('O nome contém controles que podem alterar a ordem visual dos caracteres', 2);
  if (executable.has(ext) && /^(?:invoice|fatura|boleto|recibo|contrato|documento|comprovante|foto|password|senha)[ _.-]/iu.test(name)) add('O nome sugere um documento, mas o tipo permite execução', 1);
  if (content) {
    const text = content[0] === 255 && content[1] === 254 ? content.toString('utf16le') : content.toString('utf8');
    for (const [label, expression, weight] of patterns) if (expression.test(text)) add(label, weight);
    if (/[A-Za-z0-9+/]{250,}={0,2}/.test(text) && /(?:eval|decode|encodedcommand|base64)/i.test(text)) add('Bloco longo de dados codificados junto com decodificação ou avaliação', 1);
  }
  return signals;
}

const classification = score => score >= 8 ? 'Alto risco' : score >= 5 ? 'Suspeito' : score >= 3 ? 'Requer atenção' : score ? 'Baixo risco' : 'Nenhum indicador suspeito encontrado';

function archivePath(name) {
  return /^(?:[\\/]|[a-z]:)|(?:^|[\\/])\.\.(?:[\\/]|$)|:/.test(name);
}

async function inspectZip(handle, size, signal) {
  if (size > MAX_ARCHIVE || size < 22) throw Error('Arquivo ZIP fora do limite de análise.');
  const tail = Buffer.alloc(Math.min(size, 65557));
  await handle.read(tail, 0, tail.length, size - tail.length);
  let end = tail.length - 22;
  while (end >= 0 && (tail.readUInt32LE(end) !== 0x06054b50 || end + 22 + tail.readUInt16LE(end + 20) !== tail.length)) end--;
  if (end < 0) throw Error('Índice ZIP ausente ou inválido.');
  const count = tail.readUInt16LE(end + 10), length = tail.readUInt32LE(end + 12), offset = tail.readUInt32LE(end + 16);
  if (count > MAX_ITEMS || length > 4 * 1024 * 1024 || offset + length > size - tail.length + end
      || tail.readUInt16LE(end + 4) || tail.readUInt16LE(end + 6)) throw Error('ZIP segmentado, ZIP64 ou índice acima dos limites.');
  const directory = Buffer.alloc(length);
  await handle.read(directory, 0, length, offset);
  const signals = [], entries = [];
  let cursor = 0, expanded = 0, inflated = 0;
  for (let index = 0; index < count; index++) {
    signal?.throwIfAborted();
    if (cursor + 46 > length || directory.readUInt32LE(cursor) !== 0x02014b50) throw Error('Entrada ZIP inválida.');
    const flags = directory.readUInt16LE(cursor + 8), method = directory.readUInt16LE(cursor + 10);
    const packed = directory.readUInt32LE(cursor + 20), unpacked = directory.readUInt32LE(cursor + 24);
    const nameSize = directory.readUInt16LE(cursor + 28), shift = 46 + nameSize + directory.readUInt16LE(cursor + 30) + directory.readUInt16LE(cursor + 32);
    const start = directory.readUInt32LE(cursor + 42);
    if (cursor + shift > length || !nameSize) throw Error('Nome de entrada ZIP inválido.');
    const name = directory.toString('utf8', cursor + 46, cursor + 46 + nameSize).slice(0, 300);
    cursor += shift;
    expanded += unpacked;
    if (archivePath(name)) signals.push({ text: 'O pacote contém caminho de extração inseguro: ' + name, score: 4 });
    const ext = path.extname(name).toLowerCase();
    if (selected.has(ext) && entries.length < 70) entries.push(name);
    if (!script.has(ext) || flags & 1 || ![0, 8].includes(method) || !packed || packed > MAX_TEXT || unpacked > MAX_TEXT
        || inflated + unpacked > 512 * 1024 || unpacked / packed > 100 || start + 30 > offset) continue;
    inflated += unpacked;
    const local = Buffer.alloc(30);
    await handle.read(local, 0, local.length, start);
    if (local.readUInt32LE(0) !== 0x04034b50) continue;
    const dataStart = start + local.length + local.readUInt16LE(26) + local.readUInt16LE(28);
    if (dataStart + packed > offset) continue;
    const bytes = Buffer.alloc(packed);
    await handle.read(bytes, 0, bytes.length, dataStart);
    try {
      const body = method === 0 ? bytes : inflateRawSync(bytes, { maxOutputLength: Math.max(1, unpacked) });
      if (body.length === unpacked) for (const indicator of reasonsFor(name, body, body)) signals.push({ ...indicator, text: name + ' · ' + indicator.text });
    } catch { /* Elemento ilegível ou acima do limite. */ }
  }
  if (expanded > MAX_ARCHIVE || expanded > size * 100) signals.push({ text: 'O tamanho descompactado declarado excede os limites de segurança.', score: 4 });
  return { entries, count, signals: signals.slice(0, 18), note: 'Índice e amostra limitada de scripts. Pacotes internos e entradas cifradas ficam sem análise de conteúdo.' };
}

async function sha256(filename, signal) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(filename, { signal })) digest.update(chunk);
  return digest.digest('hex');
}

async function inspectFile(file, signal, listArchive, hashBudget = MAX_HASH) {
  const { target, stat } = await localItem(file);
  if (!stat.isFile()) throw Error('Selecione um arquivo.');
  const name = path.basename(target), extension = path.extname(name).toLowerCase();
  const record = { path: target, name, extension, size: stat.size, created: stat.birthtime.toISOString(), sha256: null, signals: [], notes: [], hidden: name.startsWith('.') };
  const handle = await fs.open(target, 'r');
  try {
    const head = Buffer.alloc(Math.min(stat.size, script.has(extension) ? MAX_TEXT : 16));
    await handle.read(head, 0, head.length, 0);
    record.signals = reasonsFor(name, head, script.has(extension) ? head : null);
    if (script.has(extension) && stat.size > head.length) record.notes.push('Somente o início do script foi analisado.');
    if (archive.has(extension)) {
      try {
        if (stat.size > MAX_ARCHIVE) throw Error('Compactado acima do limite de 256 MB.');
        record.archive = ['.zip', '.apk'].includes(extension) ? await inspectZip(handle, stat.size, signal) : await listArchive(target, signal);
        record.signals.push(...record.archive.signals);
        record.notes.push(record.archive.note);
      } catch (error) { signal?.throwIfAborted(); record.notes.push(String(error.message)); }
    }
  } finally { await handle.close(); }
  if (stat.size <= Math.min(MAX_HASH, hashBudget)) record.sha256 = await sha256(target, signal);
  else record.notes.push('Limite de leitura atingido. SHA-256 não calculado.');
  return record;
}

async function inspectTree(root, { signal, listArchive, onProgress } = {}) {
  const { target, stat } = await localItem(root);
  if (stat.isFile()) return { records: [await inspectFile(target, signal, listArchive)], visited: 1, limited: false };
  const records = [], pending = [{ dir: target, depth: 0 }];
  let visited = 0, skipped = 0, bytes = 0, limited = false;
  while (pending.length && visited < 6000 && records.length < 240) {
    signal?.throwIfAborted();
    const { dir, depth } = pending.pop();
    try {
      await localItem(dir);
      for await (const entry of await fs.opendir(dir)) {
        signal?.throwIfAborted();
        if (++visited > 6000 || records.length >= 240) { limited = true; break; }
        const targetFile = path.join(dir, entry.name);
        if (entry.isDirectory() && depth < 12) { pending.push({ dir: targetFile, depth: depth + 1 }); continue; }
        if (!entry.isFile()) { if (entry.isSymbolicLink() || entry.isDirectory()) skipped++; continue; }
        if (!selected.has(path.extname(entry.name).toLowerCase())) {
          if (!document.test(entry.name)) continue;
          try {
            await localItem(targetFile);
            const handle = await fs.open(targetFile, 'r');
            try {
              const prefix = Buffer.alloc(2);
              await handle.read(prefix, 0, 2, 0);
              if (prefix[0] !== 0x4d || prefix[1] !== 0x5a) continue;
            } finally { await handle.close(); }
          } catch { skipped++; continue; }
        }
        try {
          const record = await inspectFile(targetFile, signal, listArchive, Math.max(0, 768 * 1024 * 1024 - bytes));
          if (record.sha256) bytes += record.size;
          records.push(record);
        } catch (error) {
          signal?.throwIfAborted();
          records.push({ path: targetFile, name: entry.name, level: 'Não foi possível analisar', signals: [], notes: [String(error.message)] });
        }
        onProgress?.(visited, records.length);
      }
    } catch (error) { signal?.throwIfAborted(); skipped++; }
  }
  return { records, visited, skipped, limited: limited || !!pending.length };
}

module.exports = { inside, localItem, inspectTree, sha256, classification, archivePath, executable };
