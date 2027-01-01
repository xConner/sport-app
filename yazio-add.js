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

  let rows = null, meal = null, busy = false, tab = 'often', more = false, open = false;

  /* ---------- Eigene Produkte aus dem Yazio-Tagebuch (letzte 30 Tage, nur auf diesem Gerät) ---------- */
  const HKEY = 'sporttracker.yazio.history', DAYS = 30;
  let hist = (() => { try { return JSON.parse(localStorage.getItem(HKEY)); } catch { return null; } })() || { days: {}, prods: {} };
  let histAt = 0, histBusy = false, own = null;
  const isoDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const norm = s => String(s || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const words = s => norm(s).split(/[^a-z0-9]+/).filter(w => w.length > 1).map(w => w.length > 4 ? w.replace(/(en|n|e|s)$/, '') : w);
  async function pool(list, n, fn) { const q = [...list]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); })); }

  async function loadHistory(force) {
    if (!Y.connected() || histBusy || !navigator.onLine || (!force && Date.now() - histAt < 6e5)) return;
    histBusy = true;
    const days = Array.from({ length: DAYS }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - i); return isoDay(d); });
    for (const k of Object.keys(hist.days)) if (!days.includes(k)) delete hist.days[k];
    try {
      // Ältere Tage ändern sich kaum: nur die letzten drei und noch fehlende laden
      await pool(days.filter((d, i) => i < 3 || !hist.days[d]), 4, async d => {
        const r = await Y.api('/user/consumed-items?date=' + d); if (!r) return;
        hist.days[d] = [
          ...(r.products || []).map(x => ({ p: x.product_id, a: x.amount, s: x.serving, q: x.serving_quantity, m: x.daytime, t: x.date })),
          ...(r.simple_products || []).map(x => ({ n: x.name, k: x.nutrients?.['energy.energy'] || 0, m: x.daytime, t: x.date })),
        ];
      });
      const used = new Set(Object.values(hist.days).flat().map(x => x.p).filter(Boolean));
      for (const k of Object.keys(hist.prods)) if (!used.has(k)) delete hist.prods[k];
      await pool([...used].filter(id => !hist.prods[id]), 4, async id => {
        const d = await Y.api('/products/' + encodeURIComponent(id)).catch(e => { if (/404/.test(e.message)) return { gone: 1 }; throw e; });
        if (!d) return;
        const n = {}; for (const k of ['energy.energy', 'nutrient.protein', 'nutrient.carb', 'nutrient.fat']) n[k] = d.nutrients?.[k] || 0;
        hist.prods[id] = d.gone ? { gone: 1 } : { product_id: id, name: d.name, producer: d.producer, base_unit: d.base_unit, nutrients: n, servings: (d.servings || []).filter(s => s.amount > 0) };
      });
      histAt = Date.now();
    } catch (e) { console.warn('yazio', e); }
    histBusy = false; own = null;
    if (!Y.connected()) { clearHistory(); return; }
    try { localStorage.setItem(HKEY, JSON.stringify(hist)); } catch {}
    for (const [id, r] of drafts) if (!r.touched) drafts.delete(id);
    if (!document.activeElement?.closest?.('.ownitem')) renderOwn(); // nicht beim Tippen dazwischenfunken
  }
  function clearHistory() { hist = { days: {}, prods: {} }; own = null; histAt = 0; try { localStorage.removeItem(HKEY); } catch {} }

  // Ein Eintrag je Produkt: wie oft, bei welcher Mahlzeit, letzte Menge
  function ownItems() {
    if (own) return own;
    const map = new Map();
    for (const x of Object.values(hist.days).flat()) {
      const p = x.p ? hist.prods[x.p] : null; if (x.p ? !p || p.gone : !x.n || !x.k) continue;
      const id = x.p || 'kcal:' + norm(x.n), o = map.get(id) || { id, p, name: p ? p.name : x.n, count: 0, meals: {}, t: '' };
      o.count++; o.meals[x.m] = (o.meals[x.m] || 0) + 1;
      if (x.t >= o.t) { o.t = x.t; o.last = x; }
      map.set(id, o);
    }
    own = [...map.values()];
    for (const o of own) o.w = norm(o.name + ' ' + (o.p?.producer || ''));
    return own;
  }
  const often = list => { const m = meal || nowMeal(); return [...list].sort((a, b) => (b.count + (b.meals[m] || 0)) - (a.count + (a.meals[m] || 0)) || (a.t < b.t ? 1 : -1)); };
  // Treffer mit allen Wörtern zuerst; beim Tippen (loose) auch Teiltreffer
  function ownMatch(q, loose) {
    const ws = words(q); if (!ws.length) return [];
    const hits = ownItems().map(o => [o, ws.filter(w => o.w.includes(w)).length]).filter(([, n]) => loose ? n > 0 : n === ws.length);
    const order = often(hits.map(h => h[0])), n = new Map(hits);
    return order.sort((a, b) => n.get(b) - n.get(a));
  }
  // Letzte Menge dieses Produkts übernehmen
  function lastAmount(r, o) {
    const s = o.last.s && r.servings.find(x => x.serving === o.last.s);
    if (s && o.last.q > 0) { r.serv = s; r.qty = r.n ?? o.last.q; r.est = false; return true; }
    if (r.n == null && o.last.a > 0) { r.serv = null; r.qty = r1(o.last.a); r.est = false; return true; }
    return false;
  }

  const prod = r => r.sel >= 0 ? r.results[r.sel] : null;
  const grams = r => r.serv ? r.qty * r.serv.amount : r.qty;
  const kcal = r => { const p = prod(r); return p ? grams(r) * (p.nutrients['energy.energy'] || 0) : (r.kcal || 0); };
  const protein = r => { const p = prod(r); return p ? grams(r) * (p.nutrients['nutrient.protein'] || 0) : 0; };
  const valid = r => prod(r) ? grams(r) > 0 : r.kcal > 0;

  async function choose(r, i) {
    r.sel = i; r.servings = []; const p = prod(r); if (!p) return;
    if (p.off) { r.servings = p.servings; amount(r, p); return; }
    const seq = r.seq = (r.seq || 0) + 1;
    try { const d = await Y.api('/products/' + encodeURIComponent(p.product_id)); if (r.seq !== seq) return; r.servings = (d.servings || []).filter(s => s.amount > 0); } catch (e) { if (r.seq !== seq) return; console.warn('yazio', e); }
    amount(r, p);
  }
  // Menge aus dem Text auf das Produkt übertragen; r.est = Hinweis, dass die Menge nur geschätzt ist
  function amount(r, p) {
    const n = r.n ?? 1, u = r.unit, find = (...ks) => { for (const k of ks) { const c = r.servings.filter(x => kind(x) === k); if (c.length) return c.find(x => !/\.(small|large|extralarge)/.test(x.serving)) || c[0]; } };
    r.serv = null; r.est = false;
    if (u?.f) { r.qty = r.n * u.f; return; }
    const l = learned()[key(r.q)];
    const o = u ? null : ownItems().find(x => x.id === p.product_id);
    if (o && r.n == null && lastAmount(r, o)) return;
    if (!u && l?.each > 0 && l.id === p.product_id) { r.qty = r1(n * l.each); return; }
    if (o && lastAmount(r, o)) return;
    const s = u ? find(...(SAME[u.s] || [u.s])) : find(...PIECE, 'portion', 'plate', 'slice', 'glass', 'cup', 'beaker', 'can', 'bottle', 'package');
    if (s) { r.serv = s; r.qty = n; r.est = r.n == null; return; }
    r.est = true;
    r.qty = r1(n * (u?.d || (p.serving && !/^(g|ml|gram|milliliter|tablespoon|teaspoon)\b/i.test(p.serving) && p.amount > 0 && p.serving_quantity > 0 ? p.amount / p.serving_quantity : 100)));
  }

  async function search(text) {
    const res = window.FoodText.parse(text);
    if (!res.items.length) { toast('Schreib z. B.: 300 g Skyr, 2 Laugenstangen'); return; }
    if (res.meal) meal = res.meal;
    const keep = (rows || []).filter(r => r.tapped);
    busy = true; rows = null; render();
    try {
      rows = await Promise.all(res.items.slice(0, 15).map(async it => {
        const r = { ...it, id: uuid(), results: [], servings: [], sel: -1, serv: null, qty: 0, est: false };
        if (it.kcal > 0) return r; // "Mensa Curry 750 kcal": nur kcal eintragen, keine Suche
        const list = await Y.api('/products/search?' + new URLSearchParams({ query: it.q, sex: 'male', countries: 'DE', locales: 'de_DE' }));
        r.results = (Array.isArray(list) ? list : []).filter(p => p.product_id && p.nutrients).slice(0, 12);
        // Reihenfolge: bewusst gewähltes Produkt, schon öfter eingetragene, zuletzt genommenes, allgemeine Suche
        const l = learned()[key(it.q)], mine = ownMatch(it.q).filter(o => o.p).slice(0, 8).map(o => o.p);
        const first = [...(l?.p && l.x ? [l.p] : []), ...mine, ...(l?.p && !l.x ? [l.p] : [])], seen = new Set();
        r.results = [...first, ...r.results].filter(p => !seen.has(p.product_id) && seen.add(p.product_id));
        r.mine = first.filter((p, i) => first.findIndex(x => x.product_id === p.product_id) === i).length;
        if (r.results.length) await choose(r, 0);
        return r;
      }));
      rows = [...keep, ...rows];
    } catch (e) { rows = keep.length ? keep : null; toast('Suche fehlgeschlagen: ' + e.message); }
    busy = false; render();
  }

  /* ---------- Strichcode: Kamera (BarcodeDetector, in Chrome auf Android eingebaut) oder Nummer eintippen ---------- */
  const eanOk = c => /^(\d{8}|\d{12,13})$/.test(c) && [...c].reverse().reduce((a, d, i) => a + d * (i % 2 ? 3 : 1), 0) % 10 === 0;
  let dlg = null, stream = null, scanRun = 0;
  function stopScan() { scanRun++; stream?.getTracks().forEach(t => t.stop()); stream = null; if (dlg) dlg.querySelector('video').srcObject = null; }
  async function scan() {
    if (!dlg) {
      dlg = document.createElement('dialog'); dlg.className = 'scan';
      dlg.innerHTML = `<video playsinline muted></video><p class="hint" data-msg></p>
        <form class="amt"><input type="text" inputmode="numeric" placeholder="oder Nummer eintippen" aria-label="Strichcode-Nummer"><button type="submit">Suchen</button></form>
        <button type="button" class="wide" data-close autofocus>Abbrechen</button>`;
      document.body.append(dlg);
      dlg.addEventListener('close', stopScan);
      dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
      dlg.querySelector('form').addEventListener('submit', ev => { ev.preventDefault(); const c = dlg.querySelector('input').value.replace(/\D/g, ''); if (eanOk(c)) { dlg.close(); lookup(c); } else dlg.querySelector('[data-msg]').textContent = 'Die Nummer stimmt nicht, bitte prüfen.'; });
    }
    const msg = dlg.querySelector('[data-msg]'), video = dlg.querySelector('video'), run = ++scanRun;
    dlg.querySelector('input').value = ''; video.hidden = true; msg.textContent = 'Kamera startet …'; dlg.showModal();
    try {
      const want = ['ean_13', 'ean_8', 'upc_a'], have = 'BarcodeDetector' in window ? await BarcodeDetector.getSupportedFormats() : [];
      const formats = want.filter(f => have.includes(f));
      if (!formats.length) { msg.textContent = 'Dieser Browser kann keine Strichcodes lesen. Am Handy geht es mit Chrome. Du kannst die Nummer unter dem Strichcode eintippen.'; return; }
      const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (run !== scanRun) { st.getTracks().forEach(t => t.stop()); return; }
      stream = st; video.srcObject = st; video.hidden = false; await video.play();
      msg.textContent = 'Halte den Strichcode ins Bild.';
      const det = new BarcodeDetector({ formats }); let last = '';
      while (run === scanRun) {
        const c = (await det.detect(video).catch(() => [])).map(x => x.rawValue).find(eanOk);
        if (run !== scanRun) return;
        // zweimal derselbe Code, damit kein Lesefehler durchrutscht
        if (c && c === last) { navigator.vibrate?.(30); dlg.close(); lookup(c); return; }
        if (c) last = c;
        await new Promise(r => setTimeout(r, 120));
      }
    } catch (e) {
      if (run !== scanRun) return;
      console.warn('scan', e); stopScan(); video.hidden = true;
      msg.textContent = e.name === 'NotAllowedError' ? 'Die Kamera ist für diese Seite nicht erlaubt. Erlaube sie in den Browser-Einstellungen oder tippe die Nummer ein.' : 'Die Kamera lässt sich nicht öffnen. Du kannst die Nummer eintippen.';
    }
  }
  // Nicht bei Yazio: freie Datenbank Open Food Facts (bekommt nur die Nummer); wird als Eintrag mit Nährwerten gespeichert
  async function openFood(ean) {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${ean}.json?fields=product_name,product_name_de,brands,nutriments,serving_quantity,product_quantity_unit`);
    if (!r.ok) return null;
    const p = (await r.json()).product, n = p?.nutriments || {}, name = p?.product_name_de || p?.product_name, k = +n['energy-kcal_100g'];
    if (!name || !(k >= 0)) return null;
    const per = x => (+x || 0) / 100, sq = +p.serving_quantity;
    return { off: true, product_id: 'off:' + ean, name, producer: (p.brands || '').split(',')[0], base_unit: p.product_quantity_unit === 'ml' ? 'ml' : 'g', servings: sq > 0 ? [{ serving: 'portion', amount: sq }] : [],
      nutrients: { 'energy.energy': k / 100, 'nutrient.protein': per(n.proteins_100g), 'nutrient.carb': per(n.carbohydrates_100g), 'nutrient.fat': per(n.fat_100g) } };
  }
  async function lookup(code) {
    if (busy) return;
    const ean = code.length === 12 ? '0' + code : code;
    busy = true; render(); toast('Produkt wird gesucht …');
    try {
      const list = await Y.api('/products/search?' + new URLSearchParams({ query: ean, sex: 'male', countries: 'DE', locales: 'de_DE' }));
      let res = (Array.isArray(list) ? list : []).filter(p => p.product_id && p.nutrients).slice(0, 8);
      const l = learned()[ean];
      if (l?.p) res = [l.p, ...res.filter(p => p.product_id !== l.p.product_id)];
      if (!res.length) { const o = await openFood(ean).catch(() => null); if (o) res = [o]; }
      if (!res.length) toast('Dieser Strichcode ist nicht bekannt. Such das Produkt bitte über den Namen.');
      else {
        const r = { q: res[0].name, ean, n: null, unit: null, kcal: null, id: uuid(), results: res, servings: [], sel: 0, serv: null, qty: 0, est: false, tapped: true };
        await choose(r, 0); rows = [...(rows || []), r]; toast('Gefunden, bitte Menge prüfen');
      }
    } catch (e) { toast('Suche fehlgeschlagen: ' + e.message); }
    busy = false; render();
    if (rows?.length) box.querySelector('.food:last-of-type')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function remember() {
    const l = learned();
    for (const r of rows) {
      const p = prod(r); if (!p || p.off) continue;
      if (r.ean) { l[r.ean] = { id: p.product_id, p, x: true, each: 0, t: Date.now() }; continue; }
      if (r.tapped) continue;
      // Stückgewicht nur merken, wenn ohne Einheit eingegeben ("2 Laugenstangen")
      l[key(r.q)] = { id: p.product_id, p, x: !!r.picked || (l[key(r.q)]?.x && l[key(r.q)].id === p.product_id), each: !r.unit ? grams(r) / (r.n ?? 1) : l[key(r.q)]?.id === p.product_id ? l[key(r.q)].each : 0, t: Date.now() };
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
      if (p?.off) { const n = {}; for (const k in p.nutrients) n[k] = r1(p.nutrients[k] * grams(r)); body.simple_products.push({ ...base, name: `${p.name} (${r1(grams(r))} ${p.base_unit})`, nutrients: n }); }
      else if (p) body.products.push({ ...base, product_id: p.product_id, amount: r1(grams(r)), serving: r.serv ? r.serv.serving : null, serving_quantity: r.serv ? r.qty : null });
      else body.simple_products.push({ ...base, name: r.q, nutrients: { 'energy.energy': r.kcal } });
    }
    busy = true; render();
    try {
      await Y.send('POST', '/user/consumed-items', body);
      const ids = rows.map(r => r.id), sum = rows.reduce((a, r) => a + kcal(r), 0);
      remember(); rows = null; meal = null; open = false; $('textarea').value = '';
      toast(`${fmt(sum)} kcal in Yazio eingetragen`, async () => {
        try { await Y.send('DELETE', '/user/consumed-items', ids); toast('In Yazio wieder gelöscht'); } catch (e) { toast('Löschen fehlgeschlagen, bitte in Yazio prüfen'); }
        Y.refresh(); loadHistory(true);
      });
      Y.refresh(); loadHistory(true);
    } catch (e) { toast('Nicht bestätigt, bitte in Yazio prüfen: ' + e.message); }
    busy = false; render();
  }

  function rowHtml(r, i) {
    const p = prod(r), unit = p?.base_unit || 'g';
    const opt = (x, j) => `<option value="${j}" ${j === r.sel ? 'selected' : ''}>${esc(x.name)}${x.producer ? ' · ' + esc(x.producer) : ''} (${fmt((x.nutrients['energy.energy'] || 0) * 100)} kcal/100 ${esc(x.base_unit || 'g')})</option>`;
    const all = r.results.map(opt), opts = r.mine ? `<optgroup label="Schon eingetragen">${all.slice(0, r.mine).join('')}</optgroup><optgroup label="Yazio-Suche">${all.slice(r.mine).join('')}</optgroup>` : all.join('');
    return `<div class="food" data-i="${i}">
      <div class="top2"><span class="n">${esc(r.ean && p ? p.name : r.q)}</span><span class="p" data-kcal>${fmt(kcal(r))} kcal</span><button type="button" data-del aria-label="${esc(r.q)} entfernen">✕</button></div>
      ${r.results.length ? `<select data-prod aria-label="Produkt für ${esc(r.q)}">${opts}<option value="-1" ${r.sel < 0 ? 'selected' : ''}>Nur kcal eintragen</option></select>` : r.kcal ? '' : '<p class="hint">In Yazio nicht gefunden. Trag die kcal selbst ein oder ändere oben den Text.</p>'}
      ${p ? `<div class="amt"><input type="number" inputmode="decimal" min="0" step="any" data-qty value="${r.qty}" aria-label="Menge">
        <select data-serv aria-label="Einheit">${servOpts(r, unit)}</select></div>
        ${r.est ? '<p class="hint behind">Menge geschätzt, bitte prüfen</p>' : ''}`
      : `<div class="amt"><input type="number" inputmode="decimal" min="0" step="any" data-k value="${r.kcal || ''}" placeholder="kcal" aria-label="Kalorien"><span class="hint">kcal gesamt</span></div>`}
    </div>`;
  }
  /* ---------- Übersicht „Oft“ / „Zuletzt“, filtert beim Tippen nach dem letzten Teil der Eingabe ---------- */
  const SPLIT = /^([\s\S]*(?:\n|;|\+|,(?!\d)|\s+und\s+))?([\s\S]*)$/i;
  function typed() { const m = $('textarea').value.match(SPLIT); return { before: m[1] || '', item: window.FoodText.parse(m[2]).items[0] || null }; }
  // Entwurf je Listeneintrag: letzte Menge (oder die getippte), direkt in der Liste änderbar
  const drafts = new Map();
  function draft(o) {
    if (drafts.has(o.id)) return drafts.get(o.id);
    const it = typed().item, t = it && ownMatch(it.q, true).includes(o) ? it : null;
    const r = { q: o.name, n: t?.n ?? null, unit: t?.unit || null, kcal: o.p ? null : o.last.k, id: uuid(), results: o.p ? [o.p] : [], servings: o.p?.servings || [], sel: o.p ? 0 : -1, serv: null, qty: 0, est: false, tapped: true };
    if (o.p) amount(r, o.p); else if (t?.kcal) r.kcal = t.kcal; else if (r.n && !r.unit) r.kcal = Math.round(r.kcal * r.n);
    drafts.set(o.id, r); return r;
  }
  const servOpts = (r, unit) => `<option value="-1">${esc(unit)}</option>${r.servings.map((s, j) => `<option value="${j}" ${r.serv === s ? 'selected' : ''}>${esc(servName(s))} (${r1(s.amount)} ${esc(unit)})</option>`).join('')}`;
  function setServ(r, i) { const g = grams(r); r.serv = r.servings[i] || null; r.qty = r.serv ? 1 : r1(g); r.est = false; }
  function ownHtml(o) {
    const r = draft(o), off = busy ? 'disabled' : '';
    return `<div class="ownitem" data-own-id="${esc(o.id)}">
      <div class="top2"><span class="n">${esc(o.name)}${o.p?.producer ? ` <small>${esc(o.p.producer)}</small>` : ''}</span><span class="p" data-kcal>${fmt(kcal(r))} kcal</span></div>
      <div class="amt"><input type="number" inputmode="decimal" min="0" step="any" data-oq value="${o.p ? r.qty : r.kcal}" aria-label="Menge ${esc(o.name)}" ${off}>
        ${o.p ? `<select data-os aria-label="Einheit ${esc(o.name)}" ${off}>${servOpts(r, o.p.base_unit || 'g')}</select>` : '<span class="hint">kcal gesamt</span>'}
        <button type="button" data-add aria-label="${esc(o.name)} übernehmen" ${off}>+</button></div></div>`;
  }
  function renderOwn() {
    const el = $('[data-own]'), items = ownItems(); el.hidden = !items.length && !histBusy;
    if (el.hidden) return;
    if (!items.length) { el.innerHTML = '<p class="hint">Deine letzten Einträge werden geladen …</p>'; return; }
    const q = typed().item?.q, hits = q ? ownMatch(q, true) : [];
    const list = hits.length ? hits : !open ? [] : tab === 'often' ? often(items) : [...items].sort((a, b) => a.t < b.t ? 1 : -1), max = more ? 40 : 6;
    el.innerHTML = (hits.length ? '<p class="hint">Schon eingetragen, Menge anpassen und mit + übernehmen:</p>'
      : `<button type="button" class="wide fold" data-fold aria-expanded="${open}"><span>Schon eingetragen: oft & zuletzt</span><span>${open ? '▴' : '▾'}</span></button>${open ? `<div class="seg meals"><button type="button" data-tab="often" class="${tab === 'often' ? 'on' : ''}">Oft</button><button type="button" data-tab="recent" class="${tab === 'recent' ? 'on' : ''}">Zuletzt</button></div>` : ''}`)
      + list.slice(0, max).map(ownHtml).join('')
      + (list.length > 6 ? `<button type="button" class="wide" data-more>${more ? 'Weniger' : 'Mehr anzeigen'}</button>` : '');
  }
  function tap(id) {
    const o = ownItems().find(x => x.id === id); if (!o) return;
    const r = draft(o), t = typed(), match = t.item && ownMatch(t.item.q, true).includes(o);
    if (!valid(r)) { toast('Bitte eine Menge eintragen'); return; }
    for (const [k, d] of drafts) if (k === id || !d.touched) drafts.delete(k);
    rows = [...(rows || []), r];
    if (match) { const all = window.FoodText.parse($('textarea').value).meal; if (all) meal = all; $('textarea').value = t.before; }
    render(); toast('Unten übernommen');
  }
  function totals() {
    const b = $('[data-save]'); if (!b) return;
    const pr = rows.reduce((a, r) => a + protein(r), 0);
    b.disabled = busy || !rows.every(valid);
    b.textContent = busy ? 'Wird eingetragen …' : `Eintragen: ${fmt(rows.reduce((a, r) => a + kcal(r), 0))} kcal${pr ? `, ${fmt(pr)} g Eiweiß` : ''}`;
  }
  function render() {
    box.hidden = !Y.connected(); if (box.hidden) { rows = null; clearHistory(); return; }
    renderOwn();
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
  box.addEventListener('submit', ev => { ev.preventDefault(); if (!busy) search($('textarea').value); });
  box.addEventListener('click', ev => {
    const t = ev.target.closest('button'); if (!t || busy) return;
    if ('add' in t.dataset) tap(t.closest('.ownitem').dataset.ownId);
    else if ('fold' in t.dataset) { open = !open; more = false; renderOwn(); }
    else if ('scan' in t.dataset) scan();
    else if (t.dataset.tab) { tab = t.dataset.tab; renderOwn(); }
    else if ('more' in t.dataset) { more = !more; renderOwn(); }
    else if (t.dataset.meal) { meal = t.dataset.meal; render(); }
    else if ('del' in t.dataset) { rows.splice(+t.closest('.food').dataset.i, 1); render(); }
    else if ('save' in t.dataset) save();
  });
  box.addEventListener('input', ev => {
    const t = ev.target; if (t.matches('textarea')) { more = false; drafts.clear(); renderOwn(); return; }
    if ('oq' in t.dataset) {
      const el = t.closest('.ownitem'), r = drafts.get(el.dataset.ownId), v = Math.max(0, parseFloat(t.value.replace(',', '.')) || 0);
      if (prod(r)) r.qty = v; else r.kcal = v;
      r.touched = true; el.querySelector('[data-kcal]').textContent = fmt(kcal(r)) + ' kcal'; return;
    }
    if (!t.closest('.food')) return;
    const r = rowOf(t), v = Math.max(0, parseFloat(t.value.replace(',', '.')) || 0);
    if ('qty' in t.dataset) { r.qty = v; r.est = false; t.closest('.food').querySelector('.behind')?.remove(); }
    else if ('k' in t.dataset) r.kcal = v; else return;
    t.closest('.food').querySelector('[data-kcal]').textContent = fmt(kcal(r)) + ' kcal'; totals();
  });
  box.addEventListener('change', async ev => {
    const t = ev.target;
    if ('os' in t.dataset) { const r = drafts.get(t.closest('.ownitem').dataset.ownId); setServ(r, +t.value); r.touched = true; renderOwn(); return; }
    if (!t.closest('.food')) return;
    const r = rowOf(t);
    if ('prod' in t.dataset) { r.picked = true; busy = true; render(); await choose(r, +t.value); busy = false; render(); }
    else if ('serv' in t.dataset) {
      setServ(r, +t.value); render();
    }
  });
  // Enter im Mengenfeld der Liste übernimmt das Produkt, statt die Suche zu starten
  box.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.matches('[data-oq]')) { ev.preventDefault(); if (!busy) tap(ev.target.closest('.ownitem').dataset.ownId); } });
  addEventListener('yazio-connection', () => { render(); loadHistory(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadHistory(); });
  render(); loadHistory();
})();
