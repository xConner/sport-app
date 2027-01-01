'use strict';
// Essen per Text in Yazio eintragen: Text zerlegen -> Produkte in Yazio suchen -> Vorschau -> eintragen.
// Ohne KI und ohne Zusatzdienst. Korrigierte Produkte und Stückgewichte merkt sich die App auf diesem Gerät.
window.FoodText = (() => {
  const WORDS = { ein: 1, eine: 1, einen: 1, einem: 1, einer: 1, halbe: .5, halber: .5, halben: .5, halbes: .5, anderthalb: 1.5, zwei: 2, drei: 3, vier: 4, 'fünf': 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10 };
  // Einheit -> [Basis-Faktor] für g/ml oder [Yazio-Portionsname, geschätzte g/ml falls Yazio keine Angabe hat]
  const UNITS = [
    [/^(g|gr|gramm)$/, { f: 1 }], [/^(kg|kilo|kilogramm)$/, { f: 1000 }], [/^(ml|milliliter)$/, { f: 1 }], [/^(cl)$/, { f: 10 }], [/^(l|liter)$/, { f: 1000 }],
    [/^(el|esslöffel)$/, { s: 'tablespoon', d: 15 }], [/^(tl|teelöffel)$/, { s: 'teaspoon', d: 5 }],
    [/^scheiben?$/, { s: 'slice', d: 40 }], [/^(stück|stücke|stk\.?|st\.)$/, { s: 'piece' }], [/^tassen?$/, { s: 'cup', d: 200 }], [/^becher$/, { s: 'beaker', d: 200 }],
    [/^(glas|gläser)$/, { s: 'glass', d: 200 }], [/^(portion|portionen|teller)$/, { s: 'portion' }], [/^riegel$/, { s: 'bar', keep: true }],
    [/^(packung|packungen|pck\.?|tüten?)$/, { s: 'package' }], [/^dosen?$/, { s: 'can', d: 330 }], [/^flaschen?$/, { s: 'bottle', d: 500 }],
  ];
  const unitOf = w => { const u = UNITS.find(([re]) => re.test((w || '').toLowerCase())); return u ? u[1] : null; };
  const num = s => { const f = s.match(/^(\d+)\/(\d+)$/); if (f) return f[2] > 0 ? f[1] / f[2] : NaN; return s === '½' ? .5 : parseFloat(s.replace(',', '.')); };
  const N = '(?:\\d+\\/\\d+|\\d+(?:[.,]\\d+)?|½)';

  function meal(text) {
    const t = text.toLowerCase();
    if (/frühstück|heute morgen|heute früh/.test(t)) return 'breakfast';
    if (/mittag/.test(t)) return 'lunch';
    if (/abendessen|abendbrot|heute abend/.test(t)) return 'dinner';
    if (/snack|zwischendurch/.test(t)) return 'snack';
    return null;
  }
  function item(raw) {
    let s = raw.trim().replace(/[.!?;:]+$/, '').replace(/^(und|dazu|danach|noch|sowie|plus)\s+/i, '').trim();
    if (!s) return null;
    const out = { q: '', n: null, unit: null, kcal: null };
    s = s.replace(new RegExp(`\\(?\\b(?:ca\\.?\\s*|etwa\\s+)?(\\d+(?:[.,]\\d+)?)\\s*(?:kcal|kalorien)\\b\\)?`, 'i'), (_, k) => { out.kcal = num(k); return ' '; }).trim();
    s = s.replace(/^(ca\.?|etwa|ungefähr|circa|so)\s+/i, '');
    let m = s.match(new RegExp(`^(${N})\\s*(?:[x×]\\s*)?(.*)$`, 'i'));
    if (m) { out.n = num(m[1]); s = m[2].trim(); }
    else {
      const w = s.split(/\s+/), a = WORDS[w[0].toLowerCase()];
      if (a != null && w.length > 1) { out.n = a; w.shift(); const b = WORDS[w[0].toLowerCase()]; if (a === 1 && b === .5 && w.length > 1) { out.n = .5; w.shift(); } s = w.join(' '); }
    }
    if (out.n != null) {
      const w = s.split(/\s+/), u = unitOf(w[0]);
      if (u && w.length > 1) { out.unit = u; if (!u.keep) w.shift(); s = w.join(' ').replace(/^(von|vom)\s+((dem|der|den)\s+)?/i, ''); }
    } else {
      // Menge hinten: "Skyr 300 g", "Skyr (300g)"
      m = s.match(new RegExp(`^(.+?)[\\s(]+(${N})\\s*([a-zäöü.]+)\\)?$`, 'i'));
      if (m && unitOf(m[3])) { out.n = num(m[2]); out.unit = unitOf(m[3]); s = m[1]; }
    }
    out.q = s.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!(out.n > 0)) out.n = null;
    return /[a-zäöüß]/i.test(out.q) ? out : null;
  }
  function parse(text) {
    const t = text.replace(/\b(also|und)?\s*ich\s+(habe|hab|hatte)\b/gi, ' ')
      .replace(/\b(zum|als|fürs?|beim)\s+(frühstück|mittagessen|mittag|abendessen|abendbrot|snack)\b/gi, ' ')
      .replace(/\b(heute\s+(morgen|früh|mittag|abend)|heute|gerade|eben|jetzt|gegessen|getrunken|gefrühstückt|zwischendurch)\b/gi, ' ')
      .replace(/^\s*(frühstück|mittagessen|mittag|abendessen|abendbrot|snack)\s*:/i, ' ');
    const items = t.split(/\n|;|\+|,(?!\d)|\s+und\s+(?!co\b)|\s+(?:dazu|sowie)\s+/i).map(item).filter(Boolean);
    return { meal: meal(text), items };
  }
  return { parse };
})();

