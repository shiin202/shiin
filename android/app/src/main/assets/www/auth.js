// ═════════ Shiin Contas — login, cadastro com código de acesso, bloqueio (Firebase) ═════════
// Usado pelo programa do PC e pelo app do celular. Precisa de firebase-config.js (window.SHIIN_FIREBASE).
(() => {
  const CACHE_KEY = 'shiinAuthCache', OFFLINE_DAYS = 7;
  const el = (tag, attrs = {}, html = '') => { const e = document.createElement(tag); Object.assign(e, attrs); if (html) e.innerHTML = html; return e; };
  const gate = el('div', { id: 'authGate' });
  gate.innerHTML = `
  <div class="ag-box">
    <div class="ag-logo">SHIIN</div>
    <div class="ag-sub">BOOST • REMOTE</div>

    <form class="ag-view" data-v="login">
      <h2>Entrar</h2>
      <input name="email" type="email" placeholder="E-mail" autocomplete="username" required>
      <input name="pass" type="password" placeholder="Senha" autocomplete="current-password" required>
      <button class="ag-btn" type="submit">ENTRAR</button>
      <div class="ag-links"><a data-go="register">Criar conta</a><a data-go="reset">Esqueci a senha</a></div>
    </form>

    <form class="ag-view" data-v="register" hidden>
      <h2>Criar conta</h2>
      <input name="nick" placeholder="Nickname (como quer ser chamado)" maxlength="24" required>
      <input name="email" type="email" placeholder="E-mail de acesso" autocomplete="username" required>
      <input name="pass" type="password" placeholder="Senha (mín. 6 caracteres)" autocomplete="new-password" minlength="6" required>
      <input name="pass2" type="password" placeholder="Repita a senha" autocomplete="new-password" minlength="6" required>
      <input name="code" placeholder="Código de acesso" autocomplete="off" required class="ag-code">
      <button class="ag-btn" type="submit">CRIAR CONTA</button>
      <div class="ag-links"><a data-go="login">Já tenho conta</a></div>
    </form>

    <form class="ag-view" data-v="code" hidden>
      <h2>Ativar acesso</h2>
      <p>Sua conta ainda não tem um código de acesso. Peça um ao Shiin.</p>
      <input name="code" placeholder="Código de acesso" autocomplete="off" required class="ag-code">
      <button class="ag-btn" type="submit">ATIVAR</button>
      <div class="ag-links"><a data-go="logout">Sair</a></div>
    </form>

    <form class="ag-view" data-v="reset" hidden>
      <h2>Recuperar senha</h2>
      <input name="email" type="email" placeholder="Seu e-mail" required>
      <button class="ag-btn" type="submit">ENVIAR LINK</button>
      <div class="ag-links"><a data-go="login">Voltar</a></div>
    </form>

    <div class="ag-view" data-v="blocked" hidden>
      <h2>Acesso bloqueado</h2>
      <p>Seu acesso ao Shiin foi bloqueado. Fale com o Shiin para liberar.</p>
      <div class="ag-links"><a data-go="logout">Sair</a></div>
    </div>

    <div class="ag-view" data-v="loading" hidden><div class="ag-spin"></div><p>Conectando…</p></div>
    <div class="ag-view" data-v="setup" hidden>
      <h2>Quase lá</h2>
      <p>O servidor de contas ainda não foi configurado nesta versão.</p>
    </div>
    <p class="ag-msg"></p>
  </div>`;
  document.body.appendChild(gate);

  const msg = (t, ok) => { const m = gate.querySelector('.ag-msg'); m.textContent = t || ''; m.className = 'ag-msg' + (ok ? ' ok' : ''); };
  const show = v => { gate.hidden = false; gate.querySelectorAll('.ag-view').forEach(x => x.hidden = x.dataset.v !== v); if (v !== 'loading') msg(''); };
  const busy = (form, on) => form.querySelectorAll('button,input').forEach(i => i.disabled = on);
  const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^SHIIN/, '').replace(/^(.{4})(.{4})$/, 'SHIIN-$1-$2');
  gate.querySelectorAll('.ag-code').forEach(i => i.addEventListener('blur', () => { const n = normCode(i.value); if (/^SHIIN-/.test(n)) i.value = n; }));

  const ERR = {
    'auth/invalid-credential': 'E-mail ou senha incorretos.', 'auth/wrong-password': 'E-mail ou senha incorretos.', 'auth/user-not-found': 'E-mail ou senha incorretos.',
    'auth/invalid-email': 'E-mail inválido.', 'auth/email-already-in-use': 'Esse e-mail já tem conta. Use "Já tenho conta".',
    'auth/weak-password': 'A senha precisa ter pelo menos 6 caracteres.', 'auth/too-many-requests': 'Muitas tentativas. Espere alguns minutos.',
    'auth/network-request-failed': 'Sem internet. Verifique a conexão.', 'permission-denied': 'Código de acesso inválido ou já usado.'
  };
  const errMsg = e => ERR[e && e.code] || (e && e.message) || 'Algo deu errado.';

  const Shiin = window.ShiinAuth = { user: null, ready: false, onReady: [], onLock: [] };
  const fire = (list, ...a) => list.forEach(f => { try { f(...a); } catch (e) { console.error(e); } });
  let profileSynced = false;
  function approve(u) {
    Shiin.user = u; gate.hidden = true;
    if (!profileSynced && window.firebase && firebase.apps.length) { profileSynced = true; firebase.firestore().doc('profiles/' + u.uid).set({ nick: u.nick, nickLower: String(u.nick).toLowerCase() }, { merge: true }).catch(() => { profileSynced = false; }); }
    localStorage.setItem(CACHE_KEY, JSON.stringify({ ...u, ts: Date.now() }));
    if (!Shiin.ready) { Shiin.ready = true; fire(Shiin.onReady, u); }
    document.dispatchEvent(new CustomEvent('shiin-auth', { detail: u }));
  }
  function lock(view) {
    const was = Shiin.ready; Shiin.ready = false; Shiin.user = null;
    if (was) fire(Shiin.onLock);
    show(view);
  }

  const cfg = window.SHIIN_FIREBASE;
  if (!cfg || !cfg.apiKey || !window.firebase) { show('setup'); return; }
  firebase.initializeApp(cfg);
  const auth = firebase.auth(), db = firebase.firestore();
  let unsub = null;

  async function redeem(user, codeRaw, nick) {
    const code = normCode(codeRaw);
    if (!/^SHIIN-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) throw { code: 'permission-denied' };
    const b = db.batch();
    b.update(db.doc('codes/' + code), { usedBy: user.uid, usedEmail: user.email, usedAt: firebase.firestore.FieldValue.serverTimestamp() });
    b.set(db.doc('users/' + user.uid), { nick: (nick || user.email.split('@')[0]).slice(0, 24), email: user.email, code, blocked: false, createdAt: firebase.firestore.FieldValue.serverTimestamp() });
    await b.commit();
  }

  gate.querySelectorAll('[data-go]').forEach(a => a.onclick = async () => {
    if (a.dataset.go === 'logout') { await auth.signOut(); localStorage.removeItem(CACHE_KEY); return; }
    show(a.dataset.go);
  });

  gate.querySelector('[data-v=login]').onsubmit = async e => {
    e.preventDefault(); const f = e.target; busy(f, true); msg('');
    try { await auth.signInWithEmailAndPassword(f.email.value.trim(), f.pass.value); }
    catch (err) { msg(errMsg(err)); } finally { busy(f, false); }
  };
  gate.querySelector('[data-v=register]').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    if (f.pass.value !== f.pass2.value) return msg('As senhas não são iguais.');
    if (!/^SHIIN-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normCode(f.code.value))) return msg('Código de acesso inválido. Formato: SHIIN-XXXX-XXXX');
    busy(f, true); msg('');
    Shiin.registering = true;
    let cred = null;
    try {
      cred = await auth.createUserWithEmailAndPassword(f.email.value.trim(), f.pass.value);
      await redeem(cred.user, f.code.value, f.nick.value.trim());
      Shiin.registering = false; watch(cred.user);
    } catch (err) {
      Shiin.registering = false;
      if (cred && err && err.code !== 'auth/email-already-in-use') { try { await cred.user.delete(); } catch {} }
      setTimeout(() => { show('register'); msg(errMsg(err)); }, 400);
    } finally { busy(f, false); }
  };
  gate.querySelector('[data-v=code]').onsubmit = async e => {
    e.preventDefault(); const f = e.target; busy(f, true); msg('');
    try { await redeem(auth.currentUser, f.code.value); watch(auth.currentUser); }
    catch (err) { msg(errMsg(err)); } finally { busy(f, false); }
  };
  gate.querySelector('[data-v=reset]').onsubmit = async e => {
    e.preventDefault(); const f = e.target; busy(f, true);
    try { await auth.sendPasswordResetEmail(f.email.value.trim()); msg('Enviamos um link para o seu e-mail.', true); }
    catch (err) { msg(errMsg(err)); } finally { busy(f, false); }
  };

  function watch(user) {
    if (unsub) unsub();
    unsub = db.doc('users/' + user.uid).onSnapshot(snap => {
      if (!snap.exists) return lock('code');
      const d = snap.data();
      if (d.blocked) return lock('blocked');
      approve({ uid: user.uid, email: user.email, nick: d.nick || user.email, role: d.role || 'user' });
    }, err => {
      // sem internet: libera por até 7 dias com o último acesso aprovado
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (c && c.uid === user.uid && Date.now() - c.ts < OFFLINE_DAYS * 864e5) approve(c);
      else { show('login'); msg(errMsg(err)); }
    });
  }

  show('loading');
  auth.onAuthStateChanged(user => {
    if (unsub) { unsub(); unsub = null; }
    if (!user) { lock('login'); return; }
    if (Shiin.registering) return;
    show('loading'); watch(user);
  });

  // ─── funções do painel do dono ───
  const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rnd = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => ALPH[b % ALPH.length]).join('');
  Shiin.logout = async () => { await auth.signOut(); localStorage.removeItem(CACHE_KEY); };
  Shiin.setNick = nick => db.doc('users/' + Shiin.user.uid).update({ nick: String(nick).slice(0, 24) });
  Shiin.admin = {
    newCode: async note => { const code = `SHIIN-${rnd(4)}-${rnd(4)}`; await db.doc('codes/' + code).set({ usedBy: null, note: note || '', createdAt: firebase.firestore.FieldValue.serverTimestamp() }); return code; },
    deleteCode: code => db.doc('codes/' + code).delete(),
    watchCodes: cb => db.collection('codes').onSnapshot(s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), e => cb(null, e)),
    watchUsers: cb => db.collection('users').onSnapshot(s => cb(s.docs.map(d => ({ uid: d.id, ...d.data() }))), e => cb(null, e)),
    setBlocked: async (uid, blocked) => { await db.doc('users/' + uid).update({ blocked }); if (blocked) await db.doc('profiles/' + uid).delete().catch(() => {}); }
  };

  // ─── amigos ───
  const TS = () => firebase.firestore.FieldValue.serverTimestamp();
  const me = () => Shiin.user.uid;
  Shiin.friends = {
    search: async q => {
      q = String(q || '').trim().toLowerCase(); if (q.length < 2) return [];
      const s = await db.collection('profiles').where('nickLower', '>=', q).where('nickLower', '<=', q + '\uf8ff').limit(15).get();
      return s.docs.filter(d => d.id !== me()).map(d => ({ uid: d.id, ...d.data() }));
    },
    request: (to, toNick) => db.doc(`friendReqs/${me()}_${to}`).set({ from: me(), fromNick: Shiin.user.nick, to, toNick, status: 'pending', at: TS() }),
    accept: async r => {
      const b = db.batch();
      b.set(db.doc(`users/${me()}/friends/${r.from}`), { nick: r.fromNick, since: TS() });
      b.set(db.doc(`users/${r.from}/friends/${me()}`), { nick: Shiin.user.nick, since: TS() });
      await b.commit(); await db.doc(`friendReqs/${r.from}_${me()}`).delete();
    },
    drop: r => db.doc(`friendReqs/${r.from}_${r.to}`).delete(),
    remove: async uid => { const b = db.batch(); b.delete(db.doc(`users/${me()}/friends/${uid}`)); b.delete(db.doc(`users/${uid}/friends/${me()}`)); await b.commit(); },
    setPc: (pcId, pcName) => db.doc('profiles/' + me()).set({ nick: Shiin.user.nick, nickLower: String(Shiin.user.nick).toLowerCase(), pcId, pcName: String(pcName || 'PC').slice(0, 40), seen: TS() }, { merge: true }),
    // cb({ friends:[{uid,nick,pcId,pcName,online}], incoming:[], outgoing:[] })
    watch: cb => {
      const st = { friends: [], incoming: [], outgoing: [] }, prof = {};
      const emit = () => cb({ ...st, friends: st.friends.map(f => ({ ...f, ...(prof[f.uid] || {}) })) });
      const loadProfiles = async () => {
        await Promise.all(st.friends.map(async f => {
          try { const d = await db.doc('profiles/' + f.uid).get(); const p = d.data() || {}; const seen = p.seen && p.seen.toMillis ? p.seen.toMillis() : 0;
            prof[f.uid] = { pcId: p.pcId || '', pcName: p.pcName || '', online: Date.now() - seen < 4 * 60 * 1000 }; } catch {}
        })); emit();
      };
      const u1 = db.collection(`users/${me()}/friends`).onSnapshot(s => { st.friends = s.docs.map(d => ({ uid: d.id, ...d.data() })); emit(); loadProfiles(); }, () => {});
      const u2 = db.collection('friendReqs').where('to', '==', me()).onSnapshot(s => { st.incoming = s.docs.map(d => d.data()); emit(); }, () => {});
      const u3 = db.collection('friendReqs').where('from', '==', me()).onSnapshot(s => { st.outgoing = s.docs.map(d => d.data()); emit(); }, () => {});
      const t = setInterval(loadProfiles, 60000);
      return () => { u1(); u2(); u3(); clearInterval(t); };
    }
  };
})();
