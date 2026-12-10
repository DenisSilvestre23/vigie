// Suite « 3 ans » du banc d'essai (10 décembre 2026) : à coller dans la page de Vigie après banc.js (banc-suite.js n'est pas nécessaire).
// Différences avec banc-suite.js : 200 bougies journalières comme l'appli (au lieu de 60), lignes allégées, résultats par année,
// simulation de portefeuille (plafond de risque global), coût réel du financement.
// Lancement (dans la console de la page de Vigie, après avoir collé banc.js puis ce fichier) :
//   await BT.load(BT.SYMS, 1245)                                    // environ 11 minutes (3 ans + 150 jours d'élan pour les moyennes)
//   BT.from = BT.now - 1095 * 86400000                              // début des trois ans mesurés
//   BT.rows = await BT.scan4(BT.SYMS, BT.from, BT.now); BT.prep()   // environ 2 minutes
//   BT.until(r => r.score < 45, 'u45'); BT.until(r => r.dj != null && r.dj <= -0.25, 'udj')
//   tr = BT.T2(r => r.v === 'vert', 'udj', 99999, 2); tr.reduce((a, x) => a + x.n, 0) / tr.length   // moyenne nette par trade, en R
BT.SYMS = BT.SYMS || ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'INJUSDT', 'NEARUSDT', 'HYPEUSDT', 'ARBUSDT', 'XRPUSDT', 'DOGEUSDT', 'SUIUSDT', 'AVAXUSDT', 'ADAUSDT', 'BNBUSDT', 'LINKUSDT', '1000PEPEUSDT'];
BT.inputAt2 = (s, t) => {
  const D = BT.data[s], b = BT.data.BTCUSDT, ub = BT.ub, H = 3600000, Q = 900000; if (!D || !b) return null;
  const cut = (K, e, n) => { const st = Math.max(0, e - n), o = {}; for (const k in K) o[k] = K[k].slice(st, e); return o; };
  const e15 = ub(D.k15.ct, t); if (e15 < 150 || t - D.k15.ct[e15 - 1] > Q) return null;
  const k = { '15m': cut(D.k15, e15, 200), '1h': cut(D.k1, ub(D.k1.ct, t), 300), '4h': cut(D.k4, ub(D.k4.ct, t), 300), '1d': cut(D.kd, ub(D.kd.ct, t), 200) };
  const price = D.k15.c[e15 - 1]; let hi = -Infinity, lo = Infinity, qv = 0; const s24 = Math.max(0, e15 - 96);
  for (let i = s24; i < e15; i++) { if (D.k15.h[i] > hi) hi = D.k15.h[i]; if (D.k15.l[i] < lo) lo = D.k15.l[i]; qv += D.k15.qv[i]; }
  let fund = null; const fi = ub(D.fundT, t);
  if (fi >= 1) { let iv = 8; if (fi >= 2) { const h = Math.round((D.fund[fi - 1].t - D.fund[fi - 2].t) / H); if (h >= 1 && h <= 8) iv = h; } fund = { last: D.fund[fi - 1].r, intervalH: iv }; }
  return { symbol: s, now: t, price, k, btc: s === 'BTCUSDT' ? null : { '4h': cut(b.k4, ub(b.k4.ct, t), 300), '1d': cut(b.kd, ub(b.kd.ct, t), 200) }, funding: fund,
    oi: [], ls: [], top: [], taker: [], t24: { chgPct: (price / D.k15.o[s24] - 1) * 100, quoteVol: qv, high: hi, low: lo, last: price }, book: null, contract: null, ann: [], cal: [], venues: [] };
};
BT.scan4 = async (syms, from, to) => {
  const V = window.Vigie, H = 3600000, rows = [], o = { maxLoss: 150, usualSize: 10000 }; let n = 0; BT.done4 = 0;
  const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  for (const s of syms) {
    for (let t = Math.ceil(from / H) * H; t <= to; t += H) {
      const inp = BT.inputAt2(s, t); if (!inp) continue; const a = V.analyze(inp, o); if (!a.ok) continue;
      const T = a.coin.tfs, j = T['1d'], jb = a.btc && a.btc.tfs['1d'];
      for (const sd of [a.long, a.short]) { const p = sd.pts, d = sd.dir;
        rows.push({ s, t, d, score: sd.score, v: sd.verdict, raw: 50 + p.trend + p.timing + p.crowd + p.liq + p.profile, ptr: p.trend, pti: p.timing, pc: p.crowd, al: sd.align,
          entry: sd.plan.entry, stop: sd.plan.stop, atr: a.atr1h, dj: j ? d * j.score : null, c4: T['4h'] ? d * T['4h'].score : null, c1: d * T['1h'].score, bj: jb ? d * jb.score : null,
          f8: a.crowd.fund8h == null ? null : d * a.crowd.fund8h }); }
      if (++n % 150 === 0) await tick();
    }
    BT.done4++;
  }
  return rows;
};
BT.prep = () => { BT.by = {}; for (const r of BT.rows) (BT.by[r.s + r.d] = BT.by[r.s + r.d] || []).push(r); };
// r[key] = nombre d'heures avant la première ligne (même crypto, même sens) où pred est vrai
BT.until = (pred, key) => { const H = 3600000; for (const k in BT.by) { const a = BT.by[k]; let next = null; for (let i = a.length - 1; i >= 0; i--) { if (pred(a[i], a, i)) next = a[i].t; a[i][key] = next == null ? 9999 : Math.max(1, Math.round((next - a[i].t) / H)); } } };
BT.trades3 = (pick, planFn) => { const out = []; for (const k in BT.by) { let free = 0; for (const r of BT.by[k]) { if (r.t < free || !pick(r)) continue; const pl = planFn(r); const x = BT.run(r.s, r.t, r.d, r.entry, pl.stop, pl.target, pl.maxH, pl.trail); if (!x) continue; x.row = r; out.push(x); free = x.exitT; } } return out; };
BT.yr = r => Math.min(2, Math.floor((r.t - BT.from) / (365 * 86400000)));
BT.fmtY = tr => { const n = tr.length; if (!n) return '0'; const m = a => a.length ? (a.reduce((s, x) => s + x.r, 0) / a.length).toFixed(2) : '–', sum = tr.reduce((a, x) => a + x.r, 0);
  return n + ' tr ' + Math.round(100 * tr.filter(x => x.r > 0).length / n) + '% ' + (sum / n >= 0 ? '+' : '') + (sum / n).toFixed(2) + 'R ' + Math.round(tr.reduce((a, x) => a + x.hours, 0) / n) + 'h tot ' + sum.toFixed(0) + 'R [' + [0, 1, 2].map(y => m(tr.filter(x => BT.yr(x.row) === y))).join(' ') + ']'; };
