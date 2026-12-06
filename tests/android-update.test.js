const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

test('a atualização do Android usa o APK da versão anunciada e aceita o manifesto antigo', () => {
  const source = fs.readFileSync(path.join(__dirname, '../android/app/src/main/assets/www/app.js'), 'utf8');
  const code = source.slice(source.indexOf('function apkUpdateLink('), source.indexOf('window.onUpd ='));
  const inputs = new Map(), opened = [];
  const context = vm.createContext({ $: name => { if (!inputs.has(name)) inputs.set(name, {}); return inputs.get(name); },
    A: { installUpdate: url => opened.push(url) } });
  vm.runInContext(code, context);
  const base = 'https://raw.githubusercontent.com/shiin202/shiin/android/';
  context.showUpdate({ version: '1.4.3', apk: base + 'Shiin-1.4.3.apk' });
  assert.match(inputs.get('#updTxt').textContent, /Shiin-1\.4\.3\.apk/);
  inputs.get('#updGo').onclick();
  assert.deepEqual(opened, [base + 'Shiin-1.4.3.apk']);
  assert.equal(context.apkUpdateLink({ version: '1.4.4', apk: base + 'Shiin-1.4.3.apk' }), null);
  assert.equal(context.apkUpdateLink({ version: '1.4.3', apk: 'https://example.com/Shiin-1.4.3.apk' }), null);
  context.showUpdate({ version: '1.4.4', apk: 'https://github.com/shiin202/shiin/raw/android/Shiin.apk' });
  inputs.get('#updGo').onclick();
  assert.equal(opened.at(-1), base + 'Shiin.apk');
});
