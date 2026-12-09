// Banc d'épreuve de la stratégie Vigie sur l'historique réel de Binance. S'exécute dans la page de Vigie (le moteur y est déjà : window.Vigie).
// Rien n'est modifié dans l'appli : le banc ne fait que lire des prix passés et rejouer le moteur dessus.
(() => {
const V = window.Vigie, API = 'https://fapi.binance.com', H = 3600000, Q = 900000, DAY = 86400000;
const BT = window.BT = { data: {}, log: [], status: 'prêt', done: 0, total: 0, rows: null };
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Deux demandes à la fois, sans minuterie : dans un onglet en arrière-plan, Chrome ralentit les minuteries à une par seconde.
const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
let active = 0; const waitq = [];
async function raw1(path) {
  for (let i = 0; i < 5; i++) {
    let r; try { r = await fetch(API + path, { cache: 'no-store' }); } catch (e) { await sleep(2000); continue; }
    if (r.status === 429 || r.status === 418) { BT.log.push('limite ' + r.status); await sleep(30000); continue; }
    const j = await r.json().catch(() => null);
    if (!r.ok) { const e = new Error((j && j.msg) || ('HTTP ' + r.status)); e.fatal = true; throw e; }
    BT.req = (BT.req || 0) + 1; return j;
  }
  throw new Error('réseau');
}
function get(path) {
  return new Promise((res, rej) => {
    const go = () => { active++; raw1(path).then(res, rej).then(() => { active--; const n = waitq.shift(); if (n) n(); }); };
    if (active < (BT.par || 2)) go(); else waitq.push(go);
  });
}
const STEP = { '15m': Q, '1h': H, '4h': 4 * H, '1d': DAY };
async function klines(sym, iv, start, end) {
  const K = { t: [], o: [], h: [], l: [], c: [], v: [], qv: [], ct: [] }; let cur = start;
  const lim = iv === '1d' ? 200 : 1000;                  // pages de 1000 bougies : deux fois moins « lourdes » pour Binance que 1500
  while (cur < end) {
    const raw = await get('/fapi/v1/klines?symbol=' + sym + '&interval=' + iv + '&startTime=' + cur + '&limit=' + lim);
    if (!raw.length) break;
    for (const r of raw) { if (+r[6] >= end) break; K.t.push(+r[0]); K.o.push(+r[1]); K.h.push(+r[2]); K.l.push(+r[3]); K.c.push(+r[4]); K.v.push(+r[5]); K.ct.push(+r[6]); K.qv.push(+r[7]); }
    const lastT = +raw[raw.length - 1][0]; if (raw.length < lim || lastT + STEP[iv] >= end) break; cur = lastT + STEP[iv];
  }
  return K;
}
async function series(path, sym, map) {                // Binance ne garde que 30 jours de ces séries
  let out = [], end = null;
  for (let i = 0; i < 3; i++) {
    const raw = await get(path + '?symbol=' + sym + '&period=1h&limit=500' + (end ? '&endTime=' + end : '')).catch(() => []);
    if (!raw.length) break;
    out = raw.map(map).concat(out); end = +raw[0].timestamp - 1; if (raw.length < 500) break;
  }
  const seen = new Set(); return out.filter(x => !seen.has(x.t) && seen.add(x.t)).sort((a, b) => a.t - b.t);
}
async function funding(sym, start) {
  let out = [], cur = start;
  for (let i = 0; i < 6; i++) {
    const raw = await get('/fapi/v1/fundingRate?symbol=' + sym + '&startTime=' + cur + '&limit=1000').catch(() => []);
    out = out.concat(raw.map(x => ({ t: +x.fundingTime, r: +x.fundingRate }))); if (raw.length < 1000) break; cur = +raw[raw.length - 1].fundingTime + 1;
  }
  return out;
}
BT.load = async (syms, days) => {
  BT.status = 'chargement'; const now = BT.now || Math.floor(Date.now() / Q) * Q; BT.now = now; const start = now - days * DAY; BT.start = start;
  BT.total = syms.length; BT.done = 0;
  for (const s of syms) {
    if (BT.data[s]) { BT.done++; continue; }
    try {
      const [k15, k1, k4, kd, fund, oi, ls, top, taker] = await Promise.all([
        klines(s, '15m', start - 3 * DAY, now), klines(s, '1h', start - 14 * DAY, now), klines(s, '4h', start - 52 * DAY, now), klines(s, '1d', start - 62 * DAY, now), funding(s, start - 2 * DAY),
        series('/futures/data/openInterestHist', s, x => ({ t: +x.timestamp, q: +x.sumOpenInterest })),
        series('/futures/data/globalLongShortAccountRatio', s, x => ({ t: +x.timestamp, long: +x.longAccount })),
        series('/futures/data/topLongShortPositionRatio', s, x => ({ t: +x.timestamp, long: +x.longAccount })),
        series('/futures/data/takerlongshortRatio', s, x => ({ t: +x.timestamp, buy: +x.buyVol, sell: +x.sellVol }))]);
      const T = a => a.map(x => x.t);
      BT.data[s] = { k15, k1, k4, kd, fund, fundT: T(fund), oi, oiT: T(oi), ls, lsT: T(ls), top, topT: T(top), taker, takerT: T(taker) };
    } catch (e) { BT.log.push(s + ' : ' + e.message); }
    BT.done++;
  }
  BT.status = 'chargé';
};
const ub = (arr, t) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= t) lo = m + 1; else hi = m; } return lo; };      // nombre de valeurs <= t
const cut = (K, e, n) => { const s = Math.max(0, e - n), o = {}; for (const k in K) o[k] = K[k].slice(s, e); return o; };
// Ce que l'appli aurait reçu de Binance à l'instant t : uniquement des bougies terminées avant t, aucune donnée du futur.
function inputAt(s, t, opt) {
  const D = BT.data[s], b = BT.data.BTCUSDT; if (!D || !b) return null;
  const e15 = ub(D.k15.ct, t); if (e15 < 150 || t - D.k15.ct[e15 - 1] > Q) return null;
  const k = { '15m': cut(D.k15, e15, 200), '1h': cut(D.k1, ub(D.k1.ct, t), 300), '4h': cut(D.k4, ub(D.k4.ct, t), 300), '1d': cut(D.kd, ub(D.kd.ct, t), 60) };
  const price = D.k15.c[e15 - 1]; let hi = -Infinity, lo = Infinity, qv = 0; const s24 = Math.max(0, e15 - 96);
  for (let i = s24; i < e15; i++) { if (D.k15.h[i] > hi) hi = D.k15.h[i]; if (D.k15.l[i] < lo) lo = D.k15.l[i]; qv += D.k15.qv[i]; }
  const t24 = { chgPct: (price / D.k15.o[s24] - 1) * 100, quoteVol: qv, high: hi, low: lo, last: price };
  let fund = null; const fi = ub(D.fundT, t);
  if (fi >= 1 && !opt.sansFoule) { let iv = 8; if (fi >= 2) { const h = Math.round((D.fund[fi - 1].t - D.fund[fi - 2].t) / H); if (h >= 1 && h <= 8) iv = h; } fund = { last: D.fund[fi - 1].r, intervalH: iv }; }
  const ser = (a, T, n) => { if (!a.length || opt.sansFoule) return []; const e = ub(T, t); return e && t - a[e - 1].t <= 2 * H ? a.slice(Math.max(0, e - n), e) : []; };
  return { symbol: s, now: t, price, k, btc: s === 'BTCUSDT' ? null : { '4h': cut(b.k4, ub(b.k4.ct, t), 300), '1d': cut(b.kd, ub(b.kd.ct, t), 60) }, funding: fund,
    oi: ser(D.oi, D.oiT, 30), ls: ser(D.ls, D.lsT, 120), top: ser(D.top, D.topT, 2), taker: ser(D.taker, D.takerT, 4), t24, book: null, contract: null, ann: [], cal: [], venues: [] };
}
BT.inputAt = inputAt; BT.ub = ub;
// Déroule un plan sur les bougies de 15 min qui suivent t. Résultat en multiples du risque (R), frais compris (0,05 % à l'entrée et à la sortie).
// Si le stop et l'objectif sont touchés dans la même bougie, on compte le stop : c'est l'hypothèse la plus dure.
function run(s, t, d, entry, stop, target, maxH, trail) {
  const K = BT.data[s].k15, risk = Math.abs(entry - stop), i0 = ub(K.ct, t), end = i0 + maxH * 4; let cur = stop, out = null, mfe = 0, mae = 0, i = i0;
  for (; i < Math.min(end, K.t.length); i++) {
    const adverse = d > 0 ? K.l[i] : K.h[i], favor = d > 0 ? K.h[i] : K.l[i];
    if (d * (adverse - cur) <= 0) { out = { x: cur, i, why: cur === stop ? 'stop' : 'stop remonté' }; break; }
    if (target != null && d * (favor - target) >= 0) { out = { x: target, i, why: 'objectif' }; break; }
    const m = d * (favor - entry) / risk; if (m > mfe) mfe = m; const a = d * (adverse - entry) / risk; if (a < mae) mae = a;
    if (trail) { const nx = trail(mfe, entry, risk, d, K, i); if (nx != null && d * (nx - cur) > 0) cur = nx; }
  }
  if (!out) { if (end > K.t.length) return null; out = { x: K.c[end - 1], i: end - 1, why: 'temps' }; }
  return { r: d * (out.x - entry) / risk - 0.001 * entry / risk, why: out.why, hours: (K.ct[out.i] - t) / H, mfe, mae, exitT: K.ct[out.i] };
}
BT.run = run;
BT.fwd = (s, t, d, h) => { const K = BT.data[s].k15, i0 = ub(K.ct, t), j = i0 + h * 4 - 1; return j < K.t.length && i0 > 0 ? d * (K.c[j] / K.c[i0 - 1] - 1) : null; };
// Note des deux sens, heure par heure. Par tranches, pour ne pas figer la page.
BT.scan = async (syms, from, to, stepH, opt) => {
  opt = opt || {}; const rows = []; BT.status = 'calcul'; BT.done = 0; BT.total = syms.length; let n = 0;
  const o = { maxLoss: 150, usualSize: 10000 }; if (opt.profile) o.profile = opt.profile;
  for (const s of syms) {
    for (let t = Math.ceil(from / H) * H; t <= to; t += stepH * H) {
      const inp = inputAt(s, t, opt); if (!inp) continue;
      const a = V.analyze(inp, o); if (!a.ok) continue;
      for (const sd of [a.long, a.short]) { const p = sd.plan;
        rows.push({ s, t, d: sd.dir, score: sd.score, v: sd.verdict, pts: sd.pts, align: sd.align, cr: sd.crowdRisk, entry: p.entry, stop: p.stop, t1: p.t1, rr: p.rr, roomR: p.roomR, stopPct: p.stopPct, atr: a.atr1h, vol: a.vol24, coin: a.coin.score, btc: a.btc ? a.btc.score : a.coin.score }); }
      if (++n % 150 === 0) await tick();
    }
    BT.done++;
  }
  BT.status = 'calculé'; return rows;
};
// Une position à la fois par crypto et par sens : on entre à la première heure qui remplit la condition, on attend la sortie avant de rentrer.
BT.trades = (rows, pick, planFn, maxH) => {
  const by = {}; for (const r of rows) (by[r.s + r.d] = by[r.s + r.d] || []).push(r);
  const out = [];
  for (const k in by) { let free = 0; for (const r of by[k]) { if (r.t < free || !pick(r)) continue; const pl = planFn ? planFn(r) : { stop: r.stop, target: r.t1 }; if (!pl) continue;
    const x = run(r.s, r.t, r.d, r.entry, pl.stop, pl.target, maxH || 72, pl.trail); if (!x) continue; x.row = r; out.push(x); free = x.exitT; } }
  return out;
};
BT.stat = tr => {
  const n = tr.length; if (!n) return 'aucun trade'; const pc = k => Math.round(100 * tr.filter(x => x.why === k).length / n);
  const sum = tr.reduce((a, x) => a + x.r, 0), gp = tr.reduce((a, x) => a + (x.r > 0 ? x.r : 0), 0), gl = sum - gp, sd = Math.sqrt(tr.reduce((a, x) => a + (x.r - sum / n) ** 2, 0) / Math.max(1, n - 1));
  return n + ' trades, ' + Math.round(100 * tr.filter(x => x.r > 0).length / n) + ' % gagnants, ' + (sum / n).toFixed(2) + ' R par trade (t ' + (sd ? (sum / n) / (sd / Math.sqrt(n)) : 0).toFixed(1) + '), total ' + sum.toFixed(0) + ' R, gains/pertes ' + (gl < 0 ? (gp / -gl).toFixed(2) : 'inf') + ', ' + (tr.reduce((a, x) => a + x.hours, 0) / n).toFixed(0) + ' h, stop ' + pc('stop') + ' % objectif ' + pc('objectif') + ' % temps ' + pc('temps') + ' %';
};
BT.mean = (rows, f) => { let s = 0, n = 0; for (const r of rows) { const x = f(r); if (x != null && isFinite(x)) { s += x; n++; } } return n ? s / n : null; };
})();
'banc prêt'
