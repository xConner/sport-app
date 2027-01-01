// Cloud-Sync mit Firebase (Auth + Firestore). Die App funktioniert ohne das hier komplett lokal;
// dieser Teil gleicht nur ab, sobald ein Konto angemeldet und Netz da ist.
// Datenmodell: users/{uid}/entries/{entryId}, users/{uid}/meta/settings — Last-Write-Wins über updatedAt.
import { firebaseConfig } from './firebase-config.js';

const V = '11.0.2';
const $ = s => document.querySelector(s);
const status = t => { $('#syncstatus').textContent = t; };
const Store = window.SportStore;
// Firestore kann keine Arrays in Arrays speichern (Schnell-Buttons sind [[KZ, LS, Runden], ...]),
// darum werden die Presets als Text gespeichert und beim Laden zurückverwandelt.
const settingsOut = s => ({ ...s, presets: JSON.stringify(s.presets || []) });
const settingsIn = s => { try { return { ...s, presets: typeof s.presets === 'string' ? JSON.parse(s.presets) : s.presets }; } catch { const { presets, ...rest } = s; return rest; } };

if (!firebaseConfig) {
  Store.setCloudReady(true);
  status('Sync ist noch nicht eingerichtet. Deine Daten bleiben auf diesem Gerät.');
} else {
  start().catch(e => { console.warn('sync', e); status(navigator.onLine ? 'Sync konnte nicht starten: ' + e.message : 'Offline – Sync startet, sobald du wieder online bist.'); });
}

