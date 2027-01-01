'use strict';
// Garmin-Daten (nur lesen) über Garmins offizielle Personal API: Schritte, Schlaf, Puls, Body Battery, Aktivitäten.
// Der persönliche Schlüssel bleibt auf diesem Gerät, außer Conner gibt ihn für alle seine Geräte frei (users/{uid}/meta/garmin). Die abgeholten Werte werden lokal gespeichert und
// über sync.js ins eigene Konto gelegt (users/{uid}/garmin/{JJJJ-MM}), damit sie auf allen Geräten sichtbar sind.
(() => {
  const PROXY = window.GARMIN_PROXY || null;
  const KKEY = 'sporttracker.garmin.key', SKEY = 'sporttracker.garmin.shared', TKEY = 'sporttracker.garmin.token', DKEY = 'sporttracker.garmin.data';
  const BACKFILL_DAYS = 60, WINDOW = 28, PAGE = 50, EVERY = 10 * 60000, QUICK = 30000, COOLDOWN = 30 * 60000;
  const $ = s => document.querySelector(s);
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const plus = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const get = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const set = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const num = (v, dec = 0) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const AUTO_FROM = '2027-01-01'; // ab hier zählen Garmin-Läufe automatisch; 2026 hat Conner von Hand eingetragen
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const hm = sec => `${Math.floor(Math.round(sec / 60) / 60)}:${pad(Math.round(sec / 60) % 60)}`;
  const clock = sec => { sec = Math.round(sec); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`; };
  const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const label = s => { const d = parse(s); return `${WD[d.getDay()]} ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.`; };

  // months: { 'JJJJ-MM': { at, days: { datum: {...} }, acts: { id: {...} } } }; last = letzter erfolgreicher Abruf auf diesem Gerät
  let data = { months: {}, last: 0, ...(get(DKEY) || {}) };
  const month = m => (data.months[m] ||= { at: 0, days: {}, acts: {} });
  const day = d => data.months[d.slice(0, 7)]?.days[d] || null;
  const acts = () => Object.values(data.months).flatMap(m => Object.values(m.acts || {})).sort((a, b) => b.start.localeCompare(a.start));
  const hasData = () => Object.values(data.months).some(m => Object.keys(m.days || {}).length || Object.keys(m.acts || {}).length);

  /* ---------- Abruf ---------- */
  const fail = (msg, kind) => Object.assign(new Error(msg), { kind });
  async function exchange(key) {
    const r = await fetch(PROXY + '/token', { method: 'POST', headers: { Authorization: 'ApiKey ' + key }, signal: AbortSignal.timeout(20000) });
    if ([400, 401, 403].includes(r.status)) throw fail('Garmin nimmt den Schlüssel nicht an. Er ist falsch oder abgelaufen.', 'key');
    if (r.status === 429) throw fail('Garmin bremst gerade. Später geht es weiter.', 'rate');
    if (!r.ok) throw fail('Garmin nicht erreichbar (' + r.status + ')');
    const t = (await r.text()).trim().replace(/^"|"$/g, '');
    if (!/^\S+$/.test(t)) throw fail('Unerwartete Antwort von Garmin');
    set(TKEY, { t, until: Date.now() + 23 * 3600000 });
    return t;
  }
  async function api(path, params, retry = true) {
    const key = get(KKEY); if (!key) throw fail('Nicht verbunden', 'key');
    const tok = get(TKEY);
    const t = tok && tok.until > Date.now() ? tok.t : await exchange(key);
    const r = await fetch(`${PROXY}${path}?${new URLSearchParams(params)}`, { headers: { Authorization: 'Bearer ' + t }, signal: AbortSignal.timeout(20000) });
    if (r.status === 401 && retry) { set(TKEY, null); return api(path, params, false); }
    if (r.status === 429) throw fail('Garmin bremst gerade. Später geht es weiter.', 'rate');
    if (!r.ok) throw fail('Garmin nicht erreichbar (' + r.status + ')');
    const text = await r.text();
    return text.trim() ? JSON.parse(text) : null;
  }
  const rows = j => Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : [];
  const clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const n = v => isNum(v) ? v : undefined;

  const mapDay = r => clean({
    steps: n(r.movement?.steps?.value), goal: n(r.movement?.steps?.goal),
    kcal: n(r.calories?.burnedTotal), active: n(r.calories?.burnedActive),
    bbMax: n(r.bodyBattery?.maxValue), bbMin: n(r.bodyBattery?.minValue), stress: r.stress?.avgLevel > 0 ? r.stress.avgLevel : undefined,
    upto: String(r.wellnessChronology?.endTimestampLocal || '').slice(0, 16) || undefined, // bis hierhin hat Garmin Daten von der Uhr
  });
  const mapSleep = r => clean({ sleep: r.sleepTimeSeconds > 0 ? r.sleepTimeSeconds : undefined, score: n(r.sleepScores?.overall?.value) });
  const mapAct = a => clean({
    id: String(a.activityId), name: a.activityName, type: a.activityType?.typeKey, start: String(a.startTimeLocal || '').replace('T', ' ').slice(0, 16),
    m: a.distance > 0 ? Math.round(a.distance) : undefined, s: a.duration > 0 ? Math.round(a.duration) : undefined,
    hr: a.averageHR > 0 ? Math.round(a.averageHR) : undefined, kcal: a.calories > 0 ? Math.round(a.calories) : undefined,
  });

  // Tage sofort speichern: So kommen die Schritte auch an, wenn danach ein anderer Abruf scheitert
  function saveDays(days) {
    const now = Date.now();
    for (const [d, v] of Object.entries(days)) { const m = month(d.slice(0, 7)); m.days[d] = { ...m.days[d], ...v }; m.at = now; }
    set(DKEY, data); window.dispatchEvent(new Event('garmin-changed')); render();
  }
  // Nur Werte und Aktivitäten von heute: zwei kleine Abrufe, darum darf er oft laufen
  async function pullToday() {
    const today = iso(new Date()), days = {};
    for (const r of rows(await api('/days', { startDate: today, endDate: today }))) if (r.calendarDate) days[r.calendarDate] = mapDay(r);
    saveDays(days);
    const list = rows(await api('/activities', { start: 0, limit: PAGE, startDate: today, endDate: today }));
    for (const r of list) { const a = mapAct(r); if (r.activityId && a.start) { const m = month(a.start.slice(0, 7)); m.acts[a.id] = a; m.at = Date.now(); } }
    lastQuick = Date.now();
    if (list.length) { set(DKEY, data); window.dispatchEvent(new Event('garmin-changed')); }
  }

  async function pull() {
    const today = iso(new Date());
    // Ab dem letzten Abruf (plus 3 Tage Puffer, weil die Uhr verspätet synchronisiert), beim ersten Mal 60 Tage zurück
    const from = data.last ? [plus(iso(new Date(data.last)), -3), plus(today, -BACKFILL_DAYS)].sort()[1] : plus(today, -BACKFILL_DAYS);
    const days = {}, found = {};
    for (let a = from; a <= today; a = plus(a, WINDOW)) {
      const range = { startDate: a, endDate: [plus(a, WINDOW - 1), today].sort()[0] };
      for (const r of rows(await api('/days', range))) if (r.calendarDate) days[r.calendarDate] = mapDay(r);
      saveDays(days);
      // Schlaf ist Beiwerk: fehlt er, sollen Schritte und Aktivitäten trotzdem ankommen
      try {
        for (const r of rows(await api('/sleep', range))) {
          const d = r.calendarDate || r.sleepNeed?.calendarDate; if (d) days[d] = { ...days[d], ...mapSleep(r) };
        }
      } catch (e) { if (e.kind) throw e; console.warn('garmin sleep', e); }
    }
    for (let start = 0; ; start += PAGE) {
      const list = rows(await api('/activities', { start, limit: PAGE, startDate: from, endDate: today }));
      for (const r of list) { const a = mapAct(r); if (r.activityId && a.start) found[a.id] = a; }
      if (list.length < PAGE) break;
    }
    try { const h = await api('/heart', { date: today }); if (h?.restingHeartRate > 0) days[today] = { ...days[today], rhr: h.restingHeartRate }; }
    catch (e) { if (e.kind) throw e; console.warn('garmin heart', e); }

    const touched = new Set();
    for (const [d, v] of Object.entries(days)) { const m = d.slice(0, 7); month(m).days[d] = { ...month(m).days[d], ...v }; touched.add(m); }
    // In Garmin gelöschte Aktivitäten im abgefragten Zeitraum auch hier entfernen
    for (const [m, v] of Object.entries(data.months)) for (const a of Object.values(v.acts)) if (a.start.slice(0, 10) >= from && !found[a.id]) { delete v.acts[a.id]; touched.add(m); }
    for (const a of Object.values(found)) { const m = a.start.slice(0, 7); month(m).acts[a.id] = a; touched.add(m); }
    const now = Date.now();
    for (const m of touched) data.months[m].at = now;
    data.last = now; set(DKEY, data);
    window.dispatchEvent(new Event('garmin-changed'));
  }

  let running = null, error = null, pauseUntil = 0, lastQuick = 0;
  function refresh(force = false) {
    if (!PROXY || !get(KKEY) || !navigator.onLine) return Promise.resolve();
    if (running) return running;
    // Alles höchstens alle 10 Minuten, die Werte von heute bei jedem Öffnen (nach dem Sync der Uhr sollen sie sofort stimmen)
    const full = force || Date.now() - data.last >= EVERY;
    if (!force && (Date.now() < pauseUntil || (!full && Date.now() - lastQuick < QUICK))) return Promise.resolve();
    running = (async () => {
      try { if (full) { await pull(); lastQuick = Date.now(); } else await pullToday(); error = null; autoCount(); }
      catch (e) {
        console.warn('garmin', e); error = e.kind ? e.message : 'Garmin gerade nicht erreichbar.';
        pauseUntil = Date.now() + (e.kind ? COOLDOWN : 60000);
      } finally { running = null; render(); }
    })();
    render();
    return running;
  }

  /* ---------- Läufe zum Laufziel zählen ---------- */
  const isRun = a => /run(ning)?$/.test(a.type || '') || a.type === 'obstacle_run';
  const runs = () => acts().filter(a => isRun(a) && a.m >= 100);
  const asEntry = a => ({ id: 'garmin-' + a.id, date: a.start.slice(0, 10), time: a.start.slice(11), km: a.m / 1000, note: 'Garmin' });
  // Läufe, die schon von Hand im Tracker stehen: gleicher Tag und fast gleiche Strecke (als ein Eintrag oder in Summe)
  function byHand() {
    const entries = window.SportStore.db.entries, days = {}, out = new Map();
    for (const e of Object.values(entries)) if (!e.deleted && e.km && !e.id.startsWith('garmin-')) (days[e.date] ||= []).push(e.km);
    const near = (x, km) => Math.abs(x - km) <= Math.max(0.25, km * 0.1);
    for (const a of runs().reverse()) {
      const km = a.m / 1000, left = days[a.start.slice(0, 10)];
      if (!left?.length || entries['garmin-' + a.id]) continue;
      const i = left.findIndex(x => near(x, km)), sum = left.reduce((s, x) => s + x, 0);
      if (i >= 0) { out.set(a.id, left[i]); left.splice(i, 1); } else if (near(sum, km)) { out.set(a.id, sum); left.length = 0; }
    }
    return out;
  }
  function autoCount() {
    if (!window.SportStore.cloudReady) return;
    const hand = byHand();
    const added = window.SportStore.autoRuns(runs().filter(a => a.start.slice(0, 10) >= AUTO_FROM && !hand.has(a.id)).map(asEntry));
    if (added.length) window.SportStore.toast(`${num(added.reduce((s, e) => s + e.km, 0), 2)} km aus Garmin zum Laufziel gezählt`);
  }

  /* ---------- Anzeige ---------- */
  const TYPES = {
    running: ['🏃', 'Laufen'], track_running: ['🏟️', 'Bahnlauf'], trail_running: ['⛰️', 'Trailrun'], treadmill_running: ['🏃', 'Laufband'], ultra_run: ['🏃', 'Ultralauf'],
    indoor_running: ['🏃', 'Laufen drinnen'], obstacle_run: ['🏃', 'Hindernislauf'], street_running: ['🏃', 'Straßenlauf'], virtual_run: ['🏃', 'Virtueller Lauf'],
    walking: ['🚶', 'Gehen'], hiking: ['🥾', 'Wandern'], rucking: ['🎒', 'Gepäckmarsch'], cycling: ['🚴', 'Radfahren'], road_biking: ['🚴', 'Rennrad'], indoor_cycling: ['🚴', 'Rad drinnen'],
    strength_training: ['💪', 'Krafttraining'], lap_swimming: ['🏊', 'Schwimmen'], open_water_swimming: ['🏊', 'Freiwasser'], yoga: ['🧘', 'Yoga'], indoor_cardio: ['❤️', 'Cardio'], hiit: ['🔥', 'HIIT'],
  };
  const typeOf = a => TYPES[a.type] || [isRun(a) ? '🏃' : '⌚', isRun(a) ? 'Laufen' : 'Aktivität'];
  const stand = () => {
    const at = Math.max(0, ...Object.values(data.months).map(m => m.at || 0)); if (!at) return '';
    const d = new Date(at); return `Stand ${iso(d) === iso(new Date()) ? '' : label(iso(d)) + ' '}${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  // Zeitpunkt der letzten Uhrdaten, sonst der des Abrufs
  const fresh = v => v.upto ? `Uhrdaten bis ${v.upto.slice(11)}` : stand();
  const bodyLine = v => [
    v.sleep && `<span>Schlaf <b>${hm(v.sleep)}</b> h${isNum(v.score) ? ` (${num(v.score)} Punkte)` : ''}</span>`,
    v.rhr && `<span>Ruhepuls <b>${num(v.rhr)}</b></span>`,
    isNum(v.bbMax) && `<span>Body Battery <b>${num(v.bbMin ?? v.bbMax)}–${num(v.bbMax)}</b></span>`,
    v.stress && `<span>Stress <b>${num(v.stress)}</b></span>`,
    v.active && `<span>Aktiv <b>${num(v.active)}</b> kcal</span>`,
  ].filter(Boolean).join('');
  function stepCard(v, withButton = true) {
    const pct = v.goal ? Math.min(v.steps / v.goal, 1) * 100 : 0;
    return `<div class="card" style="--c:var(--steps)">
      <div class="head"><span class="name">Schritte</span><span class="nums"><b>${isNum(v.steps) ? num(v.steps) : '–'}</b>${v.goal ? ` / ${num(v.goal)}` : ''}</span></div>
      ${v.goal ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}
      <div class="sub">${bodyLine(v)}<span>${fresh(v)}</span></div>
      ${withButton && get(KKEY) ? `<button type="button" class="garminsync small"${running ? ' disabled' : ''}>${running ? 'Wird geladen …' : 'Aktualisieren'}</button>` : ''}</div>`;
  }
  const noKey = () => PROXY && !get(KKEY) && hasData();
  const NOKEY = `<p class="hint behind">Dieses Gerät holt keine neuen Garmin-Werte, du siehst den letzten Stand vom anderen Gerät. Tippe dort unter „Mehr“ bei Garmin auf „Auf allen meinen Geräten nutzen“ oder verbinde Garmin auch hier.</p>
    <button type="button" class="small garmingo">Hier verbinden</button>`;
  function renderToday() {
    const box = $('#garmin'), v = day(iso(new Date()));
    box.hidden = !v && !error && !noKey();
    if (!box.hidden) box.innerHTML = (v ? stepCard(v) : '') + (error ? `<p class="hint">${esc(error)}</p>` : '') + (noKey() ? NOKEY : '');
  }
  function chart() {
    const today = iso(new Date()), list = Array.from({ length: 14 }, (_, i) => plus(today, i - 13)).map(d => ({ d, v: day(d) || {} }));
    const max = Math.max(1, ...list.map(x => Math.max(x.v.steps || 0, x.v.goal || 0))) * 1.05;
    const W = 600, H = 190, B = 24, T = 18, bw = W / 14, y = s => T + (H - T - B) * (1 - s / max);
    const known = list.filter(x => isNum(x.v.steps));
    if (!known.length) return '';
    const avg = known.reduce((a, x) => a + x.v.steps, 0) / known.length;
    const goal = [...list].reverse().find(x => x.v.goal)?.v.goal;
    return `<h2>Schritte, letzte 14 Tage</h2><div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Schritte pro Tag, im Schnitt ${num(avg)}">
      ${list.map(({ d, v }, i) => `<g><title>${label(d)} ${isNum(v.steps) ? num(v.steps) + ' Schritte' : 'keine Daten'}</title>
        ${v.steps ? `<rect x="${(i * bw + 5).toFixed(1)}" y="${y(v.steps).toFixed(1)}" width="${(bw - 10).toFixed(1)}" height="${(H - B - y(v.steps)).toFixed(1)}" rx="4" fill="var(--steps)"/>
        <text x="${((i + .5) * bw).toFixed(1)}" y="${(y(v.steps) - 4).toFixed(1)}" text-anchor="middle" font-size="12" fill="var(--muted)">${num(v.steps / 1000, 1)}</text>` : ''}
        <text x="${((i + .5) * bw).toFixed(1)}" y="${H - 7}" text-anchor="middle" font-size="13" fill="${d === today ? 'var(--text)' : 'var(--muted)'}">${WD[parse(d).getDay()]}</text></g>`).join('')}
      ${goal ? `<line x1="0" x2="${W}" y1="${y(goal).toFixed(1)}" y2="${y(goal).toFixed(1)}" stroke="var(--muted)" stroke-dasharray="4 4"/>` : ''}</svg>
      <p class="hint">In Tausend, im Schnitt ${num(avg)} am Tag.${goal ? ' Gestrichelt: dein Schrittziel.' : ''}</p></div>`;
  }
  let shown = 15;
  function actItem(a, hand) {
    const [icon, name] = typeOf(a), d = a.start.slice(0, 10), km = a.m ? a.m / 1000 : 0;
    const speed = km && a.s ? (isRun(a) || ['walking', 'hiking', 'rucking'].includes(a.type) ? `${clock(a.s / km)} /km` : `${num(km / (a.s / 3600), 1)} km/h`) : '';
    const facts = [km && `<b>${num(km, 2)}</b> km`, a.s && clock(a.s), speed, a.hr && `Puls ${a.hr}`, a.kcal && `${num(a.kcal)} kcal`].filter(Boolean).join(' · ');
    let action = '';
    if (isRun(a) && km >= 0.1) {
      const mine = window.SportStore.db.entries['garmin-' + a.id], manual = hand.get(a.id);
      const add = text => `<button type="button" data-garmin-add="${esc(a.id)}">${text}</button>`;
      action = mine && !mine.deleted ? `<span class="ok">✓ zählt zum Laufziel</span><button type="button" data-garmin-del="${esc(a.id)}">Nicht zählen</button>`
        : manual ? `<span class="hint">Steht schon von Hand im Tracker (${num(manual, 2)} km)</span>${add('Trotzdem zählen')}`
        : add('Zum Laufziel zählen');
    }
    return `<li><span class="ico" aria-hidden="true">${icon}</span><div class="what"><div><b>${esc(a.name || name)}</b></div>
      <em>${label(d)} ${a.start.slice(11)} · ${name}</em><div>${facts}</div>${action ? `<div class="act">${action}</div>` : ''}</div></li>`;
  }
  function renderTab() {
    const conn = !!get(KKEY), v = day(iso(new Date())), list = acts(), hand = byHand(), box = $('#garminview');
    const head = `<div class="mensa-head"><span class="hint">${running ? 'Garmin wird geladen …' : stand()}</span>${conn ? `<button type="button" class="garminsync"${running ? ' disabled' : ''}>Aktualisieren</button>` : ''}</div>
      ${error ? `<p class="hint behind">${esc(error)}</p>` : ''}
      ${noKey() ? NOKEY : ''}`;
    if (!hasData()) {
      box.innerHTML = head + `<div class="card"><p>${conn ? (running ? 'Die letzten 60 Tage werden geholt.' : 'Noch keine Garmin-Daten da.') : 'Hier erscheinen deine Schritte, dein Schlaf und deine Aktivitäten, sobald Garmin verbunden ist.'}</p>
        ${conn ? '' : '<button type="button" class="primary garmingo">Garmin verbinden</button>'}</div>`;
      return;
    }
    box.innerHTML = head + (v ? `<h2>Heute</h2>${stepCard(v, false)}` : '') + chart()
      + `<h2>Aktivitäten</h2><ul class="log garmin-acts">${list.slice(0, shown).map(a => actItem(a, hand)).join('') || '<li class="empty">Keine Aktivitäten in den letzten 60 Tagen.</li>'}</ul>`
      + (list.length > shown ? '<button type="button" id="garminmore" class="wide">Mehr anzeigen</button>' : '');
  }
  function renderSettings() {
    const conn = !!get(KKEY);
    $('#garminform').hidden = conn || !PROXY; $('#garminconn').hidden = !conn;
    $('#garminstatus').textContent = !PROXY ? 'Die Garmin-Anbindung wird gerade eingerichtet.'
      : conn ? (error || (get(SKEY) ? 'Auf allen deinen Geräten verbunden' : 'Nur auf diesem Gerät verbunden') + '. Schritte, Schlaf und Aktivitäten werden beim Öffnen der App geholt.')
      : 'Lies deine eigenen Garmin-Daten über Garmins offizielle persönliche Schnittstelle. Die Werte landen in deinem Konto und erscheinen auf allen Geräten.';
    $('#garminshare').hidden = $('#garminsharehint').hidden = !!get(SKEY);
  }
  function render() { renderToday(); renderTab(); renderSettings(); }

  // Schlüssel fürs eigene Konto freigeben bzw. dort löschen (null); saveKey kommt von sync.js, sobald jemand angemeldet ist
  async function share(key) {
    const save = window.GarminStore.saveKey;
    if (!save) { window.SportStore.toast('Melde dich erst unter „Konto & Sync“ an'); return false; }
    if (!navigator.onLine) { window.SportStore.toast('Dafür brauchst du Internet'); return false; }
    try { await save(key); set(SKEY, key ? true : null); render(); return true; }
    catch (e) { console.warn('garmin key', e); window.SportStore.toast('Speichern im Konto hat nicht geklappt'); return false; }
  }
  $('#garminshare').addEventListener('click', async () => { if (await share(get(KKEY))) window.SportStore.toast('Garmin läuft jetzt auf allen deinen Geräten'); });

  $('#garminform').addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = ev.target, btn = f.querySelector('button'), key = f.key.value.trim().replace(/^ApiKey\s+/i, ''); btn.disabled = true;
    try {
      if (!/^\S+$/.test(key)) throw fail('Bitte den ganzen Schlüssel einfügen');
      await exchange(key); set(KKEY, key); f.key.value = ''; error = null; pauseUntil = 0;
      window.SportStore.toast('Garmin verbunden, Daten werden geholt'); render();
      if (f.share.checked) await share(key);
      await refresh(true);
    } catch (e) { window.SportStore.toast(e.kind ? e.message : 'Verbindung fehlgeschlagen: ' + e.message); }
    finally { btn.disabled = false; }
  });
  $('#garminout').addEventListener('click', async () => {
    if (get(SKEY) && !await share(null)) return; // sonst käme der Schlüssel aus dem Konto gleich zurück
    set(KKEY, null); set(TKEY, null); error = null; render(); window.SportStore.toast('Garmin getrennt'); });

  document.addEventListener('click', ev => {
    const t = ev.target;
    if (t.closest('.garminsync')) refresh(true);
    if (t.id === 'garminmore') { shown += 15; renderTab(); }
    if (t.closest('.garmingo')) { $('.tabs button[data-view="settings"]').click(); $('#garminhead').scrollIntoView(); }
    if (t.closest('.tabs button[data-view="garmin"], .tabs button[data-view="today"]')) refresh();
    const add = t.closest('[data-garmin-add]');
    if (add) {
      const a = acts().find(x => x.id === add.dataset.garminAdd); if (!a) return;
      const id = window.SportStore.addRun(asEntry(a));
      window.SportStore.toast(`${num(a.m / 1000, 2)} km eingetragen`, () => window.SportStore.removeEntry(id));
    }
  });
  document.addEventListener('click', ev => {
    const id = ev.target.closest('[data-garmin-del]')?.dataset.garminDel, a = id && acts().find(x => x.id === id); if (!a) return;
    window.SportStore.removeEntry('garmin-' + id);
    window.SportStore.toast('Zählt nicht mehr zum Laufziel', () => window.SportStore.addRun(asEntry(a)));
  });
  addEventListener('cloud-ready', autoCount);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); refresh(); } });
  addEventListener('online', () => refresh());
  addEventListener('data-changed', renderTab);

  /* ---------- Schnittstelle für den Cloud-Sync (sync.js) ---------- */
  window.GarminStore = {
    saveKey: null,
    // Freigegebener Schlüssel aus dem Konto (null = dort gelöscht)
    cloudKey(key) {
      const mine = get(KKEY);
      if (key && (!mine || get(SKEY)) && mine !== key) { set(KKEY, key); set(TKEY, null); error = null; pauseUntil = 0; }
      if (key && get(KKEY) === key) set(SKEY, true);
      if (!key && get(SKEY)) { set(KKEY, null); set(TKEY, null); set(SKEY, null); error = null; }
      render(); refresh();
    },
    get months() { return data.months; },
    // Der neuere Stand eines Monats gewinnt (jeder Abruf schließt die Lücke seit dem letzten, ein Monat ist also immer vollständig)
    mergeRemote(list) {
      let changed = false;
      for (const [m, v] of list) if ((v.at || 0) > (data.months[m]?.at || 0)) { data.months[m] = { at: v.at, days: v.days || {}, acts: v.acts || {} }; changed = true; }
      if (changed) { set(DKEY, data); render(); autoCount(); }
    },
  };
  render(); refresh();
})();
