'use strict';
const VERSION = '0.13';

/* ---------- Hilfen ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const pad = n => String(n).padStart(2, '0');
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const todayStr = () => isoDate(new Date());
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dayDiff = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000); // b - a in Tagen
const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return isoDate(d); };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const fmt = (n, dec = 0) => Number(n).toLocaleString('de-DE', { minimumFractionDigits: dec, maximumFractionDigits: dec });
const fmtKm = n => fmt(n, n % 1 === 0 ? 0 : (Math.abs(n * 10 % 1) < 1e-9 ? 1 : 2));
const round2 = n => Math.round(n * 100) / 100;
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const fmtSec = n => { n = Math.round(n); return n < 60 ? `${n} s` : `${Math.floor(n / 60)}:${pad(n % 60)} min`; };
const dayLabel = s => { const d = parseDate(s); return `${WD[d.getDay()]} ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.`; };

/* ---------- Speicher (lokal, sync-fähig) ---------- */
// Jeder Eintrag: { id, date, time, pullups, pushups, squats, lsit, km, note, updatedAt, deleted } (squats = Assisted Pistol Squats, lsit = L-Sit in Sekunden; fehlen bei alten Einträgen)
// updatedAt + deleted erlauben später Last-Write-Wins-Sync mit Firebase.
const KEY = 'sporttracker.v1';
const DEFAULTS = {
  settings: {
    name: 'Januar 2027',
    start: '2027-01-01',
    end: '2027-01-31',
    goals: { pullups: 4650, pushups: 15500, km: 300, squats: 0 }, // squats: kein Ziel mehr (seit 09.12.), nur zählen
    kg: 10, // Zusatzgewicht für Klimmzüge und Liegestütze (0 = Körpergewicht)
    past: [], // abgeschlossene Challenges: { name, start, end, goals, kg }, älteste zuerst
    migr: 5,
    squatsStart: '2026-12-07', // Pistol Squats laufen erst ab hier
    squatsEvery: 2, // Pistol Squats nur jeden n-ten Tag (1 = täglich)
    squatsRhythmFrom: '2026-12-08', // Anker des n-Tage-Rhythmus (davor täglich): 08., 10., 12. …
    lap: 400,
    lsitSet: 0, // L-Sit: Sekunden pro Satz (0 = noch offen, kommt nach Max-Test)
    lsitSets: 0, // L-Sit: Sätze pro Tag (0 = kein Tagessoll)
    squatsPerSet: 0, // Pistol Squats pro Klimmzug-Satz (beide Seiten zusammen), 0 = nicht koppeln
    presets: [[10, 20, 0], [10, 0, 0], [0, 20, 0], [5, 10, 0], [0, 0, 1], [0, 0, 4]],
    updatedAt: 0,
  },
  entries: {},
  synced: {}, // id -> updatedAt, das zuletzt erfolgreich in die Cloud ging ('settings' für Einstellungen)
};

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const d = JSON.parse(raw);
      return { settings: { ...DEFAULTS.settings, migr: 0, ...d.settings, goals: { ...DEFAULTS.settings.goals, ...(d.settings || {}).goals } }, entries: d.entries || {}, synced: d.synced || {} };
    }
  } catch (e) { console.warn('load failed', e); }
  return structuredClone(DEFAULTS);
}
let db = load();
// Einmalig (v0.8): Pistol-Squat-Ziel 15 × 6 pro Tag ab 07.12. und Schnellbutton „6 PS“
if ((db.settings.migr || 0) < 1) {
  const s = db.settings;
  db.settings = { ...s, migr: 1, squatsStart: '2026-12-07', goals: { ...s.goals, squats: 2250 },
    presets: s.presets.some(p => p[3] && !p[0] && !p[1] && !p[2]) ? s.presets : [...s.presets, [0, 0, 0, 6]].slice(0, 12), updatedAt: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {}
}
// Einmalig (v0.9): Pistol Squats nur jeden 2. Tag ab 10.12. → Ziel 1.170 (13 Trainingstage × 90)
if ((db.settings.migr || 0) < 2) {
  const s = db.settings;
  db.settings = { ...s, migr: 2, squatsEvery: 2, squatsRhythmFrom: '2026-12-08', goals: { ...s.goals, squats: 1170 }, updatedAt: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {}
}
// Einmalig (v0.10.1): Pistol Squats ohne Ziel und ohne Kopplung an Klimmzüge, nur zählen
if ((db.settings.migr || 0) < 3) {
  const s = db.settings;
  db.settings = { ...s, migr: 3, squatsPerSet: 0, goals: { ...s.goals, squats: 0 }, updatedAt: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {}
}
// Einmalig (v0.11): Schnellbutton „1 km“ (= 1000 m / Rundenlänge, bei 400 m also 2,5 Runden) hinter den Lauf-Buttons
if ((db.settings.migr || 0) < 4) {
  const s = db.settings, laps = round2(1000 / (s.lap || 400));
  const has = s.presets.some(p => !p[0] && !p[1] && Math.abs((p[2] || 0) - laps) < 1e-6);
  let presets = s.presets;
  if (!has) {
    let at = -1; presets.forEach((p, i) => { if (p[2] && !p[0] && !p[1]) at = i; });
    presets = [...presets]; presets.splice(at + 1 || presets.length, 0, [0, 0, laps]);
  }
  db.settings = { ...s, migr: 4, presets, updatedAt: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {}
}
// Einmalig (v0.13): Challenge 2026 archivieren, Monats-Challenge Januar 2027 mit 10 kg starten.
// updatedAt nur +1, damit ein Gerät mit altem Stand keine neueren Änderungen eines anderen überschreibt.
const challengeOf = s => ({ name: s.name, start: s.start, end: s.end, goals: { ...s.goals }, kg: +s.kg || 0 });
function migrateJanuary() {
  const s = db.settings;
  if ((s.migr || 0) >= 5) return false;
  const D = DEFAULTS.settings;
  const past = (s.past || []).filter(c => c.start !== s.start);
  db.settings = s.end >= D.start ? { ...s, migr: 5, updatedAt: (s.updatedAt || 0) + 1 }
    : { ...s, migr: 5, past: [...past, { ...challengeOf(s), kg: 0 }], name: D.name, start: D.start, end: D.end, kg: D.kg,
      goals: { ...s.goals, pullups: D.goals.pullups, pushups: D.goals.pushups, km: D.goals.km }, updatedAt: (s.updatedAt || 0) + 1 };
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {}
  return true;
}
migrateJanuary();
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch (e) { toast('Speichern fehlgeschlagen: ' + e.message); }
  window.dispatchEvent(new Event('data-changed'));
}
const live = () => Object.values(db.entries).filter(e => !e.deleted);

function addEntry({ pullups = 0, pushups = 0, squats = 0, lsit = 0, km = 0, date, time, note = '' }) {
  const now = new Date();
  const e = {
    id: uid(), date: date || isoDate(now), time: time || hhmm(now),
    pullups: Math.max(0, Math.round(+pullups || 0)), pushups: Math.max(0, Math.round(+pushups || 0)),
    squats: Math.max(0, Math.round(+squats || 0)), lsit: Math.max(0, Math.round(+lsit || 0)), km: Math.max(0, round2(+km || 0)), note: (note || '').trim(), updatedAt: Date.now(), deleted: false,
  };
  if (!e.pullups && !e.pushups && !e.squats && !e.lsit && !e.km) return null;
  db.entries[e.id] = e; persist(); return e;
}
function updateEntry(id, patch) { db.entries[id] = { ...db.entries[id], ...patch, updatedAt: Date.now() }; persist(); }
function deleteEntry(id) { updateEntry(id, { deleted: true }); }

/* ---------- Rechnen ---------- */
const EX = [
  { k: 'pullups', name: 'Klimmzüge', short: 'KZ', c: 'var(--pull)', goal: s => s.goals.pullups, f: n => fmt(n) },
  { k: 'pushups', name: 'Liegestütze', short: 'LS', c: 'var(--push)', goal: s => s.goals.pushups, f: n => fmt(n) },
  { k: 'squats', name: 'Pistol Squats', short: 'PS', c: 'var(--squat)', goal: s => s.goals.squats || 0, f: n => fmt(n) },
  { k: 'lsit', name: 'L-Sit', short: 'L-Sit', c: 'var(--lsit)', goal: s => s.goals.lsit || 0, f: n => fmtSec(n) },
  { k: 'km', name: 'Laufen', short: 'km', c: 'var(--run)', goal: s => s.goals.km, f: n => fmtKm(round2(n)) + ' km' },
];

// Übungsname mit Zusatzgewicht, z. B. „Klimmzüge +10 kg“
const exName = (x, s) => x.name + (+s.kg && (x.k === 'pullups' || x.k === 'pushups') ? ` +${fmtKm(+s.kg)} kg` : '');

// Einträge pro Tag, nur aus dem Zeitraum der Challenge. Zur ältesten Challenge zählt auch alles davor.
function byDay(s) {
  const m = {}, oldest = !(db.settings.past || []).some(c => c.start < s.start);
  for (const e of live()) {
    if (e.date > s.end || (e.date < s.start && !oldest)) continue;
    const d = (m[e.date] ||= { pullups: 0, pushups: 0, squats: 0, lsit: 0, km: 0, n: 0 });
    d.pullups += e.pullups; d.pushups += e.pushups; d.squats += e.squats || 0; d.lsit += e.lsit || 0; d.km += e.km; d.n++;
  }
  return m;
}

// Pistol-Squat-Trainingstag? (ab squatsStart; ab squatsRhythmFrom nur jeden squatsEvery-ten Tag)
function isSquatDay(d, s = db.settings) {
  const st = s.squatsStart && s.squatsStart > s.start ? s.squatsStart : s.start;
  if (d < st || d > s.end) return false;
  const ev = Math.max(1, Math.round(+s.squatsEvery || 1)), rf = s.squatsRhythmFrom || st;
  return d < rf || dayDiff(rf, d) % ev === 0;
}
const nextSquatDay = (from, s = db.settings) => { for (let d = from; d <= s.end; d = addDays(d, 1)) if (isSquatDay(d, s)) return d; return null; };

function stats(s = db.settings) {
  const t = todayStr(), days = byDay(s);
  const totalDays = dayDiff(s.start, s.end) + 1;
  const elapsed = Math.min(Math.max(dayDiff(s.start, t) + 1, 1), totalDays); // inkl. heute
  const leftInclToday = Math.max(dayDiff(t, s.end) + 1, 0);
  const leftAfterToday = Math.max(leftInclToday - 1, 0);
  const out = {};
  for (const x of EX) {
    // Eigener Start (Pistol Squats ab squatsStart), sonst Challenge-Start
    const xs = x.k === 'squats' && s.squatsStart && s.squatsStart > s.start ? s.squatsStart : s.start;
    let totalDays = dayDiff(xs, s.end) + 1;
    let elapsed = Math.min(Math.max(dayDiff(xs, t) + 1, 1), totalDays);
    let lInc = leftInclToday, lAfter = leftAfterToday, rest = false;
    if (x.k === 'squats') { // nur Trainingstage zählen (Rhythmus)
      totalDays = elapsed = lInc = lAfter = 0;
      for (let d = xs; d <= s.end; d = addDays(d, 1)) if (isSquatDay(d, s)) {
        totalDays++; if (d <= t) elapsed++; if (d >= t) lInc++; if (d > t) lAfter++;
      }
      rest = !isSquatDay(t, s); if (rest) lInc = 0;
      totalDays = Math.max(totalDays, 1); elapsed = Math.max(elapsed, 1);
    }
    let total = 0, before = 0;
    for (const [d, v] of Object.entries(days)) { total += v[x.k] || 0; if (d < t) before += v[x.k] || 0; }
    const goal = x.goal(s), today = (days[t] || {})[x.k] || 0;
    const remaining = Math.max(goal - total, 0);
    // Tagessoll für heute: was ab heute Morgen noch fehlte, gleichmäßig verteilt
    const perDayFromToday = lInc ? Math.max(goal - before, 0) / lInc : 0;
    const todayLeft = Math.max(perDayFromToday - today, 0);
    // Ab morgen nötig, wenn heute nichts mehr kommt
    const perDayFromTomorrow = lAfter ? remaining / lAfter : remaining;
    const expected = goal * elapsed / totalDays;   // linearer Sollstand bis Ende heute
    const avg = total / elapsed;
    const projected = avg * totalDays;
    out[x.k] = { goal, total, today, remaining, perDayFromToday, todayLeft, perDayFromTomorrow, expected, avg, projected, pct: goal ? total / goal : 0, rest, next: rest ? nextSquatDay(t, s) : null, nextSoll: rest && lAfter ? remaining / lAfter : 0 };
  }
  return { per: out, totalDays, elapsed, leftInclToday, days };
}

// Pistol Squats an Klimmzüge koppeln: so viele Sätze wie Klimmzug-Sätze, je squatsPerSet Wdh.
function pullSetSize() {
  const from = addDays(todayStr(), -14);
  const v = live().filter(e => e.pullups > 0 && e.date >= from && !/^Altstand|^nachgetragen/.test(e.note || '')).map(e => e.pullups).sort((a, b) => a - b);
  if (v.length) return v[Math.floor(v.length / 2)];
  const pr = db.settings.presets.find(p => p[0] > 0);
  return pr ? pr[0] : 10;
}
function squatPlan(st) {
  const per = +db.settings.squatsPerSet || 0, pu = st.per.pullups;
  if (!per || db.settings.goals.squats || !st.leftInclToday) return null;
  const size = pullSetSize();
  const setsToday = Math.ceil(pu.perDayFromToday / size);
  const soll = setsToday * per, today = st.per.squats.today;
  return { size, per, setsToday, soll, today, left: Math.max(soll - today, 0), toEnd: Math.ceil(Math.max(pu.goal - (pu.total - pu.today), 0) / size) * per };
}

/* ---------- UI: Heute ---------- */
let selectedDay = null; // null = heute
const monthName = d => parseDate(d).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
function startNextMonth() {
  const s = db.settings, t = todayStr(); if (t <= s.end) return;
  const d = parseDate(t);
  db.settings = { ...s, past: [...(s.past || []).filter(c => c.start !== s.start), challengeOf(s)], name: monthName(t),
    start: isoDate(new Date(d.getFullYear(), d.getMonth(), 1)), end: isoDate(new Date(d.getFullYear(), d.getMonth() + 1, 0)), updatedAt: Date.now() };
  if (db.settings.start <= s.end) db.settings.start = addDays(s.end, 1);
  histStart = null; persist(); fillSettings(); toast(`${db.settings.name} gestartet`);
}
let runMode = 'laps';
let extraOpen = false; // Aufklapper „Weitere Übungen“ auf der Übersicht
const MAIN_EX = ['pullups', 'pushups', 'km'];

function renderProgress() {
  const st = stats(), s = db.settings;
  $('#challengename').textContent = s.name;
  const over = todayStr() > s.end;
  $('#nextbox').hidden = !over;
  if (over) $('#nextbox').innerHTML = `<p class="hint">Diese Challenge ist vorbei. Neue Einträge zählen erst wieder, wenn die nächste läuft. Die alte bleibt im Verlauf, die Ziele werden übernommen und sind unter „Mehr“ änderbar.</p>
    <button type="button" class="primary" id="startnext">${monthName(todayStr())} starten</button>`;
  const card = x => {
    const p = st.per[x.k], diff = p.total - p.expected;
    if (!p.goal) {
      const q = x.k === 'squats' ? squatPlan(st) : null;
      if (x.k === 'lsit') {
        const set = +s.lsitSet || 0, sets = +s.lsitSets || 0, soll = set * sets;
        return `<div class="card" style="--c:${x.c}">
      <div class="head"><span class="name">${x.name}</span><span class="nums"><b>${x.f(p.total)}</b> in dieser Challenge</span></div>
      <div class="today-left">${soll ? (p.today >= soll ? `<span class="ok">Heute geschafft</span> · ${x.f(p.today)} gehalten`
          : `Heute noch <b>${x.f(soll - p.today)}</b> <span class="hint">(Soll ${sets} × ${set} s = ${x.f(soll)}, ${x.f(p.today)} gehalten)</span>`)
        : `Heute <b>${x.f(p.today)}</b> <span class="hint">· Satzlänge nach Max-Test in „Mehr“ festlegen</span>`}</div>
    </div>`;
      }
      return `<div class="card" style="--c:${x.c}">
      <div class="head"><span class="name">${x.name}</span><span class="nums"><b>${x.f(p.total)}</b> in dieser Challenge</span></div>
      ${q ? `<div class="today-left">${q.left <= 0 ? `<span class="ok">Heute geschafft</span> · ${fmt(q.today)} gemacht`
          : `Heute noch <b>${fmt(q.left)}</b> <span class="hint">(Soll ${fmt(q.soll)} = ${q.setsToday} KZ-Sätze × ${q.per}, ${fmt(q.today)} gemacht)</span>`}</div>
        <div class="sub"><span class="hint">Satz-Größe KZ: ${q.size} · bis ${dayLabel(s.end)} ca. ${fmt(q.toEnd)}</span></div>`
        : `<div class="today-left">Heute <b>${x.f(p.today)}</b> ${x.k === 'squats' ? '' : '<span class="hint">· noch kein Ziel (in „Mehr“ festlegen)</span>'}</div>`}
    </div>`;
    }
    const ceil = v => x.k === 'km' ? fmtKm(Math.ceil(v * 10) / 10) + ' km' : fmt(Math.ceil(v));
    const done = p.remaining <= 0;
    return `<div class="card" style="--c:${x.c}">
      <div class="head"><span class="name">${exName(x, s)}</span>
        <span class="nums"><b>${x.f(p.total)}</b> / ${x.f(p.goal)}</span></div>
      <div class="bar"><i style="width:${Math.min(p.pct * 100, 100)}%"></i>
        <span class="tick" style="left:${Math.min(p.expected / p.goal * 100, 100)}%" title="Soll heute"></span></div>
      <div class="sub">
        <span>${fmt(p.pct * 100, 1)} %</span>
        <span>Rest <b>${done ? '0' : ceil(p.remaining)}</b></span>
        <span class="${diff >= 0 ? 'ok' : 'behind'}">${diff >= 0 ? '+' : '−'}${ceil(Math.abs(diff))} ggü. Plan</span>
      </div>
      <div class="today-left">${done ? '<span class="ok">Ziel erreicht 🎉</span>'
        : over ? '<span class="behind">Ziel nicht erreicht</span>'
        : p.rest ? `<span class="ok">Heute Pause</span>${p.today ? ` · ${ceil(p.today)} gemacht` : ''}${p.next ? ` <span class="hint">· nächster Tag ${dayLabel(p.next)}, Soll ${ceil(p.nextSoll)}</span>` : ''}`
        : p.todayLeft <= 0 ? `<span class="ok">Heute geschafft</span> · ${ceil(p.today)} gemacht`
        : `Heute noch <b>${ceil(p.todayLeft)}</b> <span class="hint">(Soll ${ceil(p.perDayFromToday)}, ${ceil(p.today)} gemacht)</span>`}</div>
    </div>`;
  };
  // Hauptübungen immer; L-Sit/Pistol Squats nur, wenn heute schon etwas eingetragen ist, sonst eingeklappt
  const shown = EX.filter(x => MAIN_EX.includes(x.k) || st.per[x.k].today > 0), hidden = EX.filter(x => !shown.includes(x));
  $('#progress').innerHTML = shown.map(card).join('')
    + (hidden.length ? `<details class="more-ex"${extraOpen ? ' open' : ''}><summary>Weitere Übungen (${hidden.map(x => x.name).join(', ')})</summary>
      <div class="cards">${hidden.map(card).join('')}</div></details>` : '');
  const d = $('#progress .more-ex'); if (d) d.addEventListener('toggle', () => { extraOpen = d.open; });
}

function presetLabel([pu, ps, laps, sq]) {
  const parts = [];
  if (pu) parts.push(`${pu} KZ`);
  if (ps) parts.push(`${ps} LS`);
  if (sq) parts.push(`${sq} PS`);
  if (laps) {
    const m = laps * db.settings.lap;
    parts.push(!pu && !ps && !sq && Math.abs(m % 1000) < 1e-6 ? `${fmtKm(m / 1000)} km` : `${fmt(laps, laps % 1 ? 1 : 0)} ${laps === 1 ? 'Runde' : 'Runden'}`);
  }
  return parts.join(' + ') || '—';
}
function renderPresets() {
  const lap = db.settings.lap, ls = +db.settings.lsitSet || 0;
  $('#presets').innerHTML = db.settings.presets.map((p, i) =>
    `<button type="button" data-i="${i}">${presetLabel(p)}${p[2] ? `<small>${presetLabel(p).endsWith(' km') ? `${fmt(p[2], p[2] % 1 ? 1 : 0)} Runden` : `${fmtKm(round2(p[2] * lap / 1000))} km`}</small>` : ''}</button>`).join('')
    + (ls ? `<button type="button" data-lsit="${ls}">L-Sit ${ls} s<small>1 Satz</small></button>` : '');
}
$('#presets').addEventListener('click', ev => {
  const l = ev.target.closest('button[data-lsit]');
  if (l) { const e = addEntry({ lsit: +l.dataset.lsit, date: selectedDay || undefined }); if (e) { navigator.vibrate?.(15); toast(`L-Sit ${e.lsit} s gespeichert`, () => deleteEntry(e.id)); } return; }
  const b = ev.target.closest('button[data-i]'); if (!b) return;
  const [pu, ps, laps, sq] = db.settings.presets[+b.dataset.i];
  const e = addEntry({ pullups: pu, pushups: ps, squats: sq || 0, km: laps * db.settings.lap / 1000, date: selectedDay || undefined });
  if (e) { navigator.vibrate?.(15); toast(`${presetLabel(db.settings.presets[+b.dataset.i])} gespeichert`, () => deleteEntry(e.id)); }
});

function entryText(e) {
  const p = [];
  if (e.pullups) p.push(`<b style="color:var(--pull)">${e.pullups}</b> KZ`);
  if (e.pushups) p.push(`<b style="color:var(--push)">${e.pushups}</b> LS`);
  if (e.squats) p.push(`<b style="color:var(--squat)">${e.squats}</b> PS`);
  if (e.lsit) p.push(`<b style="color:var(--lsit)">${fmtSec(e.lsit)}</b> L-Sit`);
  if (e.km) {
    const laps = e.km * 1000 / db.settings.lap;
    p.push(`<b style="color:var(--run)">${fmtKm(e.km)}</b> km` + (Math.abs(laps - Math.round(laps)) < 1e-6 ? ` <em>(${Math.round(laps)} Rd.)</em>` : ''));
  }
  return p.join(' · ') + (e.note ? ` <em>– ${escapeHtml(e.note)}</em>` : '');
}
const escapeHtml = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function renderDay() {
  const d = selectedDay || todayStr();
  const isToday = d === todayStr();
  const kg = d >= db.settings.start && d <= db.settings.end ? +db.settings.kg || 0 : 0;
  $$('#custom [data-kg]').forEach(el => { el.textContent = kg ? `+${fmtKm(kg)} kg` : ''; });
  $('#daytitle').innerHTML = isToday ? 'Heute' : `${dayLabel(d)} <button type="button" id="backtoday">zurück zu heute</button>`;
  const list = live().filter(e => e.date === d).sort((a, b) => b.time.localeCompare(a.time) || b.updatedAt - a.updatedAt);
  const sum = list.reduce((a, e) => (a.pullups += e.pullups, a.pushups += e.pushups, a.squats += e.squats || 0, a.lsit += e.lsit || 0, a.km += e.km, a), { pullups: 0, pushups: 0, squats: 0, lsit: 0, km: 0 });
  $('#daytotals').innerHTML = EX.map(x => `<span class="pill" style="--c:${x.c}"><b>${x.f(sum[x.k])}</b> ${x.k === 'km' ? '' : x.short}</span>`).join('')
    + `<span class="pill">${list.length} ${list.length === 1 ? 'Satz' : 'Sätze'}</span>`;
  $('#daylog').innerHTML = list.length ? list.map(e =>
    `<li><span class="t">${e.time}</span><span class="what">${entryText(e)}</span><button type="button" data-edit="${e.id}">✎</button></li>`).join('')
    : `<li class="empty">${isToday ? 'Noch nichts eingetragen heute.' : 'Keine Einträge an diesem Tag.'}</li>`;
}
document.addEventListener('click', ev => {
  if (ev.target.id === 'startnext') startNextMonth();
  if (ev.target.id === 'backtoday') { selectedDay = null; $('#custom [name=date]').value = ''; renderAll(); }
  const ed = ev.target.closest('[data-edit]'); if (ed) openEdit(ed.dataset.edit);
});

/* Eigener Satz */
const form = $('#custom');
$$('.stepper', form).forEach(st => st.addEventListener('click', ev => {
  const b = ev.target.closest('button[data-d]'); if (!b) return;
  const inp = $('input', st), step = +b.dataset.d; // ±1 in der gewählten Einheit (Runde bzw. km)
  inp.value = Math.max(0, round2((+inp.value || 0) + step));
  updateRunHint();
}));
$('#runmode').addEventListener('click', ev => {
  const b = ev.target.closest('button[data-mode]'); if (!b) return;
  runMode = b.dataset.mode;
  $$('#runmode button').forEach(x => x.classList.toggle('on', x === b));
  form.run.value = 0; updateRunHint();
});
form.run.addEventListener('input', updateRunHint);
function updateRunHint() {
  const v = +form.run.value || 0;
  $('#runhint').textContent = runMode === 'laps'
    ? (v ? `= ${fmtKm(round2(v * db.settings.lap / 1000))} km (${db.settings.lap}-m-Runden)` : `Runden à ${db.settings.lap} m`)
    : (v ? `≈ ${fmt(v * 1000 / db.settings.lap, 1)} Runden` : 'Kilometer direkt');
}
form.addEventListener('submit', ev => {
  ev.preventDefault();
  const v = +form.run.value || 0;
  const km = runMode === 'laps' ? v * db.settings.lap / 1000 : v;
  const e = addEntry({ pullups: form.pullups.value, pushups: form.pushups.value, squats: form.squats.value, lsit: form.lsit.value, km,
    date: form.date.value || selectedDay || undefined, time: form.time.value || undefined, note: form.note.value });
  if (!e) { toast('Erst etwas eintragen 🙂'); return; }
  if (form.date.value && form.date.value !== todayStr()) selectedDay = form.date.value;
  form.pullups.value = form.pushups.value = form.squats.value = form.lsit.value = form.run.value = 0; form.note.value = ''; form.time.value = '';
  updateRunHint(); navigator.vibrate?.(15);
  toast('Satz gespeichert', () => deleteEntry(e.id));
});
form.date.addEventListener('change', () => { selectedDay = form.date.value && form.date.value !== todayStr() ? form.date.value : null; renderDay(); renderPresetsHint(); });
function renderPresetsHint() {
  $$('#presets button').forEach(b => b.title = selectedDay ? `wird für ${dayLabel(selectedDay)} eingetragen` : '');
}

/* Bearbeiten */
const dlg = $('#edit'), ef = $('#editform');
let editId = null;
function openEdit(id) {
  const e = db.entries[id]; if (!e) return; editId = id;
  ef.pullups.value = e.pullups; ef.pushups.value = e.pushups; ef.squats.value = e.squats || 0; ef.lsit.value = e.lsit || 0; ef.km.value = e.km; ef.note.value = e.note || '';
  ef.date.value = e.date; ef.time.value = e.time;
  dlg.showModal();
}
dlg.addEventListener('close', () => {
  if (!editId) return;
  if (dlg.returnValue === 'delete') { const id = editId; deleteEntry(id); toast('Eintrag gelöscht', () => updateEntry(id, { deleted: false })); }
  if (dlg.returnValue === 'save') updateEntry(editId, {
    pullups: Math.max(0, Math.round(+ef.pullups.value || 0)), pushups: Math.max(0, Math.round(+ef.pushups.value || 0)),
    squats: Math.max(0, Math.round(+ef.squats.value || 0)), lsit: Math.max(0, Math.round(+ef.lsit.value || 0)), km: Math.max(0, round2(+ef.km.value || 0)), note: ef.note.value.trim(), date: ef.date.value || db.entries[editId].date, time: ef.time.value || db.entries[editId].time,
  });
  editId = null;
});

/* ---------- UI: Plan ---------- */
function renderPlan() {
  const st = stats(), s = db.settings;
  const endLabel = dayLabel(s.end);
  $('#plan').innerHTML = `
    <h2>${escapeHtml(s.name)}</h2>
    <div class="card"><div class="stat">
      <div><small>Tag</small><b>${st.elapsed} / ${st.totalDays}</b></div>
      <div><small>Tage übrig (inkl. heute)</small><b>${st.leftInclToday}</b></div>
      <div><small>Ende</small><b>${endLabel}</b></div>
    </div></div>
    <h2>Was du pro Tag brauchst</h2>
    <div class="plan-grid">${EX.filter(x => x.goal(s)).map(x => {
      const p = st.per[x.k];
      const r = v => x.k === 'km' ? fmtKm(Math.ceil(v * 10) / 10) : fmt(Math.ceil(v));
      const reach = p.projected >= p.goal;
      return `<div class="card" style="--c:${x.c}">
        <div class="head"><span class="name">${exName(x, s)}</span><span class="nums">${x.f(p.total)} / ${x.f(p.goal)}</span></div>
        <div class="stat">
          <div><small>Soll pro Tag ab heute</small><b>${r(p.perDayFromToday)}</b></div>
          <div><small>ab morgen, falls heute nichts mehr</small><b>${r(p.perDayFromTomorrow)}</b></div>
          <div><small>Dein Schnitt bisher</small><b>${r(p.avg)}</b></div>
        </div>
        <p class="hint">Mit deinem Schnitt kommst du bis ${endLabel} auf <b class="${reach ? 'ok' : 'behind'}">${x.f(Math.round(p.projected * (x.k === 'km' ? 10 : 1)) / (x.k === 'km' ? 10 : 1))}</b>${reach ? ' – Ziel wird erreicht.' : ` – es fehlen ${r(p.goal - p.projected)}.`}
        ${x.k === 'km' ? ` Pro Tag ab heute sind das ${fmt(Math.ceil(p.perDayFromToday * 1000 / s.lap))} Runden à ${s.lap} m.` : ''}</p>
      </div>`;
    }).join('')}</div>`;
}

/* ---------- UI: Verlauf ---------- */
let histStart = null; // Startdatum der im Verlauf gezeigten Challenge, null = aktuelle
function renderHistory() {
  const past = db.settings.past || [], old = past.find(c => c.start === histStart);
  const s = old ? { ...db.settings, ...old } : db.settings, st = stats(s), t = todayStr();
  $('#histsel').hidden = !past.length;
  $('#histsel').innerHTML = [db.settings, ...[...past].reverse()].map((c, i) =>
    `<button type="button" data-start="${i ? c.start : ''}" class="${(i ? c.start === old?.start : !old) ? 'on' : ''}">${escapeHtml(c.name)}</button>`).join('');
  $('#histsum').innerHTML = old ? EX.filter(x => x.goal(s)).map(x => { const p = st.per[x.k];
    return `<div class="card" style="--c:${x.c}"><div class="head"><span class="name">${exName(x, s)}</span><span class="nums"><b>${x.f(p.total)}</b> / ${x.f(p.goal)}</span></div>
      <div class="today-left"><span class="${p.total >= p.goal ? 'ok' : 'behind'}">${p.total >= p.goal ? 'Ziel erreicht 🎉' : `${fmt(p.pct * 100, 1)} % geschafft`}</span> <span class="hint">· Schnitt ${x.f(x.k === 'km' ? p.avg : Math.round(p.avg))} pro Tag</span></div></div>`; }).join('') : '';
  const first = Object.keys(st.days).sort()[0];
  const from = first && first < s.start ? first : s.start;
  const to = t < s.end ? t : s.end;
  const rows = [];
  for (let d = to; d >= from; d = addDays(d, -1)) rows.push(d);

  // Diagramm: kumulativer Fortschritt in % pro Übung + Sollkurve
  const W = 600, H = 220, P = 28;
  const total = st.totalDays;
  const xOf = d => P + (W - P - 8) * Math.min(Math.max(dayDiff(s.start, d), 0), total - 1) / Math.max(total - 1, 1);
  const yOf = pct => H - P - (H - P - 10) * Math.min(pct, 1.1) / 1.1;
  let lines = '';
  for (const x of EX.filter(x => x.goal(s))) {
    let cum = 0; const pts = [];
    const pre = Object.entries(st.days).filter(([d]) => d < s.start).reduce((a, [, v]) => a + v[x.k], 0);
    cum = pre;
    for (let d = s.start; d <= to; d = addDays(d, 1)) { cum += (st.days[d] || {})[x.k] || 0; pts.push(`${xOf(d).toFixed(1)},${yOf(cum / x.goal(s)).toFixed(1)}`); }
    if (pts.length) lines += `<polyline fill="none" stroke="${x.c}" stroke-width="2.5" stroke-linejoin="round" points="${pts.join(' ')}"/>`;
  }
  const grid = [0, .25, .5, .75, 1].map(p => `<line x1="${P}" x2="${W - 8}" y1="${yOf(p)}" y2="${yOf(p)}" stroke="var(--line)"/><text x="${P - 4}" y="${yOf(p) + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${p * 100}%</text>`).join('');
  const ideal = `<line x1="${xOf(s.start)}" y1="${yOf(1 / total)}" x2="${xOf(s.end)}" y2="${yOf(1)}" stroke="var(--muted)" stroke-dasharray="4 4"/>`;
  const today = old ? '' : `<line x1="${xOf(t)}" x2="${xOf(t)}" y1="10" y2="${H - P}" stroke="var(--muted)" stroke-width="1" opacity=".5"/>`;
  const axis = `<text x="${P}" y="${H - 8}" font-size="10" fill="var(--muted)">${dayLabel(s.start)}</text><text x="${W - 8}" y="${H - 8}" font-size="10" text-anchor="end" fill="var(--muted)">${dayLabel(s.end)}</text>`;
  $('#chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Fortschritt in Prozent">${grid}${ideal}${today}${lines}${axis}</svg>
    <div class="legend">${EX.filter(x => x.goal(s)).map(x => `<span style="--c:${x.c}">${exName(x, s)}</span>`).join('')}<span style="--c:transparent;border-bottom:1px dashed var(--muted)">Plan</span></div>`;

  $('#history').innerHTML = `<table><thead><tr><th>Tag</th><th>KZ</th><th>LS</th><th>PS</th><th>L-Sit</th><th>km</th><th>Sätze</th></tr></thead><tbody>
    ${rows.map(d => { const v = st.days[d] || { pullups: 0, pushups: 0, squats: 0, lsit: 0, km: 0, n: 0 };
      return `<tr class="click${d === t ? ' today' : ''}" data-day="${d}"><td>${dayLabel(d)}</td><td>${fmt(v.pullups)}</td><td>${fmt(v.pushups)}</td><td>${fmt(v.squats)}</td><td>${v.lsit ? fmt(v.lsit) + ' s' : '0'}</td><td>${fmtKm(round2(v.km))}</td><td>${v.n}</td></tr>`; }).join('')}
    </tbody></table><p class="hint">Tipp: Tag antippen, um seine Sätze zu sehen, zu bearbeiten oder nachzutragen.</p>`;
}
$('#histsel').addEventListener('click', ev => {
  const b = ev.target.closest('button[data-start]'); if (!b) return;
  histStart = b.dataset.start || null; renderHistory();
});
$('#history').addEventListener('click', ev => {
  const tr = ev.target.closest('tr[data-day]'); if (!tr) return;
  const d = tr.dataset.day;
  selectedDay = d === todayStr() ? null : d;
  $('#custom [name=date]').value = selectedDay || '';
  if (selectedDay) $('details.when').open = true;
  show('today'); renderAll();
  $('#daytitle').scrollIntoView({ behavior: 'smooth' });
});

/* ---------- UI: Einstellungen ---------- */
const sf = $('#settings');
function fillSettings() {
  const s = db.settings;
  sf.name.value = s.name; sf.start.value = s.start; sf.end.value = s.end;
  sf.g_pullups.value = s.goals.pullups; sf.g_pushups.value = s.goals.pushups; sf.g_km.value = s.goals.km; sf.g_squats.value = s.goals.squats || ''; sf.squatsPerSet.value = s.squatsPerSet ?? 0; sf.squatsEvery.value = s.squatsEvery || 1; sf.lap.value = s.lap; sf.kg.value = +s.kg || ''; sf.lsitSet.value = s.lsitSet || ''; sf.lsitSets.value = s.lsitSets || '';
  sf.presets.value = s.presets.map(p => p.join(',')).join('\n');
  $('#ver').textContent = VERSION;
}
sf.addEventListener('submit', ev => {
  ev.preventDefault();
  const presets = sf.presets.value.split('\n').map(l => l.split(/[,;\s]+/).filter(Boolean).map(Number))
    .filter(p => p.length && p.every(n => n >= 0 && Number.isFinite(n))).map(p => [Math.round(p[0] || 0), Math.round(p[1] || 0), +(p[2] || 0), Math.round(p[3] || 0)])
    .map(p => p[3] ? p : p.slice(0, 3)).filter(p => p[0] || p[1] || p[2] || p[3]).slice(0, 12);
  if (!sf.start.value || !sf.end.value || sf.end.value < sf.start.value) { toast('Start/Ende prüfen'); return; }
  db.settings = { ...db.settings, name: sf.name.value.trim() || 'Challenge', start: sf.start.value, end: sf.end.value,
    goals: { pullups: +sf.g_pullups.value || 0, pushups: +sf.g_pushups.value || 0, km: +sf.g_km.value || 0, squats: Math.max(0, Math.round(+sf.g_squats.value || 0)), lsit: db.settings.goals.lsit || 0 },
    squatsPerSet: Math.max(0, Math.round(+sf.squatsPerSet.value || 0)),
    squatsEvery: Math.max(1, Math.round(+sf.squatsEvery.value || 1)),
    lsitSet: Math.max(0, Math.round(+sf.lsitSet.value || 0)), lsitSets: Math.max(0, Math.round(+sf.lsitSets.value || 0)),
    kg: Math.max(0, +sf.kg.value || 0), lap: Math.max(50, +sf.lap.value || 400), presets: presets.length ? presets : DEFAULTS.settings.presets, updatedAt: Date.now() };
  persist(); fillSettings(); toast('Einstellungen gespeichert');
});
/* Alten Gesamtstand gleichmäßig auf Tage verteilen (ganze Zahlen, km auf 0,1 genau; Summen stimmen exakt) */
const SPREAD_NOTE = 'Altstand (verteilt)';
function splitEven(total, n) { const base = Math.floor(total / n), rest = total - base * n; return Array.from({ length: n }, (_, i) => base + (i < rest ? 1 : 0)); }
function spreadTotals({ pullups, pushups, km, from, to }) {
  const days = []; for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  if (!days.length) return 0;
  const pu = splitEven(Math.round(pullups), days.length), ps = splitEven(Math.round(pushups), days.length), k = splitEven(Math.round(km * 10), days.length);
  const now = Date.now();
  for (const e of Object.values(db.entries)) if (!e.deleted && e.note === SPREAD_NOTE) db.entries[e.id] = { ...e, deleted: true, updatedAt: now };
  days.forEach((d, i) => {
    if (!pu[i] && !ps[i] && !k[i]) return;
    const id = uid();
    db.entries[id] = { id, date: d, time: '00:00', pullups: pu[i], pushups: ps[i], km: k[i] / 10, note: SPREAD_NOTE, updatedAt: now, deleted: false };
  });
  persist(); return days.length;
}
const sp = $('#spread');
function firstTrackedDay() {
  const d = live().filter(e => !/^Altstand|^nachgetragen/.test(e.note || '')).map(e => e.date).sort()[0];
  return d || todayStr();
}
function fillSpread() {
  sp.from.value = (db.settings.past || [])[0]?.start || db.settings.start;
  sp.to.value = addDays(firstTrackedDay(), -1);
  const m = location.hash.match(/altstand=([\d.]+),([\d.]+),([\d.]+)/);
  if (m) { sp.pullups.value = m[1]; sp.pushups.value = m[2]; sp.km.value = m[3]; }
  spreadHint();
}
function spreadHint() {
  const n = sp.from.value && sp.to.value && sp.to.value >= sp.from.value ? dayDiff(sp.from.value, sp.to.value) + 1 : 0;
  $('#spreadhint').textContent = n ? `${n} Tage (${dayLabel(sp.from.value)} bis ${dayLabel(sp.to.value)}): pro Tag ca. ${fmt(+sp.pullups.value / n, 0)} KZ, ${fmt(+sp.pushups.value / n, 0)} LS, ${fmt(+sp.km.value / n, 1)} km` : 'Zeitraum prüfen';
}
sp.addEventListener('input', spreadHint);
sp.addEventListener('submit', ev => {
  ev.preventDefault();
  if (!sp.from.value || !sp.to.value || sp.to.value < sp.from.value) { toast('Zeitraum prüfen'); return; }
  const n = spreadTotals({ pullups: +sp.pullups.value || 0, pushups: +sp.pushups.value || 0, km: +sp.km.value || 0, from: sp.from.value, to: sp.to.value });
  toast(`Auf ${n} Tage verteilt`);
  if (location.hash.includes('altstand=')) history.replaceState(null, '', location.pathname);
});
fillSpread();
if (location.hash.includes('altstand=')) setTimeout(() => { show('settings'); sp.scrollIntoView({ block: 'center' }); }, 50);

const bf = $('#backfill');
bf.date.value = addDays(todayStr(), -1);
bf.addEventListener('submit', ev => {
  ev.preventDefault();
  const e = addEntry({ pullups: bf.pullups.value, pushups: bf.pushups.value, km: bf.km.value, date: bf.date.value, time: '23:59', note: 'nachgetragen' });
  if (!e) { toast('Erst Werte eintragen'); return; }
  toast(`${dayLabel(bf.date.value)} nachgetragen`, () => deleteEntry(e.id));
  bf.pullups.value = bf.pushups.value = bf.km.value = 0;
  bf.date.value = addDays(bf.date.value, -1);
});
$('#export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `sport-backup-${todayStr()}.json` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$('#import').addEventListener('change', async ev => {
  const f = ev.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!d.entries || !d.settings) throw new Error('Kein gültiges Backup');
    let n = 0;
    for (const [id, e] of Object.entries(d.entries)) {
      const cur = db.entries[id];
      if (!cur || (e.updatedAt || 0) > (cur.updatedAt || 0)) { db.entries[id] = e; n++; }
    }
    if ((d.settings.updatedAt || 0) > (db.settings.updatedAt || 0)) db.settings = { ...db.settings, ...d.settings };
    persist(); fillSettings(); toast(`${n} Einträge übernommen`);
  } catch (e) { toast('Import fehlgeschlagen: ' + e.message); }
  ev.target.value = '';
});

/* ---------- Navigation, Toast, Netz ---------- */
function show(view) {
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  try { sessionStorage.setItem('view', view); } catch {}
  window.scrollTo(0, 0);
}
$$('.tabs button').forEach(b => b.addEventListener('click', () => { show(b.dataset.view); renderAll(); }));

let toastTimer;
function toast(msg, undo) {
  const t = $('#toast'); clearTimeout(toastTimer);
  t.innerHTML = ''; t.append(msg);
  if (undo) { const b = document.createElement('button'); b.textContent = 'Rückgängig'; b.onclick = () => { undo(); t.hidden = true; }; t.append(b); }
  t.hidden = false; toastTimer = setTimeout(() => t.hidden = true, undo ? 5000 : 2500);
}
function net() { $('#net').className = 'net ' + (navigator.onLine ? 'on' : 'off'); }
addEventListener('online', net); addEventListener('offline', net);

function renderAll() { renderProgress(); renderPresets(); renderPresetsHint(); renderDay(); renderPlan(); renderHistory(); }
addEventListener('data-changed', renderAll);
addEventListener('storage', ev => { if (ev.key === KEY) { db = load(); renderAll(); } });
// Tageswechsel / Rückkehr in die App
document.addEventListener('visibilitychange', () => { if (!document.hidden) renderAll(); });

async function storageInfo() {
  let txt = `${live().length} Einträge lokal gespeichert.`;
  try {
    if (navigator.storage?.persist) { const p = await navigator.storage.persist(); txt += p ? ' Speicher ist dauerhaft geschützt.' : ''; }
  } catch {}
  $('#storageinfo').textContent = txt;
}

/* ---------- Schnittstelle für den Cloud-Sync (sync.js) ---------- */
window.SportStore = {
  get db() { return db; },
  // Änderungen aus der Cloud übernehmen (Last-Write-Wins über updatedAt)
  mergeRemote({ entries = [], settings = null }) {
    let changed = false;
    for (const r of entries) {
      const cur = db.entries[r.id];
      if (!cur || (r.updatedAt || 0) > (cur.updatedAt || 0)) { db.entries[r.id] = r; changed = true; }
      if (db.entries[r.id].updatedAt === r.updatedAt) db.synced[r.id] = r.updatedAt;
    }
    if (settings && (settings.updatedAt || 0) > (db.settings.updatedAt || 0)) {
      db.settings = { ...db.settings, ...settings, goals: { ...db.settings.goals, ...settings.goals } }; changed = true; migrateJanuary(); fillSettings();
    }
    if (settings && settings.updatedAt === db.settings.updatedAt) db.synced.settings = settings.updatedAt;
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {}
    if (changed) window.dispatchEvent(new Event('data-changed'));
  },
  pending() {
    const list = Object.values(db.entries).filter(e => db.synced[e.id] !== e.updatedAt);
    const settings = db.synced.settings !== db.settings.updatedAt ? db.settings : null;
    return { entries: list, settings };
  },
  markSynced(ids, settingsTs) {
    for (const [id, ts] of ids) db.synced[id] = ts;
    if (settingsTs != null) db.synced.settings = settingsTs;
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {}
  },
  toast: (...a) => toast(...a),
  // Lauf mit fester id eintragen (Garmin), damit derselbe Lauf nie doppelt zählt
  addRun({ id, date, time, km, note }) {
    db.entries[id] = { id, date, time, pullups: 0, pushups: 0, squats: 0, lsit: 0, km: round2(km), note, updatedAt: Date.now(), deleted: false };
    persist(); return id;
  },
  removeEntry: id => deleteEntry(id),
};

/* ---------- Start ---------- */
fillSettings(); updateRunHint(); net(); renderAll(); storageInfo();
try { const v = sessionStorage.getItem('view'); if (v) show(v); } catch {}
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
}