async function start() {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = A.getAuth(app);
  const fs = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });

  let user = null, unsub = [], pushing = false, again = false;
  let entriesSeen = false; // ebenso bei Einträgen: erst den Cloud-Stand kennen, dann hochladen
  let settingsSeen = false; // Einstellungen erst hochladen, wenn der Cloud-Stand bekannt ist (sonst überschreibt ein altes Gerät neuere)

  const show = () => {
    $('#login').hidden = !!user; $('#loggedin').hidden = !user;
    if (!user) status('Nicht angemeldet. Melde dich an, um deine Daten auf allen Geräten zu haben.');
  };

  async function push() {
    if (!user) return;
    if (pushing) { again = true; return; }
    pushing = true;
    try {
      do {
        again = false;
        const { entries: pendE, settings: pend } = Store.pending(), entries = entriesSeen ? pendE : [], settings = settingsSeen ? pend : null;
        if (!entries.length && !settings) break;
        status(`Synchronisiere ${entries.length} Änderung(en) …`);
        for (let i = 0; i < entries.length || (i === 0 && settings); i += 400) {
          const chunk = entries.slice(i, i + 400);
          const b = F.writeBatch(fs);
          for (const e of chunk) b.set(F.doc(fs, 'users', user.uid, 'entries', e.id), e);
          const s = i === 0 ? settings : null;
          if (s) b.set(F.doc(fs, 'users', user.uid, 'meta', 'settings'), settingsOut(s));
          await b.commit(); // wartet offline, bis der Server bestätigt
          Store.markSynced(chunk.map(e => [e.id, e.updatedAt]), s ? s.updatedAt : null);
          if (!entries.length) break;
        }
      } while (again);
      status(`Synchronisiert als ${user.email || 'Google-Konto'} · ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`);
    } catch (e) {
      console.warn('push', e); status('Sync-Fehler: ' + e.message);
    } finally { pushing = false; }
  }

  A.onAuthStateChanged(auth, u => {
    unsub.forEach(f => f()); unsub = [];
    user = u; settingsSeen = entriesSeen = false; show();
    Store.setCloudReady(!u);
    if (window.GarminStore) window.GarminStore.saveKey = null;
    watchKey = null; window.WatchLink?.set(null, null);
    if (!u) return;
    status('Angemeldet, lade Daten …');
    unsub.push(F.onSnapshot(F.collection(fs, 'users', u.uid, 'entries'), { includeMetadataChanges: true }, snap => {
      Store.mergeRemote({ entries: snap.docChanges().map(c => c.doc.data()) });
      if (!entriesSeen && !snap.metadata.fromCache) { entriesSeen = true; Store.setCloudReady(true); pushWatch(); }
      if (!entriesSeen && !navigator.onLine) status('Offline – deine Einträge sind gespeichert und werden später synchronisiert.');
      push();
    }, e => status('Sync-Fehler: ' + e.message)));
    unsub.push(F.onSnapshot(F.doc(fs, 'users', u.uid, 'meta', 'settings'), { includeMetadataChanges: true }, d => {
      if (d.exists() && !d.metadata.hasPendingWrites) Store.mergeRemote({ settings: settingsIn(d.data()) });
      if (!d.metadata.fromCache && !settingsSeen) { settingsSeen = true; push(); pushWatch(); }
    }, () => {}));
    const keyDoc = F.doc(fs, 'users', u.uid, 'meta', 'garmin');
    if (window.GarminStore) window.GarminStore.saveKey = key => key ? F.setDoc(keyDoc, { key, updatedAt: Date.now() }) : F.deleteDoc(keyDoc);
    unsub.push(F.onSnapshot(keyDoc, { includeMetadataChanges: true }, d => {
      if (!d.metadata.fromCache && !d.metadata.hasPendingWrites) window.GarminStore?.cloudKey(d.exists() ? d.data().key : null);
    }, e => console.warn('garmin key', e)));
    // Uhr: watch/{Code} enthält den Stand für die Uhr. Der Code steht im Konto, damit jedes Gerät ihn aktuell hält.
    const watchDoc = F.doc(fs, 'users', u.uid, 'meta', 'watch');
    const link = async key => {
      const old = watchKey, b = F.writeBatch(fs);
      if (key) { b.set(F.doc(fs, 'watch', key), { uid: u.uid, ...watchState(key) }, { merge: key === old }); b.set(watchDoc, { key, updatedAt: Date.now() }); } else b.delete(watchDoc);
      if (old && old !== key) b.delete(F.doc(fs, 'watch', old));
      await b.commit();
    };
    unsub.push(F.onSnapshot(watchDoc, { includeMetadataChanges: true }, d => {
      if (d.metadata.hasPendingWrites || (d.metadata.fromCache && !d.exists())) return;
      watchKey = d.exists() ? d.data().key : null; watchSent = '';
      window.WatchLink?.set(watchKey, link); pushWatch();
    }, e => console.warn('watch', e)));
    for (const m of Object.keys(garminAt)) delete garminAt[m];
    unsub.push(F.onSnapshot(F.collection(fs, 'users', u.uid, 'garmin'), snap => {
      for (const d of snap.docs) garminAt[d.id] = Math.max(garminAt[d.id] || 0, d.data().at || 0);
      window.GarminStore?.mergeRemote(snap.docs.map(d => [d.id, d.data()]));
      if (!snap.metadata.fromCache) pushGarmin();
    }, e => console.warn('garmin sync', e)));
  });

  // Garmin-Werte: ein Dokument pro Monat, nur hochladen, was neuer ist als der Stand in der Cloud
  const garminAt = {};
  async function pushGarmin() {
    const G = window.GarminStore; if (!user || !G) return;
    for (const [m, v] of Object.entries(G.months)) {
      if ((v.at || 0) <= (garminAt[m] || 0)) continue;
      garminAt[m] = v.at;
      await F.setDoc(F.doc(fs, 'users', user.uid, 'garmin', m), v).catch(e => { delete garminAt[m]; console.warn('garmin push', e); });
    }
  }

  // Stand für die Uhr: erst wenn Einträge und Ziele aus der Cloud da sind, sonst sähe die Uhr alte Werte
  let watchKey = null, watchSent = '', watchTimer;
  // Essen kennt nur ein Gerät mit Yazio. Die anderen lassen das Feld weg, damit sie es nicht löschen (merge).
  const watchState = key => { const food = window.Yazio?.watchState(); return { ...Store.watchState(key), ...(food ? { food } : {}) }; };
  function pushWatch() {
    clearTimeout(watchTimer);
    watchTimer = setTimeout(async () => {
      if (!user || !watchKey || !entriesSeen || !settingsSeen || !navigator.onLine) return;
      const state = watchState(watchKey), json = JSON.stringify(state);
      if (json === watchSent) return;
      watchSent = json;
      await F.setDoc(F.doc(fs, 'watch', watchKey), { uid: user.uid, ...state }, { merge: true }).catch(e => { watchSent = ''; console.warn('watch push', e); });
    }, 800);
  }

  addEventListener('garmin-changed', () => pushGarmin());
  addEventListener('data-changed', () => { push(); pushWatch(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pushWatch(); });
  addEventListener('yazio-changed', ev => {
    if (ev.detail === 'off' && user && watchKey) F.updateDoc(F.doc(fs, 'watch', watchKey), { food: F.deleteField() }).catch(e => console.warn('watch food', e));
    pushWatch();
  });
  addEventListener('online', () => { push(); pushWatch(); });

  $('#google').addEventListener('click', async () => {
    const p = new A.GoogleAuthProvider();
    try { await A.signInWithPopup(auth, p); }
    catch (e) {
      if (/popup/.test(e.code || '')) await A.signInWithRedirect(auth, p);
      else Store.toast('Anmeldung fehlgeschlagen: ' + (e.code || e.message));
    }
  });
  $('#login').addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = ev.target, mode = ev.submitter?.value;
    try {
      if (mode === 'signup') await A.createUserWithEmailAndPassword(auth, f.email.value, f.password.value);
      else await A.signInWithEmailAndPassword(auth, f.email.value, f.password.value);
      f.password.value = '';
    } catch (e) { Store.toast('Anmeldung fehlgeschlagen: ' + (e.code || e.message).replace('auth/', '')); }
  });
  $('#logout').addEventListener('click', () => A.signOut(auth));
  $('#syncnow').addEventListener('click', () => push());
  show();
}
