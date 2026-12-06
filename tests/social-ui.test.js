const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

for (const directory of ['src', 'android/app/src/main/assets/www']) {
  test('abre e fecha navegação social em ' + directory, t => {
    const read = name => fs.readFileSync(path.join(__dirname, '..', directory, name), 'utf8');
    const { window } = new JSDOM(read('index.html'), { url: 'https://appassets.androidplatform.net', runScripts: 'outside-only' });
    t.after(() => window.close());
    const account = { uid: 'ana', role: 'member', nick: 'Ana' };
    window.ShiinAuth = { ready: true, user: account, onReady: [], onLock: [] };
    window.toast = () => {};
    const query = { where: () => query, orderBy: () => query, limit: () => query, onSnapshot: callback => { callback({ docs: [] }); return () => {}; } };
    window.firebase = { firestore: () => ({ collection: () => query, doc: () => ({ onSnapshot: callback => { callback({ data: () => undefined }); return () => {}; } }) }) };
    for (const script of ['social-config.js', 'social-data.js', 'social.js', 'social-media.js']) window.eval(read(script));
    window.document.querySelector('[data-shiin-social="chat"]').click();
    assert.equal(window.ShiinSocial.isCurrent('chat'), true);
    assert.equal(window.document.querySelector('[data-panel="staff"]'), null);
    window.document.querySelector('[data-shiin-mic]').click();
    assert.equal(window.ShiinSocial.isCurrent('calls'), true);
    window.document.querySelector('[data-panel="rooms"]').click();
    assert.equal(window.ShiinSocial.isCurrent('rooms'), true);
    assert.match(window.document.querySelector('.sx-content').textContent, /Criar cinema/);
    window.ShiinSocial.hide();
    assert.equal(window.ShiinSocial.isOpen(), false);
    window.ShiinAuth.onLock.forEach(lock => lock());
  });
}