// Portefeuille : toutes les cryptos ensemble, dans l'ordre du temps. cap(ouvertes, ligne) -> taille (0 = on passe, 1 = taille normale, 0.5 = demi-taille)
BT.port = (pick, planFn, cap) => {
  const rows = BT.rows.filter(pick).sort((a, b) => a.t - b.t), busy = {}, open = [], tr = [];
  for (const r of rows) {
    const k = r.s + r.d; if (busy[k] > r.t) continue;
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exitT <= r.t) open.splice(i, 1);
    const m = cap ? cap(open, r) : 1; if (!(m > 0)) continue;
    const pl = planFn(r), x = BT.run(r.s, r.t, r.d, r.entry, pl.stop, pl.target, pl.maxH, pl.trail); if (!x) continue;
    x.row = r; x.m = m; x.d = r.d; busy[k] = x.exitT; open.push(x); tr.push(x);
  }
  const ev = tr.slice().sort((a, b) => a.exitT - b.exitT); let cum = 0, pk = 0, dd = 0; const day = {}, yr = [0, 0, 0];
  for (const x of ev) { const g = x.r * x.m; cum += g; if (cum > pk) pk = cum; if (pk - cum > dd) dd = pk - cum; const dk = Math.floor(x.exitT / 86400000); day[dk] = (day[dk] || 0) + g; yr[BT.yr(x.row)] += g; }
  const days = Object.keys(day).map(k => day[k]).sort((a, b) => a - b);
  return { n: tr.length, tot: +cum.toFixed(0), moy: +(cum / tr.reduce((s, x) => s + x.m, 0)).toFixed(3), creux: +dd.toFixed(0), ratio: +(cum / dd).toFixed(2), pireJour: +days[0].toFixed(1), pire5: +days.slice(0, 5).reduce((a, b) => a + b, 0).toFixed(0), ans: yr.map(v => +v.toFixed(0)) };
};
// Financement réellement payé (+) ou reçu (−) pendant un trade, en R
BT.fundR = x => { const D = BT.data[x.row.s], r = x.row, sp = Math.abs(r.entry - r.stop) / r.entry; let c = 0; for (let i = BT.ub(D.fundT, r.t); i < D.fund.length && D.fund[i].t <= x.exitT; i++) c += r.d * D.fund[i].r; return c / sp; };

