const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

for (const directory of ['src', 'android/app/src/main/assets/www']) {
  test('abre e fecha navegação social em ' + directory, async t => {
    const read = name => fs.readFileSync(path.join(__dirname, '..', directory, name), 'utf8');
    const { window } = new JSDOM(read('index.html'), { url: 'https://appassets.androidplatform.net', runScripts: 'outside-only' });
    t.after(() => window.close());
    const account = { uid: 'ana', role: 'member', nick: 'Ana' };
    window.ShiinAuth = { ready: true, user: account, onReady: [], onLock: [] };
    window.toast = () => {};
    const query = { where: () => query, orderBy: () => query, limit: () => query, onSnapshot: callback => { callback({ docs: [] }); return () => {}; } };
    window.firebase = { firestore: () => ({ collection: () => query, doc: () => ({
      get: async () => ({ data: () => ({ nick: 'Amiga', avatar: '🎬' }) }),
      onSnapshot: callback => { callback({ data: () => undefined }); return () => {}; }
    }) }) };
    for (const script of ['social-config.js', 'social-data.js', 'social.js', 'cinema.js', 'social-media.js']) window.eval(read(script));
    window.SHIIN_CINEMA_ENDPOINT = '';
    window.document.querySelector('[data-shiin-social="chat"]').click();
    assert.equal(window.ShiinSocial.isCurrent('chat'), true);
    assert.equal(window.document.querySelector('[data-panel="staff"]'), null);
    window.document.querySelector('[data-shiin-mic]').click();
    assert.equal(window.ShiinSocial.isCurrent('calls'), true);
    window.document.querySelector('[data-panel="rooms"]').click();
    assert.equal(window.ShiinSocial.isCurrent('rooms'), true);
    assert.match(window.document.querySelector('.sx-content').textContent, /Criar reunião/);
    window.document.querySelector('[data-shiin-social="cinema"]').click();
    assert.equal(window.ShiinSocial.isCurrent('cinema'), true);
    const stage = window.document.querySelector('.cinema-stage');
    assert.equal(stage.querySelectorAll('.cinema-chair').length, 6);
    const select = name => [...stage.querySelectorAll('button')].find(b => b.textContent === name);
    select('Preencher tela').click();
    assert.equal(stage.dataset.view, 'screen');
    select('Visão da sala').click();
    assert.equal(stage.dataset.view, 'room');
    assert.match(window.document.querySelector('.sx-content').textContent, /canal do Discord ainda precisa/);
    const demo = window.document.body.appendChild(window.document.createElement('div'));
    const demoVideo = window.document.createElement('div');
    const cinemaRoom = { id: 'sala1', feature: { title: 'Sessão de teste' }, me: account.uid, data: { members: [account.uid, 'bea'], seats: { [account.uid]: 1, bea: 2 } } };
    window.matchMedia = () => ({ matches: false });
    let arrivals = 0;
    window.Element.prototype.animate = () => { arrivals++; };
    const choices = [];
    window.ShiinCinema.showStage(demo, demoVideo, cinemaRoom, new Set([account.uid]), index => choices.push(index));
    assert.equal(demo.querySelector('.cinema-marquee h3').textContent, 'Sessão de teste');
    await demo.querySelector('[aria-label="Escolher poltrona 3"]').onclick();
    assert.deepEqual(choices, [3]);
    window.ShiinCinema.showStage(demo, demoVideo, cinemaRoom, new Set([account.uid, 'bea']));
    window.ShiinCinema.showStage(demo, demoVideo, cinemaRoom, new Set([account.uid, 'bea']));
    assert.equal(demo.querySelectorAll('.occupied').length, 2);
    assert.equal(arrivals, 2);
    window.ShiinCinema.showStage(demo, demoVideo, cinemaRoom, new Set([account.uid]));
    assert.equal(demo.querySelectorAll('.occupied').length, 1);
    const lobby = window.document.body.appendChild(window.document.createElement('div'));
    const visits = [], opened = [];
    const user = { uid: account.uid, getIdToken: async () => 'test-auth' };
    window.firebase.auth = () => ({ currentUser: user });
    window.SHIIN_CINEMA_ENDPOINT = 'https://test-cinema.invalid';
    let browserOpened = false;
    window.open = () => { browserOpened = true; };
    window.Android = { openCinemaDiscord: slot => opened.push(slot) };
    window.fetch = async url => ({ ok: true, json: async () => url.endsWith('/start-link')
      ? { flow: 'a'.repeat(64), proof: 'b'.repeat(64), code: 'c'.repeat(16) }
      : { status: 'ok', room: 'sala2' } });
    window.ShiinCinema.lobby(lobby, (kind, slot) => visits.push([kind, slot]));
    const connection = lobby.firstElementChild;
    assert.equal(connection.className, 'cinema-connection');
    assert.match(connection.querySelector('[role="status"]').textContent, /Vincule seu Discord/);
    assert.equal(lobby.querySelector('.cinema-preview').open, false);
    const action = text => [...lobby.querySelectorAll('button')].find(b => b.textContent === text);
    await action('Entrar com Discord').onclick();
    assert.match(connection.querySelector('[role="status"]').textContent, /#cinema-conversas/);
    await action('Abrir Sala 2 no Discord').onclick();
    assert.deepEqual(opened, ['link', 'sala2']);
    assert.equal(browserOpened, false);
    await action('Verificar minha chamada').onclick();
    assert.deepEqual(visits, [['cinema', 'sala2']]);
    assert.match(connection.querySelector('[role="status"]').textContent, /Abrindo Sala 2/);
    account.role = 'admin';
    window.shiin = { cinemaPlan: async (uid, slot, action) => {
      assert.equal(uid, account.uid);
      assert.match(slot, /^sala[12]$/);
      return action === 'file' ? { kind: 'file', name: 'filme.mp4' } : { kind: 'screen' };
    } };
    window.ShiinCinema.reset();
    window.ShiinSocial.show('cinema');
    const preparation = window.document.querySelector('.cinema-programme');
    const choose = [...preparation.querySelectorAll('button')].find(b => b.textContent === 'Escolher arquivo do filme');
    await choose.onclick();
    assert.match(preparation.textContent, /Vídeo selecionado · filme.mp4/);
    window.ShiinSocial.hide();
    assert.equal(window.ShiinSocial.isOpen(), false);
    window.ShiinAuth.onLock.forEach(lock => lock());
  });
}
