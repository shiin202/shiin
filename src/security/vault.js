const fs = require('node:fs/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const path = require('node:path');
const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { localItem, inside, sha256 } = require('./files');

const identifier = /^[a-f0-9]{32}$/;

function openVault(directory, downloads, storage) {
  async function init() {
    if (!storage.isEncryptionAvailable()) throw Error('O armazenamento criptografado do Windows está indisponível.');
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const metadata = await localItem(directory);
    if (!metadata.stat.isDirectory()) throw Error('Diretório do cofre inválido.');
  }

  function names(id) {
    if (!identifier.test(id || '')) throw Error('Item do cofre inválido.');
    return { meta: path.join(directory, id + '.dpapi'), data: path.join(directory, id + '.isolado') };
  }

  async function read(id) {
    await init();
    const target = names(id).meta;
    const { stat } = await localItem(target);
    if (!stat.isFile() || stat.size > 128 * 1024) throw Error('Registro do cofre inválido.');
    return JSON.parse(storage.decryptString(await fs.readFile(target)));
  }

  async function save(id, data) {
    await init();
    const filename = names(id).meta;
    await fs.writeFile(filename, storage.encryptString(JSON.stringify(data)), { flag: 'wx', mode: 0o600 });
  }

  async function list() {
    await init();
    const all = [], unreadable = [];
    for (const entry of (await fs.readdir(directory)).filter(name => /^[a-f0-9]{32}\.dpapi$/.test(name)).slice(0, 1000)) {
      const id = entry.slice(0, 32);
      try {
        const { key, iv, tag, backup, ...record } = await read(id);
        all.push({ ...record, id });
      } catch { unreadable.push(id); }
    }
    return { records: all.sort((a, b) => b.date.localeCompare(a.date)), unreadable };
  }

  async function isolate(record) {
    await init();
    const { target, stat } = await localItem(record.path);
    if (!stat.isFile() || stat.nlink !== 1 || !inside(downloads, target) || !record.sha256 || stat.size > 256 * 1024 * 1024) throw Error('O cofre aceita arquivos locais de Downloads com SHA-256 conferido e sem outros vínculos.');
    const id = randomBytes(16).toString('hex');
    const key = randomBytes(32), iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const { meta, data } = names(id);
    const originalHash = await sha256(target);
    if (originalHash !== record.sha256) throw Error('O arquivo mudou. Analise-o novamente.');
    try {
      await pipeline(createReadStream(target), cipher, createWriteStream(data, { flags: 'wx', mode: 0o600 }));
      await save(id, { type: 'file', source: target, reason: record.signals?.map(item => item.text).join('; ').slice(0, 1800) || 'Seleção manual',
        hash: record.sha256, date: new Date().toISOString(), key: key.toString('hex'), iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex') });
      // Keep the encrypted copy and its recovery record if moving the original fails.
    } catch (error) {
      try { await fs.unlink(data); } catch {}
      throw error;
    }
    const current = await localItem(target);
    if (stat.ino !== current.stat.ino || stat.mtimeMs !== current.stat.mtimeMs || current.stat.nlink !== 1 || await sha256(target) !== record.sha256) {
      await fs.unlink(meta); await fs.unlink(data);
      throw Error('O arquivo mudou durante o isolamento. O original foi preservado.');
    }
    await fs.unlink(target);
    return id;
  }

  async function restore(id) {
    const entry = await read(id);
    if (entry.type !== 'file' || !inside(downloads, entry.source)) throw Error('Destino original indisponível ou fora de Downloads.');
    const parent = await localItem(path.dirname(entry.source));
    if (!parent.stat.isDirectory()) throw Error('Pasta original indisponível.');
    const { data } = names(id);
    await localItem(data);
    const temporary = path.join(parent.target, '.shiin-' + randomBytes(16).toString('hex') + '.recuperacao');
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(entry.key, 'hex'), Buffer.from(entry.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(entry.tag, 'hex'));
    try {
      await pipeline(createReadStream(data), decipher, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
      if (await sha256(temporary) !== entry.hash) throw Error('A integridade do arquivo restaurado não pôde ser verificada.');
      await localItem(parent.target);
      await fs.copyFile(temporary, entry.source, require('node:fs').constants.COPYFILE_EXCL);
    } finally { await fs.unlink(temporary).catch(() => {}); }
    return entry.source;
  }

  async function removeFile(id) {
    const entry = await read(id);
    if (entry.type !== 'file') throw Error('Somente arquivos isolados podem ser excluídos aqui.');
    const { data, meta } = names(id);
    await fs.unlink(data).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await fs.unlink(meta);
  }

  return { read, save, list, isolate, restore, removeFile };
}

module.exports = { openVault };