// --- Ajouts du 10 décembre 2026 (vérification de l'avis du professionnel) ---
// Comme BT.run, mais une position encore ouverte à la fin des données est comptée au dernier prix au lieu d'être écartée
// (sinon les gagnants en cours disparaissent du test et les sorties lentes paraissent moins bonnes qu'elles ne le sont).
BT.run2 = (s, t, d, entry, stop, maxH, trail) => { const K = BT.data[s].k15, H = 3600000, risk = Math.abs(entry - stop), i0 = BT.ub(K.ct, t), end = i0 + maxH * 4; let cur = stop, out = null, mfe = 0, i = i0;
  for (; i < Math.min(end, K.t.length); i++) { const adverse = d > 0 ? K.l[i] : K.h[i], favor = d > 0 ? K.h[i] : K.l[i];
    if (d * (adverse - cur) <= 0) { out = { x: cur, i, why: 'stop' }; break; }
    const mm = d * (favor - entry) / risk; if (mm > mfe) mfe = mm; if (trail) { const nx = trail(mfe, entry, risk, d); if (nx != null && d * (nx - cur) > 0) cur = nx; } }
  if (!out) { const j = Math.min(end, K.t.length) - 1; if (j < i0) return null; out = { x: K.c[j], i: j, why: end > K.t.length ? 'fin' : 'temps' }; }
  return { r: d * (out.x - entry) / risk - 0.001 * entry / risk, why: out.why, hours: (K.ct[out.i] - t) / H, mfe, exitT: K.ct[out.i], risk }; };
// Trades d'une règle : pick = signal d'entrée, key = champ « heures avant le signal de sortie » posé par BT.until (ou null), cap = durée max en heures, k = stop en ATR.
// x.n = résultat NET en R : frais, financement réellement payé ou reçu, glissement de 0,05 % sur les sorties au stop.
BT.T2 = (pick, key, cap, k, trail) => { const out = []; for (const kk in BT.by) { let free = 0; for (const r of BT.by[kk]) { if (r.t < free || !pick(r)) continue;
  const x = BT.run2(r.s, r.t, r.d, r.entry, r.entry - r.d * k * r.atr, key ? Math.min(cap, r[key]) : cap, trail); if (!x) continue; x.row = r; x.sig = x.why === 'temps' && key && x.hours < cap - 0.5;
  const sp = x.risk / r.entry, D = BT.data[r.s]; let c = 0; for (let i = BT.ub(D.fundT, r.t); i < D.fund.length && D.fund[i].t <= x.exitT; i++) c += r.d * D.fund[i].r;
  x.n = x.r - c / sp - (x.why === 'stop' ? 0.0005 / sp : 0); out.push(x); free = x.exitT; } } return out; };
// Signaux de sortie utilisés : BT.until(r => r.score < 45, 'u45') (feu rouge, règle 4.6) ; BT.until(r => r.dj != null && r.dj <= -0.25, 'udj') (tendance du jour contre).
// Référence du 10/12/2026 (3 ans, feu vert, stop 2 ATR, sans limite de durée) :
//   BT.T2(r => r.v === 'vert', 'u45', 99999, 2) -> 4 106 trades, 23 % gagnants, +0,12 R net [0,22 −0,01 0,15]
//   BT.T2(r => r.v === 'vert', 'udj', 99999, 2) -> 1 694 trades, 12 % gagnants, +0,71 R net [0,88 0,12 1,19]
// Portefeuille dans l'ordre du temps ; cap(nombre de positions déjà ouvertes dans le même sens) -> taille (0 = on passe).
BT.port2 = (key, cap) => { const rows = BT.rows.filter(r => r.v === 'vert').sort((a, b) => a.t - b.t), busy = {}, open = [], tr = []; let maxOpen = 0;
  for (const r of rows) { const kk = r.s + r.d; if (busy[kk] > r.t) continue; for (let i = open.length - 1; i >= 0; i--) if (open[i].exitT <= r.t) open.splice(i, 1);
    const same = open.filter(o => o.row.d === r.d).length, mlt = cap ? cap(same) : 1; if (!(mlt > 0)) continue;
    const x = BT.run2(r.s, r.t, r.d, r.entry, r.entry - r.d * 2 * r.atr, Math.min(99999, r[key])); if (!x) continue; x.row = r;
    const sp = x.risk / r.entry, D = BT.data[r.s]; let c = 0; for (let i = BT.ub(D.fundT, r.t); i < D.fund.length && D.fund[i].t <= x.exitT; i++) c += r.d * D.fund[i].r;
    x.n = (x.r - c / sp - (x.why === 'stop' ? 0.0005 / sp : 0)) * mlt; busy[kk] = x.exitT; open.push(x); tr.push(x); if (same + 1 > maxOpen) maxOpen = same + 1; }
  const ev = tr.slice().sort((a, b) => a.exitT - b.exitT); let cum = 0, pk = 0, dd = 0; for (const x of ev) { cum += x.n; if (cum > pk) pk = cum; if (pk - cum > dd) dd = pk - cum; }
  return { trades: tr.length, total: Math.round(cum), creux: Math.round(dd), maxOuvertes: maxOpen }; };
