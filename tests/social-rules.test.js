const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { createRequire } = require('node:module');
const { assertFails, assertSucceeds, initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const {
  arrayUnion, collection, deleteDoc, doc, getDoc, getDocs, limit, query, runTransaction,
  serverTimestamp, setDoc, Timestamp, updateDoc, where, writeBatch
} = createRequire(require.resolve('@firebase/rules-unit-testing'))('firebase/firestore');

test('controle de acesso das funções sociais', async t => {
  const env = await initializeTestEnvironment({
    projectId: 'demo-shiin',
    firestore: { host: '127.0.0.1', port: 8480, rules: readFileSync(resolve(__dirname, '../firestore.rules'), 'utf8') }
  });
  t.after(() => env.cleanup());
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    const users = ['ana', 'bia', 'caio', 'dani', 'eva', 'fabi', 'gabi', 'dono', 'bloqueado'];
    await Promise.all(users.map(uid => setDoc(doc(db, 'users', uid), { blocked: uid === 'bloqueado', role: uid === 'dono' ? 'admin' : 'member' })));
    await Promise.all(['users/ana/friends/bia', 'users/bia/friends/ana'].map(path => setDoc(doc(db, path), { nick: 'Amiga' })));
  });
  const db = uid => env.authenticatedContext(uid).firestore();
  const [ana, bia, caio, dono, bloqueado] = ['ana', 'bia', 'caio', 'dono', 'bloqueado'].map(db);
  const guest = env.unauthenticatedContext().firestore();
  const message = (from, text = 'Olá', file = null) => ({ from, text, file, at: serverTimestamp(), reply: '', reactions: {} });
  const send = (who, from, mid, file = null) => runTransaction(who, async transaction => {
    const parent = doc(who, 'chats/ana_bia');
    const old = (await transaction.get(parent)).data() || {};
    transaction.set(doc(who, 'chats/ana_bia/msgs', mid), message(from, 'Olá', file));
    transaction.set(parent, { a: 'ana', b: 'bia', sentA: (old.sentA || 0) + Number(from === 'ana'), sentB: (old.sentB || 0) + Number(from === 'bia'), at: serverTimestamp(), from, last: mid, preview: 'Olá' });
  });

  await t.test('mensagens e recibos ficam entre os amigos', async () => {
    await assertSucceeds(send(ana, 'ana', 'primeira'));
    await assertSucceeds(send(bia, 'bia', 'resposta'));
    await assertSucceeds(getDoc(doc(bia, 'chats/ana_bia/msgs/primeira')));
    await assertSucceeds(getDocs(query(collection(ana, 'chats'), where('a', '==', 'ana'), limit(50))));
    await assertFails(getDocs(query(collection(ana, 'chats'), limit(50))));
    for (const reader of [guest, dono, caio, bloqueado]) await assertFails(getDoc(doc(reader, 'chats/ana_bia/msgs/primeira')));
    await assertFails(send(ana, 'ana', 'anexo-grande', { name: 'grande', data: 'Y'.repeat(174765) }));
    await assertFails(setDoc(doc(ana, 'chats/ana_bia/msgs/solta'), message('ana')));
    await assertSucceeds(setDoc(doc(bia, 'chats/ana_bia/state/bia'), { seen: serverTimestamp() }));
    await assertFails(setDoc(doc(ana, 'chats/ana_bia/state/bia'), { seen: serverTimestamp() }));
  });

  await t.test('chamados e avisos respeitam os papéis', async () => {
    await assertSucceeds(setDoc(doc(ana, 'support/ana'), { from: 'ana', owner: 'ana', status: 'open', preview: '', at: serverTimestamp() }));
    await assertFails(getDoc(doc(bia, 'support/ana')));
    await assertSucceeds(getDoc(doc(dono, 'support/ana')));
    const batch = writeBatch(dono);
    batch.update(doc(dono, 'support/ana'), { at: serverTimestamp(), from: 'dono', preview: 'Olá' });
    batch.set(doc(dono, 'support/ana/msgs/resposta'), message('dono'));
    await assertSucceeds(batch.commit());
    await assertSucceeds(getDoc(doc(ana, 'support/ana/msgs/resposta')));
    await assertFails(setDoc(doc(ana, 'community/novidades/msgs/aviso'), message('ana')));
    await assertSucceeds(setDoc(doc(dono, 'community/novidades/msgs/aviso'), message('dono')));
    await assertSucceeds(getDocs(query(collection(bia, 'community/novidades/msgs'), limit(50))));
    await assertFails(getDocs(query(collection(bia, 'community/novidades/msgs'), limit(51))));
    await assertFails(getDoc(doc(bloqueado, 'community/novidades/msgs/aviso')));
    await assertSucceeds(deleteDoc(doc(dono, 'community/novidades/msgs/aviso')));
  });

  await t.test('somente o destinatário pode aceitar a chamada', async () => {
    const body = { from: 'ana', to: 'bia', kind: 'voice', state: 'ringing', caller: 'peer-de-origem-1234', receiver: '', at: serverTimestamp() };
    await assertFails(setDoc(doc(ana, 'calls/sem-amizade'), { ...body, to: 'caio' }));
    await assertSucceeds(setDoc(doc(ana, 'calls/com-amizade'), body));
    await assertSucceeds(getDocs(query(collection(bia, 'calls'), where('to', '==', 'bia'), limit(30))));
    await assertFails(getDoc(doc(caio, 'calls/com-amizade')));
    const accept = { state: 'accepted', receiver: 'peer-de-destino-7890' };
    await assertFails(updateDoc(doc(ana, 'calls/com-amizade'), accept));
    await assertSucceeds(updateDoc(doc(bia, 'calls/com-amizade'), accept));
  });

  await t.test('sala exige código para entrar, limita a seis e reserva controles ao anfitrião', async () => {
    const id = '9d606ef35c864a60a356a2f9eaffb3a0', path = 'rooms/' + id;
    await assertSucceeds(setDoc(doc(ana, path), { owner: 'ana', kind: 'meeting', members: ['ana'], at: serverTimestamp(), closed: false, muted: false, paused: false }));
    await assertFails(getDoc(doc(bia, path)));
    await assertFails(updateDoc(doc(bia, path), { members: arrayUnion('caio') }));
    for (const uid of ['bia', 'caio', 'dani', 'eva', 'fabi']) {
      await assertSucceeds(updateDoc(doc(db(uid), path), { members: arrayUnion(uid) }));
      await assertSucceeds(setDoc(doc(db(uid), path + '/members/' + uid), { peer: 'peer-de-destino-7890', hand: false, seen: serverTimestamp() }));
    }
    await assertFails(updateDoc(doc(db('gabi'), path), { members: arrayUnion('gabi') }));
    await assertFails(updateDoc(doc(bia, path), { paused: true }));
    await assertSucceeds(updateDoc(doc(ana, path), { paused: true }));
    await assertFails(getDocs(query(collection(db('gabi'), path + '/members'), limit(6))));
  });

  await t.test('Cinema exige confirmação recente de um verificador autorizado', async () => {
    const path = 'rooms/sala1', other = 'rooms/sala2', show = '52915b46533e4dfba662518769e84561';
    const issuer = db('servico-discord');
    const hostRoom = doc(ana, path), viewerRoom = doc(bia, path);
    const data = { owner: '', kind: 'cinema', slot: 'sala1', show, members: ['ana'], seats: {}, at: serverTimestamp(), closed: false, muted: false, paused: false };
    const issue = (uid, room = 'sala1') => setDoc(doc(issuer, 'cinemaPresence/' + uid), { checkedAt: serverTimestamp(), room });
    await assertFails(setDoc(hostRoom, data));
    await assertFails(setDoc(doc(ana, 'cinemaConfig/issuer'), { uid: 'servico-discord' }));
    await assertSucceeds(setDoc(doc(dono, 'cinemaConfig/issuer'), { uid: 'servico-discord' }));
    await assertFails(setDoc(doc(dono, 'cinemaPresence/ana'), { checkedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(ana, 'cinemaPresence/ana'), { checkedAt: serverTimestamp() }));
    await assertFails(issue('bloqueado'));
    await assertSucceeds(issue('ana'));
    const initialProof = (await getDoc(doc(ana, 'cinemaPresence/ana'))).data().checkedAt;
    const first = writeBatch(ana);
    first.set(hostRoom, data);
    first.set(doc(ana, path + '/members/ana'), { peer: 'peer-de-destino-1234', hand: false, seen: serverTimestamp(), voiceAt: initialProof, show });
    await assertSucceeds(first.commit());
    await assertFails(updateDoc(hostRoom, { owner: 'ana', paused: false }));
    await assertSucceeds(issue('dono'));
    const controlRoom = doc(dono, path);
    await assertSucceeds(updateDoc(controlRoom, { members: arrayUnion('dono') }));
    const ownerProof = (await getDoc(doc(dono, 'cinemaPresence/dono'))).data().checkedAt;
    await assertSucceeds(setDoc(doc(dono, path + '/members/dono'), { peer: 'peer-de-destino-9999', hand: false, seen: serverTimestamp(), voiceAt: ownerProof, show }));
    await assertSucceeds(updateDoc(controlRoom, { owner: 'dono', paused: false }));
    await assertSucceeds(updateDoc(controlRoom, { paused: true }));
    await assertFails(updateDoc(hostRoom, { paused: false }));
    await assertFails(updateDoc(viewerRoom, { members: arrayUnion('bia') }));
    await assertSucceeds(issue('bia', 'sala2'));
    await assertFails(getDoc(viewerRoom));
    await assertFails(updateDoc(viewerRoom, { members: arrayUnion('bia') }));
    await assertSucceeds(setDoc(doc(bia, other), { ...data, slot: 'sala2', members: ['bia'] }));
    await assertFails(getDoc(doc(ana, other)));
    await assertSucceeds(issue('bia'));
    await assertSucceeds(updateDoc(viewerRoom, { members: arrayUnion('bia') }));
    const member = doc(bia, path + '/members/bia');
    const base = { peer: 'peer-de-destino-7890', hand: false, seen: serverTimestamp(), show };
    await assertFails(setDoc(member, { ...base, voiceAt: serverTimestamp() }));
    const voiceAt = (await getDoc(doc(bia, 'cinemaPresence/bia'))).data().checkedAt;
    await assertSucceeds(setDoc(member, { ...base, voiceAt }));
    await assertSucceeds(updateDoc(hostRoom, { 'seats.ana': 1 }));
    await assertFails(updateDoc(viewerRoom, { 'seats.bia': 1 }));
    await assertFails(updateDoc(viewerRoom, { 'seats.ana': 3 }));
    await assertFails(updateDoc(viewerRoom, { 'seats.bia': 7 }));
    await assertSucceeds(updateDoc(viewerRoom, { 'seats.bia': 2 }));
    await assertSucceeds(updateDoc(viewerRoom, { 'seats.bia': 4 }));
    const seats = (await getDoc(viewerRoom)).data().seats;
    assert.deepEqual(seats, { ana: 1, bia: 4 });
    await assertFails(updateDoc(viewerRoom, { owner: 'bia', paused: false }));
    await assertFails(updateDoc(viewerRoom, { members: ['bia'] }));
    await assertSucceeds(getDoc(viewerRoom));
    await assertSucceeds(setDoc(doc(bia, path + '/shows/' + show + '/msgs/teste'), message('bia')));
    await assertSucceeds(issue('bia', 'sala2'));
    await assertFails(getDoc(doc(bia, path + '/shows/' + show + '/msgs/teste')));
    await assertFails(updateDoc(viewerRoom, { members: ['ana', 'dono'] }));
    await assertSucceeds(updateDoc(viewerRoom, { members: ['ana', 'dono'], seats: { ana: 1 } }));
    await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'cinemaPresence/bia'), { checkedAt: Timestamp.fromMillis(Date.now() - 70000), room: 'sala1' }));
    await assertFails(getDoc(viewerRoom));
    await assertFails(setDoc(doc(bia, path + '/shows/' + show + '/msgs/late'), message('bia')));
    await assertFails(updateDoc(member, { seen: serverTimestamp() }));
    await assertSucceeds(updateDoc(viewerRoom, { members: ['ana', 'dono'] }));
    await assertFails(getDoc(doc(issuer, 'users/ana')));
  });

  await t.test('somente o dono publica anúncios independentes nas duas salas', async () => {
    const announcement = title => ({ title, startsAt: null, editedAt: serverTimestamp() });
    await assertFails(setDoc(doc(ana, 'cinemaSchedule/sala1'), announcement('Um filme')));
    await assertSucceeds(setDoc(doc(dono, 'cinemaSchedule/sala1'), announcement('Primeira sessão')));
    await assertSucceeds(setDoc(doc(dono, 'cinemaSchedule/sala2'), announcement('Segunda sessão')));
    await assertFails(setDoc(doc(dono, 'cinemaSchedule/sala3'), announcement('Outra sessão')));
    assert.equal((await getDoc(doc(bia, 'cinemaSchedule/sala2'))).data().title, 'Segunda sessão');
    await assertFails(getDoc(doc(guest, 'cinemaSchedule/sala1')));
  });
});