(() => {
  const Y = window.Yazio, box = document.querySelector('#yazioadd'); if (!Y || !box) return;
  const LKEY = 'sporttracker.yazio.learned';
  const MEALS = { breakfast: 'Frühstück', lunch: 'Mittag', dinner: 'Abend', snack: 'Snack' };
  const PIECE = ['piece', 'each', 'whole', 'egg', 'fruit', 'bar'];
  const SAME = { piece: PIECE, portion: ['portion', 'plate'], cup: ['cup', 'beaker'], beaker: ['beaker', 'cup'] };
  const SIZE = { small: 'klein', medium: 'mittel', regular: '', large: 'groß', extralarge: 'sehr groß' };
  // Yazio hängt Größen an: "fruit.regular", "slice.medium"
  const kind = s => String(s.serving).split('.')[0];
  const servName = s => { const [k, z] = String(s.serving).split('.'); return [SERV[k] || k, z ? SIZE[z] ?? z : ''].filter(Boolean).join(' '); };
  const SERV = { whole: 'Stück', egg: 'Ei', fruit: 'Frucht', beaker: 'Becher', plate: 'Teller', handful: 'Handvoll', scoop: 'Messlöffel', bar: 'Riegel', bottle: 'Flasche', can: 'Dose', cup: 'Tasse', each: 'Stück', glass: 'Glas', package: 'Packung', piece: 'Stück', portion: 'Portion', slice: 'Scheibe', tablespoon: 'EL', tablet: 'Tablette', teaspoon: 'TL' };
  const $ = s => box.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => Math.round(n).toLocaleString('de-DE');
  const pad = n => String(n).padStart(2, '0');
  const r1 = n => Math.round(n * 10) / 10;
  const toast = (m, u) => window.SportStore?.toast(m, u);
  const learned = () => { try { return JSON.parse(localStorage.getItem(LKEY)) || {}; } catch { return {}; } };
  const key = q => q.toLowerCase();
  const nowMeal = () => { const h = new Date().getHours() + new Date().getMinutes() / 60; return h < 11 ? 'breakfast' : h < 15 ? 'lunch' : h < 17.5 ? 'snack' : 'dinner'; };
  const uuid = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));

  let rows = null, meal = null, busy = false;

  const prod = r => r.sel >= 0 ? r.results[r.sel] : null;
  const grams = r => r.serv ? r.qty * r.serv.amount : r.qty;
  const kcal = r => { const p = prod(r); return p ? grams(r) * (p.nutrients['energy.energy'] || 0) : (r.kcal || 0); };
  const protein = r => { const p = prod(r); return p ? grams(r) * (p.nutrients['nutrient.protein'] || 0) : 0; };
  const valid = r => prod(r) ? grams(r) > 0 : r.kcal > 0;

  async function choose(r, i, keepAmount) {
    r.sel = i; r.servings = []; const p = prod(r); if (!p) return;
    const seq = r.seq = (r.seq || 0) + 1;
    try { const d = await Y.api('/products/' + encodeURIComponent(p.product_id)); if (r.seq !== seq) return; r.servings = (d.servings || []).filter(s => s.amount > 0); } catch (e) { if (r.seq !== seq) return; console.warn('yazio', e); }
    if (!keepAmount) amount(r, p);
  }
  // Menge aus dem Text auf das Produkt übertragen; r.est = Hinweis, dass die Menge nur geschätzt ist
  function amount(r, p) {
    const n = r.n ?? 1, u = r.unit, find = (...ks) => { for (const k of ks) { const c = r.servings.filter(x => kind(x) === k); if (c.length) return c.find(x => !/\.(small|large|extralarge)/.test(x.serving)) || c[0]; } };
    r.serv = null; r.est = false;
    if (u?.f) { r.qty = r.n * u.f; return; }
    const l = learned()[key(r.q)];
    if (!u && l?.each > 0 && l.id === p.product_id) { r.qty = r1(n * l.each); return; }
    const s = u ? find(...(SAME[u.s] || [u.s])) : find(...PIECE, 'portion', 'plate', 'slice', 'glass', 'cup', 'beaker', 'can', 'bottle', 'package');
    if (s) { r.serv = s; r.qty = n; r.est = r.n == null; return; }
    r.est = true;
    r.qty = r1(n * (u?.d || (p.serving && !/^(g|ml|gram|milliliter|tablespoon|teaspoon)\b/i.test(p.serving) && p.amount > 0 && p.serving_quantity > 0 ? p.amount / p.serving_quantity : 100)));
  }

  async function search(text) {
    const res = window.FoodText.parse(text);
    if (!res.items.length) { toast('Schreib z. B.: 300 g Skyr, 2 Laugenstangen'); return; }
    if (res.meal) meal = res.meal;
    busy = true; render();
    try {
      rows = await Promise.all(res.items.slice(0, 15).map(async it => {
        const r = { ...it, id: uuid(), results: [], servings: [], sel: -1, serv: null, qty: 0, est: false };
        if (it.kcal > 0) return r; // "Mensa Curry 750 kcal": nur kcal eintragen, keine Suche
        const list = await Y.api('/products/search?' + new URLSearchParams({ query: it.q, sex: 'male', countries: 'DE', locales: 'de_DE' }));
        r.results = (Array.isArray(list) ? list : []).filter(p => p.product_id && p.nutrients).slice(0, 12);
        const l = learned()[key(it.q)];
        if (l?.p) r.results = [l.p, ...r.results.filter(p => p.product_id !== l.p.product_id)];
        if (r.results.length) await choose(r, 0);
        return r;
      }));
    } catch (e) { rows = null; toast('Suche fehlgeschlagen: ' + e.message); }
    busy = false; render();
  }

  function remember() {
    const l = learned();
    for (const r of rows) {
      const p = prod(r); if (!p) continue;
      // Stückgewicht nur merken, wenn ohne Einheit eingegeben ("2 Laugenstangen")
      l[key(r.q)] = { id: p.product_id, p, each: !r.unit ? grams(r) / (r.n ?? 1) : l[key(r.q)]?.id === p.product_id ? l[key(r.q)].each : 0, t: Date.now() };
    }
    const keep = Object.entries(l).sort((a, b) => b[1].t - a[1].t).slice(0, 200);
    try { localStorage.setItem(LKEY, JSON.stringify(Object.fromEntries(keep))); } catch {}
  }

  async function save() {
    if (busy || !rows?.length || !rows.every(valid)) return;
    const d = new Date(), date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    const body = { products: [], simple_products: [], recipe_portions: [] };
    for (const r of rows) {
      const p = prod(r), base = { id: r.id, date, daytime: meal };
      if (p) body.products.push({ ...base, product_id: p.product_id, amount: r1(grams(r)), serving: r.serv ? r.serv.serving : null, serving_quantity: r.serv ? r.qty : null });
      else body.simple_products.push({ ...base, name: r.q, nutrients: { 'energy.energy': r.kcal } });
    }
    busy = true; render();
    try {
      await Y.send('POST', '/user/consumed-items', body);
      const ids = rows.map(r => r.id), sum = rows.reduce((a, r) => a + kcal(r), 0);
      remember(); rows = null; meal = null; $('textarea').value = '';
      toast(`${fmt(sum)} kcal in Yazio eingetragen`, async () => {
        try { await Y.send('DELETE', '/user/consumed-items', ids); toast('In Yazio wieder gelöscht'); } catch (e) { toast('Löschen fehlgeschlagen, bitte in Yazio prüfen'); }
        Y.refresh();
      });
      Y.refresh();
    } catch (e) { toast('Nicht bestätigt, bitte in Yazio prüfen: ' + e.message); }
    busy = false; render();
  }

  function rowHtml(r, i) {
    const p = prod(r), unit = p?.base_unit || 'g';
    const opts = r.results.map((x, j) => `<option value="${j}" ${j === r.sel ? 'selected' : ''}>${esc(x.name)}${x.producer ? ' · ' + esc(x.producer) : ''} (${fmt((x.nutrients['energy.energy'] || 0) * 100)} kcal/100 ${esc(x.base_unit || 'g')})</option>`).join('');
    return `<div class="food" data-i="${i}">
      <div class="top2"><span class="n">${esc(r.q)}</span><span class="p" data-kcal>${fmt(kcal(r))} kcal</span><button type="button" data-del aria-label="${esc(r.q)} entfernen">✕</button></div>
      ${r.results.length ? `<select data-prod aria-label="Produkt für ${esc(r.q)}">${opts}<option value="-1" ${r.sel < 0 ? 'selected' : ''}>Nur kcal eintragen</option></select>` : r.kcal ? '' : '<p class="hint">In Yazio nicht gefunden. Trag die kcal selbst ein oder ändere oben den Text.</p>'}
      ${p ? `<div class="amt"><input type="number" inputmode="decimal" min="0" step="any" data-qty value="${r.qty}" aria-label="Menge">
        <select data-serv aria-label="Einheit"><option value="-1">${esc(unit)}</option>${r.servings.map((s, j) => `<option value="${j}" ${r.serv === s ? 'selected' : ''}>${esc(servName(s))} (${r1(s.amount)} ${esc(unit)})</option>`).join('')}</select></div>
        ${r.est ? '<p class="hint behind">Menge geschätzt, bitte prüfen</p>' : ''}`
      : `<div class="amt"><input type="number" inputmode="decimal" min="0" step="any" data-k value="${r.kcal || ''}" placeholder="kcal" aria-label="Kalorien"><span class="hint">kcal gesamt</span></div>`}
    </div>`;
  }
  function totals() {
    const b = $('[data-save]'); if (!b) return;
    const pr = rows.reduce((a, r) => a + protein(r), 0);
    b.disabled = busy || !rows.every(valid);
    b.textContent = busy ? 'Wird eingetragen …' : `Eintragen: ${fmt(rows.reduce((a, r) => a + kcal(r), 0))} kcal${pr ? `, ${fmt(pr)} g Eiweiß` : ''}`;
  }
  function render() {
    box.hidden = !Y.connected(); if (box.hidden) { rows = null; return; }
    const go = $('[data-go]'); go.disabled = busy; go.textContent = busy && !rows ? 'Suche …' : 'Suchen';
    $('textarea').disabled = busy;
    const out = $('[data-out]');
    if (!rows?.length) { out.innerHTML = ''; return; }
    meal ||= nowMeal();
    out.innerHTML = `<div class="seg meals">${Object.entries(MEALS).map(([k, v]) => `<button type="button" data-meal="${k}" class="${k === meal ? 'on' : ''}">${v}</button>`).join('')}</div>`
      + rows.map(rowHtml).join('') + '<button type="button" class="primary" data-save></button>';
    totals();
    if (busy) out.querySelectorAll('button, input, select').forEach(e => { e.disabled = true; });
  }

  const rowOf = el => rows[+el.closest('.food').dataset.i];
  box.addEventListener('submit', ev => { ev.preventDefault(); if (!busy) { rows = null; search($('textarea').value); } });
  box.addEventListener('click', ev => {
    const t = ev.target.closest('button'); if (!t || busy) return;
    if (t.dataset.meal) { meal = t.dataset.meal; render(); }
    else if ('del' in t.dataset) { rows.splice(+t.closest('.food').dataset.i, 1); render(); }
    else if ('save' in t.dataset) save();
  });
  box.addEventListener('input', ev => {
    const t = ev.target; if (!t.closest('.food')) return;
    const r = rowOf(t), v = Math.max(0, parseFloat(t.value.replace(',', '.')) || 0);
    if ('qty' in t.dataset) { r.qty = v; r.est = false; t.closest('.food').querySelector('.behind')?.remove(); }
    else if ('k' in t.dataset) r.kcal = v; else return;
    t.closest('.food').querySelector('[data-kcal]').textContent = fmt(kcal(r)) + ' kcal'; totals();
  });
  box.addEventListener('change', async ev => {
    const t = ev.target; if (!t.closest('.food')) return;
    const r = rowOf(t);
    if ('prod' in t.dataset) { busy = true; render(); await choose(r, +t.value); busy = false; render(); }
    else if ('serv' in t.dataset) {
      const g = grams(r); r.serv = r.servings[+t.value] || null; r.qty = r.serv ? 1 : r1(g); r.est = false; render();
    }
  });
  addEventListener('yazio-connection', render);
  render();
})();
