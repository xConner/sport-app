// Challenge-App auf der Garmin-Uhr verbinden (Uhr-Code: uhr/). Die Uhr erzeugt einen zufälligen Code und öffnet
// diese Seite mit ?uhr=CODE. Erst nach „Uhr verbinden“ darf sie den Stand lesen und Sätze eintragen.
'use strict';
(() => {
  const $ = s => document.querySelector(s), form = $('#uhrform'), PEND = 'sport.uhr';
  const clean = s => (s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const valid = k => /^[A-HJ-NP-Z2-9]{16}$/.test(k), pretty = k => k.replace(/(.{4})(?=.)/g, '$1 ');
  let key = null, link = null; // link(code) verbindet, link(null) trennt; null = nicht angemeldet
  const pending = v => { try { if (v === undefined) return sessionStorage.getItem(PEND); v ? sessionStorage.setItem(PEND, v) : sessionStorage.removeItem(PEND); } catch {} return null; };

  const q = new URLSearchParams(location.search), fromUrl = clean(q.get('uhr'));
  if (q.has('uhr')) {
    history.replaceState(null, '', location.pathname);
    if (valid(fromUrl)) { pending(fromUrl); setTimeout(() => { window.SportStore.show('settings'); $('#uhrhead').scrollIntoView(); }, 50); }
  }

  function render() {
    const p = pending(), fresh = p && p !== key;
    form.hidden = !link || (!!key && !fresh); $('#uhrconn').hidden = !link || !key;
    if (fresh && !form.key.value) form.key.value = pretty(p);
    $('#uhrstatus').textContent = !link ? 'Melde dich erst unter „Konto & Sync“ an. Dann kannst du hier die Uhr verbinden.'
      : fresh ? 'Steht dieser Code gerade auf deiner Uhr? Dann tippe auf „Uhr verbinden“.'
      : key ? 'Verbunden. Sätze von der Uhr landen hier automatisch.'
      : 'Öffne auf der Uhr die App „Challenge“ und drück START. Der Code kommt dann von selbst hierher, oder du tippst ihn ab.';
  }
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const k = clean(form.key.value), toast = window.SportStore.toast;
    if (!valid(k)) { toast('Der Code hat 16 Zeichen, bitte prüfen'); return; }
    if (!navigator.onLine) { toast('Dafür brauchst du Internet'); return; }
    try { await link(k); pending(null); form.key.value = ''; toast('Uhr verbunden'); render(); }
    catch (e) { console.warn('uhr', e); toast('Verbinden hat nicht geklappt'); }
  });
  $('#uhrout').addEventListener('click', async () => {
    if (!navigator.onLine) { window.SportStore.toast('Dafür brauchst du Internet'); return; }
    try { await link(null); window.SportStore.toast('Uhr getrennt'); } catch (e) { console.warn('uhr', e); window.SportStore.toast('Trennen hat nicht geklappt'); }
  });
  window.WatchLink = { set(k, l) { key = k; link = l || null; render(); } };
  render();
})();
