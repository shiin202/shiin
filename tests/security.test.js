const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { deflateRawSync } = require('node:zlib');
const { inspectTree, sha256, classification, inside, archivePath } = require('../src/security/files');
const { openVault } = require('../src/security/vault');
const { describeOverview, ipBlockable, setupSecurity } = require('../src/security');
const { section } = require('../src/security/platform');

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shiin-sec-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

function zipEntry(name, input) {
  const filename = Buffer.from(name), plain = Buffer.from(input), data = deflateRawSync(plain);
  const local = Buffer.alloc(30), index = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20,4); local.writeUInt16LE(2048,6); local.writeUInt16LE(8,8);
  local.writeUInt32LE(data.length,18); local.writeUInt32LE(plain.length,22); local.writeUInt16LE(filename.length,26);
  index.writeUInt32LE(0x02014b50); index.writeUInt16LE(20,6); index.writeUInt16LE(2048,8); index.writeUInt16LE(8,10);
  index.writeUInt32LE(data.length,20); index.writeUInt32LE(plain.length,24); index.writeUInt16LE(filename.length,28);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1,8); end.writeUInt16LE(1,10);
  end.writeUInt32LE(index.length + filename.length,12); end.writeUInt32LE(local.length + filename.length + data.length,16);
  return Buffer.concat([local,filename,data,index,filename,end]);
}

test('analisa arquivo Unicode, executável disfarçado e ZIP limitado sem extração', async t => {
  const root = await temporary(t);
  const names = ['arquivo-日本語.ps1','boleto.pdf.exe','foto.png','pacote-Русский.zip'];
  await fs.writeFile(path.join(root,names[0]), 'Write-Output "Olá"');
  await fs.writeFile(path.join(root,names[1]), 'MZ fixture inofensivo');
  await fs.writeFile(path.join(root,names[2]), 'MZ arquivo fictício');
  await fs.writeFile(path.join(root,names[3]), zipEntry('../日本語/arquivo.ps1', '# requires test -Verb RunAs'));
  const data = await inspectTree(root);
  const byName = Object.fromEntries(data.records.map(file => [file.name, file]));
  assert.deepEqual(Object.keys(byName).sort(), names.sort());
  assert.equal(byName[names.find(n=>n.endsWith('日本語.ps1'))].signals.length,0);
  assert.ok(byName['boleto.pdf.exe'].signals.some(item=>item.score >= 3));
  assert.match(byName['foto.png'].signals[0].text,/cabeçalho/);
  assert.equal(byName['pacote-Русский.zip'].archive.count,1);
  assert.ok(byName['pacote-Русский.zip'].signals.some(item=>item.text.includes('extração inseguro')));
  assert.equal((await fs.readdir(root)).length,4);
  assert.match(byName['foto.png'].sha256,/^[a-f0-9]{64}$/);
  assert.equal(classification(0),'Nenhum indicador suspeito encontrado');
  assert.equal(archivePath('subpasta/arquivo.txt'),false);
  assert.equal(inside(root,root+'-outro'),false);
  const cancel = new AbortController(); cancel.abort();
  await assert.rejects(inspectTree(root,{signal:cancel.signal}), { name:'AbortError' });
});

test('cofre cifra conteúdo, protege restauração contra sobrescrita e valida origem', async t => {
  const root = await temporary(t), downloads = path.join(root,'Downloads'), store = path.join(root,'Cofre');
  await fs.mkdir(downloads);
  const file = path.join(downloads,'dados-中文.txt'), content = 'conteúdo de teste que não é executável';
  await fs.writeFile(file,content);
  const safeStorageFake = { isEncryptionAvailable:()=>true, encryptString:value=>Buffer.from(value), decryptString:buffer=>buffer.toString() };
  const vault = openVault(store,downloads,safeStorageFake);
  const id = await vault.isolate({path:file,sha256:await sha256(file),signals:[]});
  await assert.rejects(fs.stat(file),{code:'ENOENT'});
  assert.equal((await fs.readFile(path.join(store,id+'.isolado'))).includes(Buffer.from(content)),false);
  assert.equal((await vault.list()).records[0].hash.length,64);
  assert.equal((await vault.list()).records[0].key,undefined);
  assert.equal(await vault.restore(id),file);
  assert.equal(await fs.readFile(file,'utf8'),content);
  await assert.rejects(vault.restore(id),{code:'EEXIST'});
  await vault.removeFile(id);
  assert.equal((await vault.list()).records.length,0);
  assert.equal(await fs.readFile(file,'utf8'),content);
  const outside = path.join(root,'fora.txt');
  await fs.writeFile(outside,content);
  await assert.rejects(vault.isolate({path:outside,sha256:await sha256(outside)}),/Downloads/);
});

test('painel distingue dados indisponíveis e o produto de terceiros', () => {
  assert.equal(describeOverview({},'C:\\Downloads').score,null);
  const normalize = value => ({ok:true,value});
  const state = describeOverview({ defender:normalize({running:true,enabled:true,mode:'Passive'}), antivirus:normalize({displayName:'Antivírus de terceiros'}),
    threats:normalize({name:'amostra de teste',active:true}), hardening:normalize({uac:false}), firewall:normalize([{Enabled:1},{Enabled:1},{Enabled:0}]) }, 'C:\\Downloads');
  assert.equal(state.primary,false);
  assert.equal(state.activeThreats,1);
  assert.equal(state.other.length,1);
  assert.equal(state.fixes[0].id,'firewall');
  assert.match(state.systemAlerts[0],/Controle de Conta/);
  assert.equal(section({dns:normalize({key:1})},'dns',[]).length,1);
  assert.equal(ipBlockable('127.0.0.1'),false);
  assert.equal(ipBlockable('::1'),false);
  assert.equal(ipBlockable('192.0.2.1/24'),false);
  assert.equal(ipBlockable('192.0.2.1'),true);
});

test('IPC rejeita ações externas e trata erro de conexão do VirusTotal sem upload', async t => {
  const root = await temporary(t);
  const calls = new Map();
  let fetchCount = 0;
  t.mock.method(globalThis,'fetch',async (url,options) => {
    fetchCount++;
    assert.match(url,/^https:\/\/www\.virustotal\.com\/api\/v3\/files\/[a-f0-9]{64}$/);
    assert.equal(options.body,undefined);
    throw Error('Sem conexão de teste');
  });
  setupSecurity({ app:{getPath:()=>root,on:()=>{}}, ipcMain:{handle:(name,handler)=>calls.set(name,handler)}, shell:{}, getWindow:()=>null,
    dialog:{showMessageBox:async()=>({response:1})}, isAppFrame:frame=>frame==='app', dataDir:root,
    safeStorage:{isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from(value),decryptString:buffer=>buffer.toString()} });
  const run = calls.get('security:run');
  assert.equal((await run({senderFrame:'external'},'saveKey','x'.repeat(64))).ok,false);
  assert.equal((await run({senderFrame:'app'},'saveKey','x'.repeat(64))).ok,true);
  assert.match((await run({senderFrame:'app'},'reputation',{type:'files',value:'a'.repeat(64)})).error,/Sem conexão/);
  assert.equal(fetchCount,1);
});
