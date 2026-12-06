(function () {
  'use strict';
  const limit = 50;
  const db = () => firebase.firestore();
  const docs = path => db().collection(path);
  const doc = path => db().doc(path);
  const uid = () => ShiinAuth.user.uid;
  const stamp = () => firebase.firestore.FieldValue.serverTimestamp();
  const ms = value => value?.toMillis?.() || 0;
  const pair = (a, b) => [a, b].sort().join('_');
  const rows = snapshot => snapshot.docs.map(d => ({ ...d.data(), id: d.id }));
  const page = path => docs(path).orderBy('at', 'desc').limit(limit);
  const errors = e => { throw e; };

  async function attachment(file) {
    if (!file) return null;
    if (file.size > 128 * 1024 || !file.size) throw Error('Escolha um arquivo de até 128 KB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let data = '';
    for (let i = 0; i < bytes.length; i += 16384) data += String.fromCharCode(...bytes.subarray(i, i + 16384));
    return { name: file.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 100) || 'arquivo', data: btoa(data) };
  }

  function message(text, file = null, reply = '') {
    return { from: uid(), at: stamp(), text: String(text).trim().slice(0, 2000), file, reply, reactions: {} };
  }

  async function sendChat(to, text, file) {
    const me = uid(), [a, b] = [me, to].sort(), id = pair(me, to);
    const parent = doc('chats/' + id), child = parent.collection('msgs').doc();
    const msg = message(text, file);
    await db().runTransaction(async tx => {
      const old = (await tx.get(parent)).data() || {};
      const sentA = (old.sentA || 0) + Number(a === me);
      const sentB = (old.sentB || 0) + Number(b === me);
      tx.set(child, msg);
      tx.set(parent, { a, b, sentA, sentB, at: stamp(), from: me, last: child.id, preview: msg.text || file?.name || '' });
    });
  }

  function watchChats(update, fail) {
    const state = { a: null, b: null };
    const listeners = ['a', 'b'].map(slot => docs('chats').where(slot, '==', uid()).limit(limit).onSnapshot(s => {
      state[slot] = rows(s);
      if (state.a && state.b) update([...state.a, ...state.b].sort((a, b) => ms(b.at) - ms(a.at)));
    }, fail));
    return () => listeners.forEach(stop => stop());
  }

  function sendMessage(path, text, file, reply) {
    const msg = message(text, file, reply);
    if (path.startsWith('support/')) {
      const parent = doc(path.slice(0, -5)), child = parent.collection('msgs').doc();
      const batch = db().batch();
      batch.set(child, msg);
      batch.update(parent, { at: stamp(), from: uid(), preview: msg.text });
      return batch.commit();
    }
    return docs(path).add(msg);
  }

  async function react(path, emoji) {
    const ref = doc(path);
    await db().runTransaction(async tx => {
      const d = await tx.get(ref);
      if (!d.exists) return;
      const all = { ...d.data().reactions };
      if (all[uid()] === emoji) delete all[uid()];
      else all[uid()] = emoji;
      tx.update(ref, { reactions: all });
    });
  }

  const api = { db, doc, docs, uid, stamp, ms, rows, pair, page, attachment, sendChat, sendMessage, react, watchChats,
    listFriends: async () => rows(await docs('users/' + uid() + '/friends').limit(limit).get()),
    profile: async id => (await doc('profiles/' + id).get()).data() || {},
    changeNick: async nick => {
      const id = uid();
      const batch = db().batch();
      batch.update(doc('users/' + id), { nick });
      batch.set(doc('profiles/' + id), { nick, nickLower: nick.toLowerCase() }, { merge: true });
      await batch.commit();
    },
    watchPage: (path, cb, fail = errors) => page(path).onSnapshot(cb, fail),
    older: (path, cursor) => page(path).startAfter(cursor).get(),
    state: (chat, data) => doc('chats/' + chat + '/state/' + uid()).set(data, { merge: true }),
    watchState: (chat, id, cb, fail) => doc('chats/' + chat + '/state/' + id).onSnapshot(s => cb(s.data() || {}), fail),
    openTicket: async () => {
      const id = uid(), ticket = doc('support/' + id);
      await db().runTransaction(async tx => {
        const old = await tx.get(ticket);
        if (!old.exists) tx.set(ticket, { owner: id, status: 'open', at: stamp(), from: id, preview: '' });
        else if (old.data().status === 'closed') tx.update(ticket, { status: 'open', at: stamp(), from: id, preview: '' });
      });
      return id;
    }
  };
  window.ShiinSocialData = api;
})();
